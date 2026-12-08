/**
 * Copy staged dataset files into a training job input directory for immutable local-docker runs.
 */

const path = require('path');
const fs = require('fs').promises;
const fsSync = require('fs');
const { uploadsDatasetsRoot } = require('./datasetArtifactStorage');
const { getFile } = require('./federatedObjectStorage');

function runsRoot() {
  return path.join(__dirname, '..', 'local-training', 'runs');
}

/**
 * Deep-clone shaped trainer inputs and attach container paths for datasets that have local files.
 * @param {string} jobId
 * @param {object} shapedInputs - output of shapeInputsForLocalTrainerContainer
 * @returns {Promise<object>}
 */
function ownerObjectError(message, code) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = 409;
  return err;
}

async function downloadOwnerObject(url, destDir, datasetId) {
  if (!/^https:\/\//i.test(String(url || ''))) {
    throw ownerObjectError(
      `Dataset ${datasetId} owner object URL must be https. Training was not started.`,
      'OWNER_URL_UNSUPPORTED'
    );
  }
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  } catch (error) {
    throw ownerObjectError(
      `Dataset ${datasetId} owner object URL could not be read. Training was not started.`,
      'OWNER_STORAGE_UNAVAILABLE'
    );
  }
  if (!response.ok) {
    throw ownerObjectError(
      `Dataset ${datasetId} owner object URL returned ${response.status}. Training was not started.`,
      'OWNER_STORAGE_UNAVAILABLE'
    );
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const name = path.basename(new URL(url).pathname) || 'object.bin';
  await fs.mkdir(destDir, { recursive: true });
  await fs.writeFile(path.join(destDir, name), bytes);
}

async function stageDatasetsForLocalJob(jobId, shapedInputs) {
  const inputs = JSON.parse(JSON.stringify(shapedInputs));
  const datasets = inputs.datasets || [];
  const destBase = path.join(runsRoot(), jobId, 'inputs', 'datasets');
  await fs.mkdir(destBase, { recursive: true });

  for (const d of datasets) {
    const id = d.datasetId;
    const ownerUrl = d.metadata && String(d.metadata.ownerObjectUrl || '').trim();
    if (id && ownerUrl) {
      const dest = path.join(destBase, id);
      await fs.rm(dest, { recursive: true, force: true }).catch(() => {});
      await downloadOwnerObject(ownerUrl, dest, id);
      d.containerDataPath = `/inputs/datasets/${id}`;
      d.dataFormat =
        (d.contentFormat && String(d.contentFormat)) ||
        inferFormatFromCategory(d.category) ||
        'csv';
      d.stagedForTraining = true;
      d.ownerHosted = true;
      continue;
    }
    const count = d.artifactFileCount ?? 0;
    if (!id || count <= 0) continue;

    const src = path.join(uploadsDatasetsRoot(), id);
    const dest = path.join(destBase, id);
    if (!fsSync.existsSync(src)) {
      const objects = Array.isArray(d.metadata?.objects) ? d.metadata.objects : [];
      const backend = d.storageBackend && d.storageBackend !== 'local' ? d.storageBackend : '';
      if (!backend || objects.length === 0) continue;
      await fs.rm(dest, { recursive: true, force: true }).catch(() => {});
      await fs.mkdir(dest, { recursive: true });
      for (const object of objects) {
        if (!object.key) continue;
        await getFile({
          backend,
          key: object.key,
          filePath: path.join(dest, path.basename(object.key)),
        });
      }
      d.containerDataPath = `/inputs/datasets/${id}`;
      d.dataFormat =
        (d.contentFormat && String(d.contentFormat)) ||
        inferFormatFromCategory(d.category) ||
        'csv';
      d.stagedForTraining = true;
      continue;
    }

    await fs.rm(dest, { recursive: true, force: true }).catch(() => {});
    await fs.cp(src, dest, { recursive: true });

    d.containerDataPath = `/inputs/datasets/${id}`;
    d.dataFormat =
      (d.contentFormat && String(d.contentFormat)) ||
      inferFormatFromCategory(d.category) ||
      'csv';
    d.stagedForTraining = true;
  }

  return inputs;
}

function inferFormatFromCategory(category) {
  const c = String(category || '').toLowerCase();
  if (c.includes('tabular')) return 'csv';
  if (c.includes('vision') || c.includes('computer')) return 'image_folder';
  if (c.includes('language') || c.includes('nlp')) return 'text';
  return 'csv';
}

module.exports = {
  stageDatasetsForLocalJob,
};
