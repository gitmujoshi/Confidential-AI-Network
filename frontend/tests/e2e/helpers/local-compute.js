/**
 * Contract compute block used by local E2E fixtures.
 * gpuCount stays 0 so local Docker does not request a GPU.
 */
function localCompute({ cpuCores = 2, memoryGB = 4 } = {}) {
  return {
    cpuCores,
    memoryGB,
    gpuCount: 0,
    gpuType: null,
    confidentialGpu: false,
  };
}

function localContainerSpec({
  cpuCores = 2,
  memoryGB = 4,
  image = 'contractmanagement/local-trainer:latest',
} = {}) {
  return {
    image,
    command: 'python train.py',
    ...localCompute({ cpuCores, memoryGB }),
  };
}

const LOCAL_GPU_PARAMS = {
  gpuCount: 0,
  gpuType: null,
  confidentialGpu: false,
};

module.exports = {
  localCompute,
  localContainerSpec,
  LOCAL_GPU_PARAMS,
};
