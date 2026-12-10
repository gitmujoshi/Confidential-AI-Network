/**
 * Enterprise Linux On-Premises CCR runner (zero public cloud dependencies).
 *
 * Supports two execution modes configured on the TSP account (or LINUX_CCR_MODE):
 *  1. linux-coco-k8s (default): Kubernetes Job using Kata Confidential Containers
 *     (kata-qemu-snp / kata-qemu-tdx), configfs-tsm mount, RAM-backed tmpfs /work,
 *     and air-gapped AMD KDS / Harbor support.
 *  2. linux-kvm-snp: Direct bare-metal KVM/QEMU SEV-SNP VM via libvirt (virsh).
 *
 * Fail-closed: a missing kubeconfig / libvirtUri or failed submission never falls
 * back to host Docker and never labels attestation as hardware-verified before a
 * quote verifies.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mintGuestQuoteToken } = require('./guestQuoteToken');
const { applyGpuToJobSpec } = require('./confidentialGpu');

const LINUX_MODES = new Set(['linux-coco-k8s', 'linux-kvm-snp']);

function jobName(jobId) {
  return `cm-train-${String(jobId)}`
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 52);
}

function resolveLinuxMode(account, env = process.env) {
  const raw = String(account?.executionMode || env.LINUX_CCR_MODE || 'linux-coco-k8s')
    .trim()
    .toLowerCase();
  return LINUX_MODES.has(raw) ? raw : 'linux-coco-k8s';
}

function resolveTeeType(account, env = process.env) {
  const raw = String(account?.teeType || env.LINUX_CCR_TEE_TYPE || 'sev-snp')
    .trim()
    .toLowerCase();
  return raw === 'tdx' ? 'tdx' : 'sev-snp';
}

function resolveRuntimeClass(account, teeType, env = process.env) {
  if (account?.runtimeClassName) return String(account.runtimeClassName).trim();
  if (env.LINUX_CCR_RUNTIME_CLASS) return String(env.LINUX_CCR_RUNTIME_CLASS).trim();
  return teeType === 'tdx' ? 'kata-qemu-tdx' : 'kata-qemu-snp';
}

function resolveTrainerImage(account, containerSpec, env = process.env) {
  const raw =
    containerSpec?.image ||
    env.LINUX_CCR_TRAINER_IMAGE ||
    env.LOCAL_TRAINING_IMAGE ||
    'contractmanagement/local-trainer:latest';
  if (account?.harborRegistry && !raw.includes('/')) {
    return `${String(account.harborRegistry).replace(/\/+$/, '')}/${raw}`;
  }
  return raw;
}

function buildLinuxCocoK8sSpec({ jobId, contract, account = {}, containerSpec, env = process.env }) {
  const namespace = account.namespace || env.LINUX_CCR_NAMESPACE || 'contract-management';
  const teeType = resolveTeeType(account, env);
  const runtimeClassName = resolveRuntimeClass(account, teeType, env);
  const image = resolveTrainerImage(account, containerSpec, env);
  const kdsBaseUrl = account.kdsBaseUrl || env.AMD_KDS_BASE_URL || '';
  const snpProduct = account.snpProduct || env.SNP_PRODUCT || env.AZURE_SNP_PRODUCT || 'Genoa';

  const containerEnv = [
    { name: 'TRAINING_JOB_ID', value: String(jobId) },
    { name: 'CONTRACT_ID', value: String(contract?.contractId || '') },
    { name: 'CAN_TEE_TYPE', value: teeType },
    { name: 'SNP_PRODUCT', value: snpProduct },
    { name: 'WORK_DIR', value: '/work' },
  ];
  if (kdsBaseUrl) {
    containerEnv.push({ name: 'AMD_KDS_BASE_URL', value: kdsBaseUrl });
  }
  if (env.HF_ENDPOINT) {
    containerEnv.push({ name: 'HF_ENDPOINT', value: env.HF_ENDPOINT });
  }
  if (env.HF_HUB_OFFLINE) {
    containerEnv.push({ name: 'HF_HUB_OFFLINE', value: String(env.HF_HUB_OFFLINE) });
  }

  const name = jobName(jobId);
  const spec = {
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: {
      name,
      namespace,
      labels: {
        'can.linux/job-id': String(jobId).slice(0, 63),
        'can.linux/contract-id': String(contract?.contractId || '').slice(0, 63),
        'can.linux/tee': teeType,
      },
    },
    spec: {
      backoffLimit: 0,
      template: {
        spec: {
          restartPolicy: 'Never',
          runtimeClassName,
          serviceAccountName: account.serviceAccount || 'training-job',
          nodeSelector: { 'can.linux/tee': teeType },
          tolerations: [
            {
              key: 'can.linux/confidential',
              operator: 'Equal',
              value: 'true',
              effect: 'NoSchedule',
            },
          ],
          containers: [
            {
              name: 'trainer',
              image,
              command: ['sh', '-c', 'python /can/linux_guest_quote.py && exec python /app/train.py'],
              env: containerEnv,
              volumeMounts: [
                { name: 'guest-quote', mountPath: '/can', readOnly: true },
                { name: 'tsm', mountPath: '/sys/kernel/config/tsm', readOnly: false },
                { name: 'work-tmpfs', mountPath: '/work', readOnly: false },
              ],
            },
          ],
          volumes: [
            {
              name: 'guest-quote',
              configMap: { name: `${name}-quote` },
            },
            {
              name: 'tsm',
              hostPath: { path: '/sys/kernel/config/tsm', type: 'Directory' },
            },
            {
              name: 'work-tmpfs',
              emptyDir: { medium: 'Memory' },
            },
          ],
        },
      },
    },
  };
  return applyGpuToJobSpec(spec, containerSpec);
}

function linuxQuoteManifest(spec, { token, apiUrl }) {
  const applied = JSON.parse(JSON.stringify(spec));
  applied.spec.template.spec.containers[0].env.push(
    { name: 'CAN_API_URL', value: apiUrl || '' },
    { name: 'CAN_GUEST_QUOTE_TOKEN', value: token },
  );
  return {
    apiVersion: 'v1',
    kind: 'List',
    items: [
      {
        apiVersion: 'v1',
        kind: 'ConfigMap',
        metadata: {
          name: `${spec.metadata.name}-quote`,
          namespace: spec.metadata.namespace,
        },
        data: {
          'linux_guest_quote.py': fs.readFileSync(path.join(__dirname, 'azure_guest_quote.py'), 'utf8'),
        },
      },
      applied,
    ],
  };
}

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildLinuxKvmSnpXml({ jobId, contract, account = {}, containerSpec, env = process.env }) {
  const name = jobName(jobId);
  const vcpus = Math.max(1, Number(containerSpec?.cpuCores || 4));
  const memoryMiB = Math.max(2048, Math.round(Number(containerSpec?.memoryGb || 8) * 1024));
  const ovmf = account.ovmfFirmwarePath || env.LINUX_CCR_OVMF_PATH || '/usr/share/edk2/ovmf/OVMF.amdsev.fd';
  const kernel = account.guestKernelPath || env.LINUX_CCR_KERNEL_PATH || '/var/lib/can/guest/vmlinuz';
  const initrd = account.guestInitrdPath || env.LINUX_CCR_INITRD_PATH || '/var/lib/can/guest/initrd.img';
  const cmdline = [
    'console=ttyS0',
    'quiet',
    `can.job_id=${String(jobId)}`,
    `can.contract_id=${String(contract?.contractId || '')}`,
  ].join(' ');

  return [
    `<domain type="kvm">`,
    `  <name>${xmlEscape(name)}</name>`,
    `  <memory unit="MiB">${memoryMiB}</memory>`,
    `  <vcpu placement="static">${vcpus}</vcpu>`,
    `  <memoryBacking><locked/></memoryBacking>`,
    `  <os firmware="efi">`,
    `    <type arch="x86_64" machine="q35">hvm</type>`,
    `    <loader readonly="yes" type="pflash">${xmlEscape(ovmf)}</loader>`,
    `    <kernel>${xmlEscape(kernel)}</kernel>`,
    `    <initrd>${xmlEscape(initrd)}</initrd>`,
    `    <cmdline>${xmlEscape(cmdline)}</cmdline>`,
    `  </os>`,
    `  <features><acpi/><apic/></features>`,
    `  <cpu mode="host-passthrough"/>`,
    `  <on_poweroff>destroy</on_poweroff>`,
    `  <on_reboot>destroy</on_reboot>`,
    `  <on_crash>destroy</on_crash>`,
    `  <launchSecurity type="sev-snp">`,
    `    <policy>0x00030000</policy>`,
    `  </launchSecurity>`,
    `</domain>`,
  ].join('\n');
}

function kubeconfigFor(account, env = process.env) {
  return account?.kubeconfigPath || env.LINUX_CCR_KUBECONFIG || '';
}

function libvirtUriFor(account, env = process.env) {
  return account?.libvirtUri || env.LINUX_CCR_LIBVIRT_URI || '';
}

function runCmd(cmd, args, extraEnv = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      env: { ...process.env, ...extraEnv },
      stdio: 'ignore',
    });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

function clusterOf(account, mode, teeType) {
  return {
    executionMode: mode,
    clusterName: account?.clusterName || null,
    namespace: account?.namespace || 'contract-management',
    teeType,
    runtimeClassName: mode === 'linux-coco-k8s' ? resolveRuntimeClass(account, teeType) : null,
    libvirtUri: mode === 'linux-kvm-snp' ? (account?.libvirtUri || null) : null,
    kdsBaseUrl: account?.kdsBaseUrl || null,
  };
}

async function provisionLinuxCcr({ jobId, contract, account = {}, containerSpec, env = process.env, runner } = {}) {
  const mode = resolveLinuxMode(account, env);
  const teeType = resolveTeeType(account, env);
  const cluster = clusterOf(account, mode, teeType);
  const execCmd = runner || runCmd;
  const attestation = {
    mode: 'simulated',
    teeType,
    note: 'The confidential Linux guest reads a hardware report from /sys/kernel/config/tsm and submits it. Status stays simulated until that report verifies.',
  };

  if (mode === 'linux-kvm-snp') {
    const domainName = jobName(jobId);
    const domainXml = buildLinuxKvmSnpXml({ jobId, contract, account, containerSpec, env });
    const uri = libvirtUriFor(account, env);
    if (!uri) {
      return {
        submitted: false,
        mode,
        spec: { domainName, domainXml },
        cluster,
        attestation,
        error:
          'Linux KVM SEV-SNP domain XML is ready. Set LINUX_CCR_LIBVIRT_URI or cloudAccount.OnPrem.libvirtUri to launch the VM.',
      };
    }
    const xmlPath = path.join(os.tmpdir(), `${domainName}.xml`);
    fs.writeFileSync(xmlPath, domainXml);
    const submitted = await execCmd('virsh', ['-c', uri, 'create', xmlPath]);
    if (!submitted) {
      return {
        submitted: false,
        mode,
        spec: { domainName, domainXml },
        cluster,
        attestation,
        error: 'virsh create on the enterprise Linux SEV-SNP host failed. The VM was not launched.',
      };
    }
    return { submitted: true, mode, spec: { domainName, domainXml }, cluster, attestation, error: null };
  }

  const spec = buildLinuxCocoK8sSpec({ jobId, contract, account, containerSpec, env });
  const kubeconfig = kubeconfigFor(account, env);
  if (!kubeconfig) {
    return {
      submitted: false,
      mode,
      spec,
      cluster,
      attestation,
      error:
        'Enterprise Linux CoCo Job spec is ready. Set LINUX_CCR_KUBECONFIG or cloudAccount.OnPrem.kubeconfigPath to submit the Job.',
    };
  }
  const manifestPath = path.join(os.tmpdir(), `${spec.metadata.name}.json`);
  const token = mintGuestQuoteToken(jobId);
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      linuxQuoteManifest(spec, {
        token,
        apiUrl: account.apiUrl || env.LINUX_CCR_API_URL || '',
      }),
    ),
  );
  const submitted = await execCmd('kubectl', ['apply', '-f', manifestPath], { KUBECONFIG: kubeconfig });
  if (!submitted) {
    return {
      submitted: false,
      mode,
      spec,
      cluster,
      attestation,
      error: 'kubectl apply to the enterprise Linux cluster failed. The Job was not submitted.',
    };
  }
  return { submitted: true, mode, spec, cluster, attestation, error: null };
}

async function teardownLinuxCcr(job, { runner } = {}) {
  const meta = job?.metadata || {};
  const linux = meta.linux || {};
  const execCmd = runner || runCmd;
  if (!linux.submitted) {
    return { tornDown: true, remote: false };
  }
  if (linux.mode === 'linux-kvm-snp') {
    const domainName = linux.spec?.domainName;
    const uri = libvirtUriFor(linux.account || {});
    if (!domainName || !uri) return { tornDown: true, remote: false };
    const ok = await execCmd('virsh', ['-c', uri, 'destroy', domainName]);
    return { tornDown: ok, remote: true };
  }
  const spec = linux.spec || {};
  const name = spec.metadata?.name;
  const namespace = spec.metadata?.namespace;
  const kubeconfig = kubeconfigFor(linux.account || {});
  if (!name || !namespace || !kubeconfig) {
    return { tornDown: true, remote: false };
  }
  const jobDeleted = await execCmd('kubectl', ['delete', 'job', name, '-n', namespace, '--ignore-not-found'], {
    KUBECONFIG: kubeconfig,
  });
  const quoteDeleted = await execCmd(
    'kubectl',
    ['delete', 'configmap', `${name}-quote`, '-n', namespace, '--ignore-not-found'],
    { KUBECONFIG: kubeconfig },
  );
  return { tornDown: jobDeleted && quoteDeleted, remote: true };
}

async function linuxCcrStatus(job) {
  const linux = job?.metadata?.linux || {};
  return {
    executionMode: 'linux-ccr',
    mode: linux.mode || 'linux-coco-k8s',
    submitted: Boolean(linux.submitted),
    status: job?.status || null,
    attestation: linux.attestation || { mode: 'simulated' },
  };
}

module.exports = {
  LINUX_MODES,
  resolveLinuxMode,
  resolveTeeType,
  resolveRuntimeClass,
  buildLinuxCocoK8sSpec,
  linuxQuoteManifest,
  buildLinuxKvmSnpXml,
  provisionLinuxCcr,
  teardownLinuxCcr,
  linuxCcrStatus,
};
