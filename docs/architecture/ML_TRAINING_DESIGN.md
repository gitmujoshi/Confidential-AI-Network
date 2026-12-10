# ML training design: specification, evaluation, privacy, and review findings

| | |
|---|---|
| Status | Shipped for the local trainer (`backend/local-training`). Cloud runners reuse the same image. |
| Last updated | 8 December 2026 |
| Scope | The trainer process, its inputs and outputs, evaluation, differential privacy, reproducibility, failure modes, and the review that produced the changes listed in [section 11](#11-review-findings-and-disposition) |
| Out of scope | Key release and attestation (see [Key management design](../security/KEY_MANAGEMENT_DESIGN.md)), contract signing, inference serving |

## 1. Objective and non-goals

**Objective.** Train a model inside a contract-bound run and emit three things an auditor can check without trusting the portal: the model artifact, an evaluation with its sample size and uncertainty, and a run manifest that binds both to the environment, seed, data identity, and privacy parameters used.

**Non-goals.**

- State-of-the-art accuracy. The built-in tasks are small and exist to exercise the pipeline.
- A mathematical privacy guarantee for the whole system. Differential privacy (DP) applies to one task path and one scope ([section 6](#6-differential-privacy-specification)).
- Hyperparameter search, distributed training, or model selection. None exists in the trainer.

## 2. Trainer interface

The trainer is `train.py`, started by `guest_entry.py` inside the image `contractmanagement/local-trainer` (Docker), as a host process (`local-native`), or in a cluster Job (Azure, GCP). `train_mlx.py` is a separate Apple-silicon trainer without DP and without the run manifest.

### 2.1 Inputs

| Input | Source | Meaning |
|---|---|---|
| `CONTRACT_JSON_PATH` | Runner | Expanded contract: `trainingParams`, `datasets`, `models`, `environmentSpecs` |
| `OUTPUT_DIR` | Runner | Directory for the three output files |
| `TRAINING_JOB_ID`, `CONTRACT_ID` | Runner | Identity copied into the manifest |
| `MAX_EPOCHS` | Contract `maxEpochs` | Epoch count. `fastDevRun` caps it at one |
| `TRAINER_SEED` | Optional | Integer seed for splits and initialization. Default `42` |
| `TRAINER_DEVICE`, `TRAINER_DP_ON_MPS` | Optional | Device choice. DP runs on CPU unless `TRAINER_DP_ON_MPS=true` |
| `DP_BUDGET_CAP` | Runner, from the saved contract | Hard cap on spent epsilon when `trainingParams` omits `budgetCap` |
| `TRAINER_RECORD_DATA_HASH` | Optional | `1` records a dataset fingerprint even for guest-decrypted data. `0` withholds it |
| `TRAINER_IMAGE`, `TRAINER_IMAGE_DIGEST` | Optional | Copied into the manifest when the runner knows them |

### 2.2 Task paths

The trainer picks exactly one path, in this order.

| Order | Condition | Model | Data | Split | DP |
|---|---|---|---|---|---|
| 1 | Staged CSV dataset | Logistic regression (scikit-learn) | First CSV file, last column is the integer label | 25% stratified hold-out, seeded | Refused |
| 2 | Staged image-folder dataset | Small CNN or ResNet variant | `ImageFolder`; uses a `val` directory, otherwise a seeded 80/20 split | As stated | Refused |
| 3 | `task = vision` | `tinycnn` or ResNet | CIFAR-10 (first 2048 train, first 512 test images), or synthetic `FakeData` | Dataset's own train and test | Refused |
| 4 | `task = text` | DistilBERT-family sequence classifier | Hugging Face dataset (default `ag_news`) | Dataset's own train and test, seeded-shuffle subset | Supported |
| 5 | Otherwise | Logistic regression | scikit-learn iris | 25% stratified hold-out, seeded | Refused |

`fastDevRun` defaults to **true** when the contract omits it. On path 3 it substitutes synthetic `FakeData`; accuracy on that data measures nothing and the manifest records `dataset.label = "fakedata"`. When the CIFAR-10 download fails outside fast mode, the trainer also falls back to `FakeData` and records the same label.

### 2.3 Outputs

| File | Reader | Content |
|---|---|---|
| `model.bin` | Inference, owner delivery | `pickle` of the scikit-learn estimator, or `torch.save` of a state dict. The text path also writes `hf_export/` |
| `metrics.json` | Node runners | `accuracy`, `loss`, `epochsCompleted`, `artifactUri`, `evaluation`, `privacyMetrics`, `runManifest` |
| `run_manifest.json` | Auditors | Schema `can.run-manifest/v1`, below |

`runManifest` inside `metrics.json` holds `{file, sha256, modelSha256}`. The SHA-256 is over the exact bytes of `run_manifest.json`, which is canonical JSON (sorted keys, no spaces). The Node runners copy `evaluation`, `runManifest`, and `privacyMetrics` into `TrainingJob.metadata.results` and into the model provenance record.

Manifest fields, from a real run of path 5:

```json
{
  "schema": "can.run-manifest/v1",
  "jobId": "smoke-1",
  "task": {"type": "tabular", "model": "logistic-regression", "fastDevRun": true, "epochs": 1},
  "reproducibility": {"seed": 42, "dpNoiseSeed": null, "bitwiseReproducible": false},
  "dataset": {"label": "iris", "source": "demo_iris", "huggingface": null, "content": null},
  "evaluation": {
    "metric": "accuracy", "value": 0.9474, "correct": 36, "n": 38,
    "ci95": {"method": "wilson", "lower": 0.8271, "upper": 0.9854},
    "split": "held-out 25% stratified split of scikit-learn iris", "splitSeed": 42
  },
  "privacy": null,
  "artifact": {"file": "model.bin", "bytes": 835, "sha256": "7e3ccea9..."},
  "trainer": {"imageDigest": null, "packages": {"torch": "2.3.1", "opacus": "1.1.3", "...": "..."}}
}
```

`trainer.packages` reports the versions actually imported, so a run on the host with different versions than the image shows it.

## 3. Evaluation protocol

| Property | Specification |
|---|---|
| Metric | Top-1 accuracy, plus mean cross-entropy loss |
| Uncertainty | 95% Wilson score interval over the evaluation set, with `n` and `correct` recorded |
| Evaluation set | The held-out split named in `evaluation.split`. It is used once for the final number |
| Selection | No hyperparameter search or early stopping exists, so the evaluation set is not used for selection |
| Meaning of the interval | Sampling uncertainty of the accuracy on that set. It does not cover seed variance, distribution shift, or a model trained on a different subset |

What the evaluation does **not** provide: a baseline comparison, per-class or per-slice metrics, calibration, and a separate validation set. A reader must not infer fairness or robustness from one accuracy number.

## 4. Reproducibility

| Source of randomness | Control | Reproducible |
|---|---|---|
| Train and test split (tabular, image folder) | `random_state` or generator seeded with `TRAINER_SEED` | Yes |
| Text subset | `Dataset.shuffle(seed=TRAINER_SEED)` then first N | Yes, given the same dataset revision |
| Model initialization, data order | `torch.manual_seed(TRAINER_SEED)` | Yes on one machine and thread count |
| DP noise and Poisson sampling | `torch.seed()` from operating-system entropy | **No, by design** |
| Dataset revision | Hugging Face `revision` if the contract sets one | Only when pinned. The manifest records `huggingface.revisionPinned` |

The manifest sets `bitwiseReproducible: false` on every run. Equal seed and image fix the split and the initial weights. They do not fix floating-point reduction order across thread counts, a floating dataset revision, or DP noise.

Environment pinning today: the Dockerfile pins `torch`, `torchvision`, `scikit-learn`, `transformers`, `datasets`, `accelerate`, `opacus`, and `cryptography` with `==`. `numpy` is a range (`>=1.26.4,<2`), `pyarrow` is the only pinned transitive dependency, the base image is the tag `python:3.11-slim` without a digest, and the install has no hash lock. See open items O2 and O3.

## 5. Data identity and confidentiality

| Data | Recorded in the manifest |
|---|---|
| Staged plaintext dataset (local, not guest-decrypted) | `dataset.content = {sha256, files, bytes}`: SHA-256 over sorted `path\0file-sha256` lines, independent of mount point and iteration order |
| Guest-decrypted dataset (`GUEST_DECRYPT=1`) | `dataset.content = {withheld: ...}`. A fingerprint of owner plaintext would leave the confidential boundary. `TRAINER_RECORD_DATA_HASH=1` overrides this |
| Hugging Face dataset | `repo_id`, `subset`, `revision`, `revisionPinned` |
| Built-in demo data | Name and `source` |

A dataset fingerprint lets a party who holds a candidate copy test whether it matches. Record it only where that is acceptable.

## 6. Differential privacy specification

**Mechanism.** DP-SGD (differentially private stochastic gradient descent) with the Opacus `PrivacyEngine` (`accountant="rdp"`, `secure_mode=False`). Per step: Poisson-sample a batch with rate `q`, clip each per-example gradient to L2 norm `C` (`max_grad_norm`), sum, add Gaussian noise `N(0, σ²C²I)`, and divide by the expected batch size.

**Parameters.**

| Symbol | Source | Value |
|---|---|---|
| ε (target) | Contract `differentialPrivacy.epsilon` | Default `1.0` when absent |
| δ | Contract `delta` | Default `1e-5`, must be below 1 |
| `C` | Contract `maxGradNorm` or `clipNorm` | Default `1.0` |
| `q` | `1 / len(train_loader)` for batch size 16 | Derived |
| `T` | `epochs / q` steps | Derived |
| σ | `get_noise_multiplier(ε, δ, q, epochs)` | Derived. Training fails when no σ reaches the target |
| ε (spent) | `privacy_engine.get_epsilon(δ)` after the last step | Measured by the accountant |
| `budgetCap` | Contract, or `DP_BUDGET_CAP` | Optional hard cap |

**Unit of privacy.** One training example, under the add/remove-one-example neighbor relation of the Poisson-subsampled Gaussian analysis. A person who contributes many examples has a larger effective epsilon. No user-level accounting exists.

**Scope.** The guarantee covers the examples that fit the classifier head. The DistilBERT backbone and its pre-training data are outside it, so a backbone pre-trained on non-public data would leak outside the accounting. The trainer freezes the backbone and trains a fresh `nn.Linear` head because per-example gradients are reliable there.

**Enforcement points.**

| Layer | Check | Error |
|---|---|---|
| API, at contract save | Requested ε is at most `budgetCap` | `DP_BUDGET_EXCEEDED` (HTTP) |
| Trainer, at config read | A present value that is not a finite number above zero, or δ at 1 or above | `DP_CONFIG_INVALID` |
| Trainer, at path selection | DP requested on any path other than text | `DP_UNSUPPORTED_PATH` |
| Trainer, at calibration | No σ reaches the target | `DP_TARGET_UNACHIEVABLE` |
| Trainer, after the last step | Accountant cannot report ε | `DP_ACCOUNTANT_FAILED` |
| Trainer, before `model.bin` is written | Spent ε above `budgetCap` | `DP_SPENT_EXCEEDS_CAP` |
| Trainer, before `model.bin` is written | Spent ε above target by more than 5% | `DP_SPENT_EXCEEDS_TARGET` |

**Reported values.** `privacyMetrics` carries `epsilon` (spent), `epsilonSource: "opacus-rdp-accountant"`, `targetEpsilon`, `budgetCap`, `withinTarget`, `withinCap`, `noiseMultiplier`, `samplingRate`, `accountant`, `secureMode`, `noiseSource`, and `scope: "classifier-head-only"`. Simulation mode reports `epsilonSource: "configured-target"` because no accountant ran.

**Known limits.**

1. `secure_mode=False`. The noise comes from the torch pseudo-random generator seeded from operating-system entropy, not a cryptographically secure generator, and the floating-point attacks on Gaussian and Laplace samplers are not mitigated. Opacus' own warning says to turn secure mode on before production. The image does not install `torchcsprng`.
2. No composition across runs. Each job's epsilon stands alone. The `PrivacyBudget` ledger is charged by the query-level DP service (`differentialPrivacyService.js`), and training jobs do not charge it. Repeated training on the same data composes, and nothing in the platform adds those epsilons.
3. The hyperparameters (`C`, learning rate, epochs) are chosen without privacy accounting for the tuning.
4. Evaluation accuracy is computed on a held-out set and is not released under DP.

## 7. Invariants

Each row names the property, where it is enforced, and the test that fails when it breaks.

| ID | Invariant | Enforced in | Test |
|---|---|---|---|
| I1 | A non-local TSP never launches a job on the API host | `trainingExecutionRouter.js` | `training-execution-router.test.js` |
| I2 | AWS returns 501 and writes no job or key-release record | `startCloudTraining` guard | `training-provider-guard.test.js` |
| I3 | A production key-release profile starts no run before a verified SEV-SNP quote whose report data matches the caller's `expectedReportData` | `ownerReleaseGate.js`, `routes.js` | `owner-release-gate.test.js` |
| I4 | A broker call needs the caller token in production | `assertKbsCaller` | `owner-kbs-sdk.test.js` |
| I5 | The session seal is hybrid X25519 and ML-KEM-768 unless set to classical | `pqc.js`, `canJcsService.js` | `pqc-hybrid.test.js` |
| I6 | DP requested means DP applied, or the job fails | `train.py` | `test_train_dp_config.py`, `test_ml_metadata.py` |
| I7 | A DP artifact is written only when spent ε is within the cap and the target margin | `train.py`, `ml_metadata.assert_dp_budget` | `test_ml_metadata.py` |
| I8 | `results.simulated` is `true` for every simulated run, and its numbers are placeholders | `tdcTrainingExecutionService.js` | `trainer-run-record.test.js` (field is kept in provenance) |
| I9 | The manifest hash equals the SHA-256 of the manifest file bytes, and binds `model.bin` by hash | `ml_metadata.write_run_manifest` | `test_ml_metadata.py` |

## 8. Failure modes

| Code | Raised by | Effect | Operator action |
|---|---|---|---|
| `DP_CONFIG_INVALID` | Trainer | Job fails, no artifact | Fix `differentialPrivacy` in the contract |
| `DP_UNSUPPORTED_PATH` | Trainer | Job fails | Use the text task, or turn DP off |
| `DP_TARGET_UNACHIEVABLE` | Trainer | Job fails | Raise ε, add data, or lower epochs |
| `DP_ACCOUNTANT_FAILED` | Trainer | Job fails | Check the Opacus version in `trainer.packages` |
| `DP_SPENT_EXCEEDS_CAP`, `DP_SPENT_EXCEEDS_TARGET` | Trainer | Job fails, no `model.bin` | Review `budgetCap` and the calibration inputs |
| `OWNER_STORAGE_REQUIRED` (409) | API | Job not created | Register the dataset's owner object URL and the model's output URL |
| `OWNER_KBS_REQUIRED` (409) | API | Job stays pending | Register each owner's broker URL |
| `REPORT_UNBOUND` (400) | API | Quote rejected | Bind the report data to the broker nonce |
| `KBS_CALLER_REQUIRED` (503), `KBS_CALLER_REJECTED` (401) | Owner broker | Key not released | Set or correct `CAN_KBS_CALLER_TOKEN` |
| `GUEST_*` | `guest_entry.py` | Container exits | See [Key management](../security/KEY_MANAGEMENT_DESIGN.md) |

The runners append the last `DP_*` or `GUEST_*` code found in the run log to the job's `errorMessage`, so the portal shows the cause rather than only the exit code.

## 9. Observability

Implemented: `[trainer]` lines in `runner.log`, job `phases` with timestamps, `results` on the job record, the manifest, and optional SCITT (Supply Chain Integrity, Transparency, and Trust) receipts when the ledger is enabled.

Not implemented: a metrics endpoint, dashboards, alerts, and any measured service-level objective. The indicators below are proposals and need an instrumented source before anyone states them as targets.

| Proposed indicator | Source to add |
|---|---|
| Fraction of started jobs that reach `COMPLETED` | Job status transitions |
| Time from start to `RUNNING`, split into key release and image start | Phase timestamps |
| Fraction of DP jobs that fail on a `DP_*` code | `errorMessage` code |
| Width of the 95% interval on completed runs | `results.evaluation` |

## 10. Test strategy and readiness assessment

Commands:

```bash
python3 -m pytest backend/local-training/tests -q        # trainer config, manifest, budget gate (no torch needed)
cd backend && npx jest tests/unit --coverage=false       # Node unit tests
npm run test:e2e:nlp-dp --prefix frontend                    # end-to-end DP run; needs the stack and Docker
```

Assessment against the four categories used by the Google paper *The ML Test Score* (Breck et al., 2017). This is our own reading, not a scored rubric.

| Area | Check | Status |
|---|---|---|
| Data | Dataset identity recorded per run | Partial: hash for staged plaintext, name and revision flag otherwise |
| Data | Input schema validated | No: the CSV path assumes numeric features and an integer last column |
| Data | Train and evaluation disjoint | Partial: disjoint by construction, duplicates across splits not checked |
| Model | Accuracy reported with uncertainty | Yes |
| Model | Baseline, slice, and calibration metrics | No |
| Model | Artifact integrity | Yes: `modelSha256` in the manifest. Safe format: No (`pickle`, `torch.load`) |
| Infrastructure | Seeds and versions recorded | Yes |
| Infrastructure | Dependencies fully pinned | Partial |
| Infrastructure | Trainer logic unit-tested | Partial: config, manifest, and budget gate yes; model-fitting paths covered only by the end-to-end run |
| Infrastructure | Fail-closed handling of privacy settings | Yes |
| Monitoring | Run logs and phases | Yes |
| Monitoring | Metrics export, alerts | No |
| Monitoring | Cross-run privacy budget | No |

## 11. Review findings and disposition

Severity reflects the effect on a reader who relies on the reported result.

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| F1 | High | `torch.manual_seed(42)` ran before DP training, so the noise was a fixed, publicly known sequence | Fixed: `torch.seed()` reseeds from OS entropy before Opacus draws noise |
| F2 | High | A failed noise calibration silently fell back to σ = 1.0 | Fixed: `DP_TARGET_UNACHIEVABLE` |
| F3 | High | A failed accountant read reported the target as the spent ε | Fixed: `DP_ACCOUNTANT_FAILED`; ε comes only from the accountant |
| F4 | High | DP requested on tabular, vision, or staged data was ignored and the job completed with no privacy metrics | Fixed: `DP_UNSUPPORTED_PATH`, matching `train_mlx.py`. Two end-to-end fixtures (`can-contract-to-training`, `contract-signing-to-training`) had asked for DP on a staged CSV and never received it. They now request none |
| F5 | High | The fast text profile trained on the first 256 AG News rows: two of four classes (78 and 178 rows). The 2000-row profile was skewed 338 to 777 | Fixed: seeded shuffle before the subset. Measured after: 67, 61, 67, 61 |
| F6 | Medium | `budgetCap` was checked against the requested ε only, never against the spent ε | Fixed: `DP_SPENT_EXCEEDS_CAP` before `model.bin` is written |
| F7 | Medium | Invalid ε, δ, or clip values were coerced to defaults, so a typo trained at ε = 1.0 | Fixed: `DP_CONFIG_INVALID` |
| F8 | Medium | Calibration used `16 / N` while Opacus samples at `1 / len(loader)` | Fixed: both use `1 / len(loader)`. A check against Opacus gave spent ε 1.998 for target 2.0 |
| F9 | Medium | Simulation results carried random accuracy and the configured ε with no marker | Fixed: `simulated: true`, `epsilonSource: "configured-target"` |
| F10 | Medium | Accuracy had no sample size or interval | Fixed: `evaluation` with `n` and a Wilson interval |
| F11 | Medium | No record tied a model to its environment, seed, and data | Fixed: `run_manifest.json` |
| F12 | Medium | AWS returned 501 after the job row and key-release job were written | Fixed: guard runs first |
| F13 | Low | The failure code stayed in the run log; the portal showed only the exit code | Fixed: code appended to `errorMessage` |

Open items, each with a proposed design.

| ID | Item | Proposal |
|---|---|---|
| O1 | No ε composition across training jobs on the same data | On `COMPLETED`, charge `epsilonSpent` and δ to the contract's `PrivacyBudget` (basic composition, then an RDP-composed ledger), and refuse to start when the remaining budget is below the target |
| O2 | `torch==2.2.2` predates the fix for CVE-2025-32434 (`torch.load` code execution even with `weights_only=True`, fixed in torch 2.6). The trainer loads Hugging Face weights, and the model name comes from the contract or the catalog | Upgrade torch with a compatibility pass over transformers and Opacus, prefer `safetensors` weights, and restrict model names to an allow-list until then |
| O3 | Transitive dependencies, the base image, and `numpy` are not pinned by version, digest, or hash. This broke a rebuild on 8 December 2026: an unpinned install resolved `pyarrow` 26.0.1, which needs NumPy 2, and `datasets` failed on the pinned NumPy 1.26. `pyarrow==24.0.0` is now pinned | Generate a hash-locked requirements file from a known-good image (`pip freeze`), pin `python` by digest, and pass `TRAINER_IMAGE_DIGEST` from the build |
| O4 | `secure_mode=False` | Evaluate a CSPRNG-backed sampler, and report `secureMode` in the manifest (already done) |
| O5 | `model.bin` is `pickle` for scikit-learn models and `torch.save` for the rest, and `infer.py` loads both | Verify `modelSha256` before load, then move to `skops` or ONNX for tabular and `safetensors` for torch |
| O6 | No slice metrics, baseline, or calibration | Add a majority-class baseline and per-class accuracy to `evaluation` |
| O7 | CIFAR-10 download failure falls back to `FakeData` outside fast mode | Fail unless `fastDevRun` is set. The manifest already labels the data |
| O8 | `train_mlx.py` writes no manifest and no interval | Reuse `ml_metadata.py` |
| O9 | No metrics endpoint or measured service-level objective | Instrument the indicators in [section 9](#9-observability) |

## 12. Model card and data card

Fill these from the manifest rather than by hand, so the card and the artifact cannot drift. Each field names its source.

**Model card** (after Mitchell et al., *Model Cards for Model Reporting*, 2019)

| Field | Source |
|---|---|
| Model name, version, type | `task.model`, `jobId` |
| Intended use and out-of-scope use | Contract purpose, written by the TDC (Training Data Consumer) |
| Training data | `dataset` block, and the contract's dataset references |
| Evaluation data and metric | `evaluation.split`, `evaluation.metric` |
| Quantitative result | `evaluation.value`, `evaluation.ci95`, `evaluation.n` |
| Privacy | `privacy` block, with the scope sentence from [section 6](#6-differential-privacy-specification) |
| Artifact | `artifact.sha256` |
| Environment | `trainer.packages`, `trainer.imageDigest`, `reproducibility.seed` |
| Caveats | The "what the evaluation does not provide" list in [section 3](#3-evaluation-protocol) |

**Data card** (after Gebru et al., *Datasheets for Datasets*, 2018)

| Field | Source |
|---|---|
| Owner and consent basis | Dataset record and the DEPA (Data Empowerment and Protection Architecture) consent artifact |
| Composition and size | `dataset.content.files`, `dataset.content.bytes` when recorded |
| Collection and labeling process | Written by the dataset owner at registration |
| Sensitive attributes | Written by the dataset owner at registration |
| Storage and key holder | Owner object URL and broker URL on the dataset |

## 13. Alternatives considered

| Alternative | Reason not chosen |
|---|---|
| DP-SGD on the full DistilBERT | The trainer's own note records that Opacus per-example gradients are reliable on the head only |
| `secure_mode=True` | Needs `torchcsprng`, which the image does not install |
| User-level DP | Needs a user identifier on every example and a different accountant. The trainer receives no per-example user identifier |
| Charging epsilon inside the trainer | The trainer has no durable store. The ledger belongs in the API (O1) |
| Writing the manifest from Node | The environment and seed are known only inside the trainer process |
