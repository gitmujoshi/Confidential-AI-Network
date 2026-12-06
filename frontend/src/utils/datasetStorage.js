const STORAGE_LABELS = {
  local: 'API host',
  'azure-blob': 'Azure Blob',
  'aws-s3': 'Amazon S3',
  'gcp-gcs': 'Cloud Storage',
  'oci-object': 'OCI Object Storage',
};

export function datasetStorageBackend(dataset) {
  return dataset?.storageBackend || dataset?.storage_backend || '';
}

export function datasetStorageLabel(backend) {
  return STORAGE_LABELS[backend] || '';
}

export function datasetObjectUris(dataset) {
  const objects = dataset?.metadata?.objects;
  if (!Array.isArray(objects)) return [];
  return objects.map((item) => item && item.uri).filter(Boolean);
}

export function trainingFilesLabel(dataset) {
  if (!dataset?.physicalTrainingReady) return 'Metadata only';
  const label = datasetStorageLabel(datasetStorageBackend(dataset));
  return label ? `Training files · ${label}` : 'Training files';
}
