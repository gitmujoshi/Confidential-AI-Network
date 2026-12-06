const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  selectedBackend,
  putFile,
  replicateDirectory,
} = require('../../services/federatedObjectStorage');

describe('federated object storage', () => {
  const previous = { ...process.env };

  afterEach(() => {
    process.env = { ...previous };
  });

  it('keeps a local file on the local backend', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'can-store-'));
    const filePath = path.join(dir, 'rows.csv');
    fs.writeFileSync(filePath, 'a,b\n1,2\n');
    const stored = await putFile({ backend: 'local', key: 'rows.csv', filePath });
    expect(stored.backend).toBe('local');
    expect(stored.uri).toBe(filePath);
  });

  it('fails closed when the Azure account is missing', async () => {
    delete process.env.AZURE_STORAGE_ACCOUNT;
    delete process.env.AZURE_STORAGE_DATASETS_CONTAINER;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'can-store-'));
    const filePath = path.join(dir, 'rows.csv');
    fs.writeFileSync(filePath, 'a\n');
    await expect(putFile({ backend: 'azure-blob', key: 'set/rows.csv', filePath })).rejects.toMatchObject({
      code: 'STORAGE_BACKEND_UNAVAILABLE',
    });
  });

  it('uploads with the cloud CLI and records the object uri', async () => {
    process.env.AZURE_STORAGE_ACCOUNT = 'candevdata';
    process.env.AZURE_STORAGE_DATASETS_CONTAINER = 'datasets';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'can-store-'));
    fs.writeFileSync(path.join(dir, 'rows.csv'), 'a\n');
    const calls = [];
    const objects = await replicateDirectory({
      backend: 'azure-blob',
      prefix: 'dataset-1',
      dir,
      exec: async (command, args) => {
        calls.push([command, args]);
        return { ok: true };
      },
    });
    expect(calls[0][0]).toBe('az');
    expect(calls[0][1]).toEqual(expect.arrayContaining(['storage', 'blob', 'upload', 'dataset-1/rows.csv']));
    expect(objects[0].uri).toBe('https://candevdata.blob.core.windows.net/datasets/dataset-1/rows.csv');
    expect(selectedBackend('s3')).toBe('aws-s3');
  });

  it('does not report success when the CLI fails', async () => {
    process.env.AWS_S3_BUCKET_DATASETS = 'can-datasets';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'can-store-'));
    const filePath = path.join(dir, 'rows.csv');
    fs.writeFileSync(filePath, 'a\n');
    await expect(putFile({
      backend: 'aws-s3',
      key: 'dataset-1/rows.csv',
      filePath,
      exec: async () => ({ ok: false }),
    })).rejects.toMatchObject({ code: 'STORAGE_BACKEND_UNAVAILABLE' });
  });
});
