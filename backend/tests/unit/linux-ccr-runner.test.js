const { resolveTrainingExecution } = require('../../../training/trainingExecutionRouter');
const {
  isCompleteAccount,
  missingAccountFields,
  resolveTspCloudAccount,
  sanitizeProviderAccount,
} = require('../../../shared/services/tspCloudAccount');
const {
  buildLinuxCocoK8sSpec,
  linuxQuoteManifest,
  buildLinuxKvmSnpXml,
  provisionLinuxCcr,
  teardownLinuxCcr,
} = require('../../../training/linuxCcrRunner');
const { abortTrainingJob } = require('../../../training/trainingAbortService');

describe('Enterprise Linux OnPrem routing and account validation', () => {
  it('routes OnPrem and Linux aliases to linux-ccr while preserving all other providers', () => {
    expect(resolveTrainingExecution({ tspCloudProvider: 'OnPrem' }, { TRAINING_EXECUTION_MODE: 'local-docker' }))
      .toMatchObject({ ok: true, provider: 'OnPrem', executionMode: 'linux-ccr' });
    expect(resolveTrainingExecution({ tspCloudProvider: 'linux' }, {}))
      .toMatchObject({ ok: true, provider: 'OnPrem', executionMode: 'linux-ccr' });
    expect(resolveTrainingExecution({ tspCloudProvider: 'Azure' }, {}))
      .toMatchObject({ ok: true, provider: 'Azure', executionMode: 'azure-ccr' });
    expect(resolveTrainingExecution({ tspCloudProvider: 'GCP' }, {}))
      .toMatchObject({ ok: true, provider: 'GCP', executionMode: 'gcp-ccr' });
    expect(resolveTrainingExecution({ tspCloudProvider: 'OCI' }, {}))
      .toMatchObject({ ok: true, provider: 'OCI', executionMode: 'oci-oke-job' });
    expect(resolveTrainingExecution({ tspCloudProvider: 'AWS' }, {})).toMatchObject({ ok: false, statusCode: 501 });
  });

  it('validates OnPrem clusterName for linux-coco-k8s and libvirtUri for linux-kvm-snp', () => {
    expect(missingAccountFields('OnPrem', {})).toEqual(['clusterName']);
    expect(isCompleteAccount('OnPrem', { clusterName: 'corp-snp-k8s' })).toBe(true);
    expect(missingAccountFields('OnPrem', { executionMode: 'linux-kvm-snp' })).toEqual(['libvirtUri']);
    expect(
      isCompleteAccount('OnPrem', {
        executionMode: 'linux-kvm-snp',
        libvirtUri: 'qemu+ssh://root@snp-host.corp.local/system',
      }),
    ).toBe(true);
  });

  it('sanitizes OnPrem account fields and drops unknown secrets', () => {
    expect(
      sanitizeProviderAccount('OnPrem', {
        executionMode: ' linux-coco-k8s ',
        clusterName: 'corp-snp-01',
        runtimeClassName: 'kata-qemu-snp',
        teeType: 'sev-snp',
        kdsBaseUrl: 'https://kds-cache.corp.local/vcek/v1',
        kubeconfigPath: '/etc/can/onprem.kubeconfig',
        secretPassword: 'drop-me',
      }),
    ).toEqual({
      executionMode: 'linux-coco-k8s',
      clusterName: 'corp-snp-01',
      runtimeClassName: 'kata-qemu-snp',
      teeType: 'sev-snp',
      kdsBaseUrl: 'https://kds-cache.corp.local/vcek/v1',
      kubeconfigPath: '/etc/can/onprem.kubeconfig',
    });
  });

  it('merges OnPrem account from TSP user and contract specs', async () => {
    const db = {
      User: {
        findByPk: async () => ({
          cloudAccount: {
            OnPrem: {
              clusterName: 'corp-snp-01',
              kubeconfigPath: '/etc/can/onprem.kubeconfig',
            },
          },
        }),
      },
    };
    const account = await resolveTspCloudAccount(
      db,
      {
        tspId: 9,
        tspCloudProvider: 'OnPrem',
        environmentSpecs: {
          cloudAccounts: {
            OnPrem: { namespace: 'ml-cleanroom', teeType: 'tdx' },
          },
        },
      },
      'OnPrem',
    );
    expect(account).toMatchObject({
      clusterName: 'corp-snp-01',
      kubeconfigPath: '/etc/can/onprem.kubeconfig',
      namespace: 'ml-cleanroom',
      teeType: 'tdx',
    });
  });
});

describe('Enterprise Linux CCR runner (linux-coco-k8s & linux-kvm-snp)', () => {
  const prevKube = process.env.LINUX_CCR_KUBECONFIG;
  const prevUri = process.env.LINUX_CCR_LIBVIRT_URI;

  afterEach(() => {
    if (prevKube === undefined) delete process.env.LINUX_CCR_KUBECONFIG;
    else process.env.LINUX_CCR_KUBECONFIG = prevKube;
    if (prevUri === undefined) delete process.env.LINUX_CCR_LIBVIRT_URI;
    else process.env.LINUX_CCR_LIBVIRT_URI = prevUri;
  });

  it('builds a Kata CoCo SEV-SNP Job with configfs-tsm, RAM tmpfs, local KDS cache, and confidential GPU', () => {
    const spec = buildLinuxCocoK8sSpec({
      jobId: 'job-onprem-1',
      contract: { contractId: 'contract-onprem-1' },
      account: {
        clusterName: 'corp-snp-01',
        namespace: 'cleanroom',
        teeType: 'sev-snp',
        kdsBaseUrl: 'https://kds-cache.corp.local/vcek/v1',
        harborRegistry: 'harbor.corp.local/can',
      },
      containerSpec: { image: 'trainer@sha256:abc123', gpuCount: 1, confidentialGpu: true },
    });

    expect(spec.metadata.namespace).toBe('cleanroom');
    expect(spec.spec.template.spec.runtimeClassName).toBe('kata-qemu-snp');
    expect(spec.spec.template.spec.nodeSelector['can.linux/tee']).toBe('sev-snp');
    expect(spec.spec.template.spec.nodeSelector['can.gpu/mode']).toBe('confidential');
    const container = spec.spec.template.spec.containers[0];
    expect(container.image).toBe('harbor.corp.local/can/trainer@sha256:abc123');
    expect(container.resources.limits['nvidia.com/gpu']).toBe('1');
    expect(container.env.find((e) => e.name === 'AMD_KDS_BASE_URL').value).toBe(
      'https://kds-cache.corp.local/vcek/v1',
    );
    expect(spec.spec.template.spec.volumes.find((v) => v.name === 'tsm').hostPath.path).toBe(
      '/sys/kernel/config/tsm',
    );
    expect(spec.spec.template.spec.volumes.find((v) => v.name === 'work-tmpfs').emptyDir.medium).toBe(
      'Memory',
    );
    expect(JSON.stringify(spec)).not.toMatch(/CAN_GUEST_QUOTE_TOKEN/);

    const list = linuxQuoteManifest(spec, { token: 'tok-123', apiUrl: 'https://can.corp.local' });
    expect(list.items[0].kind).toBe('ConfigMap');
    expect(list.items[0].data['linux_guest_quote.py']).toMatch(/AMD_KDS_BASE_URL/);
  });

  it('defaults runtimeClassName to kata-qemu-tdx for Intel TDX hosts', () => {
    const spec = buildLinuxCocoK8sSpec({
      jobId: 'job-tdx-1',
      contract: { contractId: 'contract-tdx' },
      account: { clusterName: 'corp-tdx-01', teeType: 'tdx' },
      containerSpec: { image: 'trainer:latest' },
    });
    expect(spec.spec.template.spec.runtimeClassName).toBe('kata-qemu-tdx');
    expect(spec.spec.template.spec.nodeSelector['can.linux/tee']).toBe('tdx');
  });

  it('fails closed in linux-coco-k8s when kubeconfig is missing and submits via kubectl when set', async () => {
    delete process.env.LINUX_CCR_KUBECONFIG;
    const missing = await provisionLinuxCcr({
      jobId: 'job-onprem-nokube',
      contract: { contractId: 'c1' },
      account: { clusterName: 'corp-snp-01' },
      containerSpec: { image: 'trainer:latest' },
    });
    expect(missing.submitted).toBe(false);
    expect(missing.attestation.mode).toBe('simulated');
    expect(missing.error).toMatch(/LINUX_CCR_KUBECONFIG|kubeconfigPath/i);

    const mockRunner = jest.fn(async () => true);
    const ok = await provisionLinuxCcr({
      jobId: 'job-onprem-ok',
      contract: { contractId: 'c1' },
      account: { clusterName: 'corp-snp-01', kubeconfigPath: '/tmp/corp.kubeconfig' },
      containerSpec: { image: 'trainer:latest' },
      runner: mockRunner,
    });
    expect(ok.submitted).toBe(true);
    expect(mockRunner).toHaveBeenCalledWith(
      'kubectl',
      expect.arrayContaining(['apply', '-f']),
      { KUBECONFIG: '/tmp/corp.kubeconfig' },
    );
  });

  it('builds libvirt SEV-SNP XML and fails closed when libvirtUri is missing', async () => {
    delete process.env.LINUX_CCR_LIBVIRT_URI;
    const xml = buildLinuxKvmSnpXml({
      jobId: 'job-kvm-1',
      contract: { contractId: 'c-kvm' },
      account: { executionMode: 'linux-kvm-snp' },
      containerSpec: { cpuCores: 8, memoryGb: 16 },
    });
    expect(xml).toContain('<launchSecurity type="sev-snp">');
    expect(xml).toContain('<policy>0x00030000</policy>');
    expect(xml).toContain('<vcpu placement="static">8</vcpu>');
    expect(xml).toContain('<memory unit="MiB">16384</memory>');

    const missing = await provisionLinuxCcr({
      jobId: 'job-kvm-no-uri',
      contract: { contractId: 'c-kvm' },
      account: { executionMode: 'linux-kvm-snp' },
      containerSpec: {},
    });
    expect(missing.submitted).toBe(false);
    expect(missing.error).toMatch(/LINUX_CCR_LIBVIRT_URI|libvirtUri/i);

    const mockRunner = jest.fn(async () => true);
    const launched = await provisionLinuxCcr({
      jobId: 'job-kvm-ok',
      contract: { contractId: 'c-kvm' },
      account: {
        executionMode: 'linux-kvm-snp',
        libvirtUri: 'qemu+ssh://root@snp-host/system',
      },
      containerSpec: {},
      runner: mockRunner,
    });
    expect(launched.submitted).toBe(true);
    expect(mockRunner).toHaveBeenCalledWith(
      'virsh',
      expect.arrayContaining(['-c', 'qemu+ssh://root@snp-host/system', 'create']),
    );
  });

  it('tears down submitted linux-coco-k8s and linux-kvm-snp jobs on abort', async () => {
    const k8sRunner = jest.fn(async () => true);
    const k8sRes = await teardownLinuxCcr(
      {
        metadata: {
          linux: {
            submitted: true,
            mode: 'linux-coco-k8s',
            spec: { metadata: { name: 'cm-train-job-1', namespace: 'cleanroom' } },
            account: { kubeconfigPath: '/tmp/corp.kubeconfig' },
          },
        },
      },
      { runner: k8sRunner },
    );
    expect(k8sRes).toEqual({ tornDown: true, remote: true });
    expect(k8sRunner).toHaveBeenCalledTimes(2);

    const kvmRunner = jest.fn(async () => true);
    const kvmRes = await teardownLinuxCcr(
      {
        metadata: {
          linux: {
            submitted: true,
            mode: 'linux-kvm-snp',
            spec: { domainName: 'cm-train-kvm-1' },
            account: { libvirtUri: 'qemu:///system' },
          },
        },
      },
      { runner: kvmRunner },
    );
    expect(kvmRes).toEqual({ tornDown: true, remote: true });
    expect(kvmRunner).toHaveBeenCalledWith('virsh', ['-c', 'qemu:///system', 'destroy', 'cm-train-kvm-1']);

    const job = {
      jobId: 'job-linux-abort',
      status: 'RUNNING',
      metadata: { executionMode: 'linux-ccr', linux: { submitted: false } },
      get() {
        return { jobId: this.jobId, status: this.status, metadata: this.metadata };
      },
      update: jest.fn(async () => {}),
    };
    const aborted = await abortTrainingJob(job, 'Contract ended');
    expect(aborted).toMatchObject({ jobId: 'job-linux-abort', status: 'CANCELLED', aborted: true });
  });
});
