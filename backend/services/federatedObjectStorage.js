/**
 * One dataset object path for local disk, Azure Blob, S3, Cloud Storage, and OCI Object Storage.
 * A cloud copy uses that cloud's CLI. A missing CLI, account, or bucket fails the call.
 * This module does not report a successful upload when the object was not stored.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const BACKENDS = new Set(['local', 'azure-blob', 'aws-s3', 'gcp-gcs', 'oci-object']);

function selectedBackend(explicit) {
  const raw = String(explicit || process.env.DATASET_STORAGE_BACKEND || 'local').trim().toLowerCase();
  const aliases = {
    azure: 'azure-blob',
    blob: 'azure-blob',
    s3: 'aws-s3',
    gcs: 'gcp-gcs',
    'google-cloud-storage': 'gcp-gcs',
    oci: 'oci-object',
  };
  const name = aliases[raw] || raw;
  if (!BACKENDS.has(name)) {
    const err = new Error(`Unknown dataset storage backend: ${name}`);
    err.code = 'STORAGE_BACKEND_UNAVAILABLE';
    throw err;
  }
  return name;
}

function unavailable(message) {
  const err = new Error(message);
  err.code = 'STORAGE_BACKEND_UNAVAILABLE';
  return err;
}

function runCommand(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    child.on('error', () => resolve({ ok: false }));
    child.on('close', (code) => resolve({ ok: code === 0 }));
  });
}

function requireValue(name) {
  const value = process.env[name];
  if (!value) throw unavailable(`${name} is required for this storage backend`);
  return value;
}

function locationFor(backend) {
  if (backend === 'azure-blob') {
    return {
      account: requireValue('AZURE_STORAGE_ACCOUNT'),
      container: requireValue('AZURE_STORAGE_DATASETS_CONTAINER'),
    };
  }
  if (backend === 'aws-s3') {
    return { bucket: requireValue('AWS_S3_BUCKET_DATASETS') };
  }
  if (backend === 'gcp-gcs') {
    return { bucket: requireValue('GCP_GCS_BUCKET_DATASETS') };
  }
  if (backend === 'oci-object') {
    return {
      namespace: requireValue('OCI_OBJECT_STORAGE_NAMESPACE'),
      bucket: process.env.OCI_OBJECT_STORAGE_BUCKET || requireValue('OCI_OBJECT_STORAGE_DATASETS'),
    };
  }
  return {};
}

function objectUri(backend, key) {
  const place = locationFor(backend);
  if (backend === 'azure-blob') {
    return `https://${place.account}.blob.core.windows.net/${place.container}/${key}`;
  }
  if (backend === 'aws-s3') return `s3://${place.bucket}/${key}`;
  if (backend === 'gcp-gcs') return `gs://${place.bucket}/${key}`;
  if (backend === 'oci-object') {
    return `https://objectstorage.oraclecloud.com/n/${place.namespace}/b/${place.bucket}/o/${encodeURIComponent(key)}`;
  }
  return key;
}

function putArgs(backend, key, filePath) {
  const place = locationFor(backend);
  if (backend === 'azure-blob') {
    return ['az', ['storage', 'blob', 'upload', '--auth-mode', 'login', '--only-show-errors', '--overwrite', '--account-name', place.account, '--container-name', place.container, '--name', key, '--file', filePath]];
  }
  if (backend === 'aws-s3') {
    return ['aws', ['s3', 'cp', filePath, `s3://${place.bucket}/${key}`, '--only-show-errors']];
  }
  if (backend === 'gcp-gcs') {
    return ['gcloud', ['storage', 'cp', filePath, `gs://${place.bucket}/${key}`]];
  }
  return ['oci', ['os', 'object', 'put', '--namespace', place.namespace, '--bucket-name', place.bucket, '--name', key, '--file', filePath]];
}

function getArgs(backend, key, filePath) {
  const place = locationFor(backend);
  if (backend === 'azure-blob') {
    return ['az', ['storage', 'blob', 'download', '--auth-mode', 'login', '--only-show-errors', '--account-name', place.account, '--container-name', place.container, '--name', key, '--file', filePath]];
  }
  if (backend === 'aws-s3') {
    return ['aws', ['s3', 'cp', `s3://${place.bucket}/${key}`, filePath, '--only-show-errors']];
  }
  if (backend === 'gcp-gcs') {
    return ['gcloud', ['storage', 'cp', `gs://${place.bucket}/${key}`, filePath]];
  }
  return ['oci', ['os', 'object', 'get', '--namespace', place.namespace, '--bucket-name', place.bucket, '--name', key, '--file', filePath]];
}

async function putFile({ backend, key, filePath, exec = runCommand }) {
  const name = selectedBackend(backend);
  if (name === 'local') {
    return { backend: 'local', key, uri: filePath };
  }
  if (!fs.existsSync(filePath)) throw unavailable(`Dataset file is missing: ${key}`);
  const [command, args] = putArgs(name, key, filePath);
  const result = await exec(command, args);
  if (!result || !result.ok) {
    throw unavailable(`${name} upload failed for ${key}. The cloud CLI must be installed and logged in.`);
  }
  return { backend: name, key, uri: objectUri(name, key) };
}

async function getFile({ backend, key, filePath, exec = runCommand }) {
  const name = selectedBackend(backend);
  if (name === 'local') {
    if (!fs.existsSync(key)) throw unavailable(`Local dataset file is missing: ${key}`);
    return { backend: 'local', key, uri: key };
  }
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const [command, args] = getArgs(name, key, filePath);
  const result = await exec(command, args);
  if (!result || !result.ok || !fs.existsSync(filePath)) {
    throw unavailable(`${name} download failed for ${key}. The cloud CLI must be installed and logged in.`);
  }
  return { backend: name, key, uri: objectUri(name, key) };
}

async function replicateDirectory({ backend, prefix, dir, exec = runCommand }) {
  const name = selectedBackend(backend);
  if (name === 'local') return [];
  const names = await fs.promises.readdir(dir);
  const stored = [];
  for (const fileName of names) {
    const full = path.join(dir, fileName);
    if (!fs.statSync(full).isFile()) continue;
    stored.push(await putFile({
      backend: name,
      key: `${prefix}/${fileName}`,
      filePath: full,
      exec,
    }));
  }
  return stored;
}

module.exports = {
  BACKENDS,
  selectedBackend,
  putFile,
  getFile,
  replicateDirectory,
  objectUri,
};
