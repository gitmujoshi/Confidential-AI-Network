/**
 * GPU request for a training Job.
 * A confidential GPU is a node labeled can.gpu/mode=confidential and tainted
 * can.gpu/confidential=true:NoSchedule. The Job does not claim that label is a
 * verified GPU attestation.
 */

function gpuRequest(containerSpec = {}) {
  const count = Number(containerSpec.gpuCount || 0);
  if (!Number.isFinite(count) || count <= 0) return null;
  const type = containerSpec.gpuType ? String(containerSpec.gpuType) : '';
  const confidential = containerSpec.confidentialGpu === true || /confidential/i.test(type);
  return { count: Math.floor(count), type, confidential };
}

function applyGpuToJobSpec(spec, containerSpec) {
  const gpu = gpuRequest(containerSpec);
  if (!gpu) return spec;
  const pod = spec.spec.template.spec;
  const container = pod.containers[0];
  container.resources = container.resources || {};
  container.resources.requests = {
    ...(container.resources.requests || {}),
    'nvidia.com/gpu': String(gpu.count),
  };
  container.resources.limits = {
    ...(container.resources.limits || {}),
    'nvidia.com/gpu': String(gpu.count),
  };
  container.env = container.env || [];
  container.env.push({ name: 'CAN_GPU_COUNT', value: String(gpu.count) });
  if (gpu.type) container.env.push({ name: 'CAN_GPU_TYPE', value: gpu.type });
  if (gpu.confidential) {
    pod.nodeSelector = { ...(pod.nodeSelector || {}), 'can.gpu/mode': 'confidential' };
    pod.tolerations = [
      ...(pod.tolerations || []),
      {
        key: 'can.gpu/confidential',
        operator: 'Equal',
        value: 'true',
        effect: 'NoSchedule',
      },
    ];
    container.env.push({ name: 'CAN_GPU_CONFIDENTIAL', value: 'true' });
  }
  return spec;
}

function localGpuDockerArgs(trainingParams = {}) {
  const gpu = gpuRequest(trainingParams);
  if (!gpu) return [];
  if (gpu.confidential) {
    const err = new Error('CONFIDENTIAL_GPU_LOCAL: a local Docker container cannot provide a confidential GPU');
    err.code = 'CONFIDENTIAL_GPU_LOCAL';
    throw err;
  }
  if (process.env.CAN_LOCAL_GPU !== 'true') {
    const err = new Error('GPU_NOT_AVAILABLE: this machine has no GPU enabled for local training');
    err.code = 'GPU_NOT_AVAILABLE';
    throw err;
  }
  return ['--gpus', String(gpu.count), '-e', `CAN_GPU_COUNT=${gpu.count}`];
}

module.exports = {
  gpuRequest,
  applyGpuToJobSpec,
  localGpuDockerArgs,
};
