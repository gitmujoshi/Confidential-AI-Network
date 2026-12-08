const {
  buildTrainingOwners,
  assertOwnerObjects,
  orchestrateTrainingRelease,
  reportDataMatches,
} = require('../../../training/ownerReleaseGate');

describe('owner release gate', () => {
  const contract = { contractId: 'c1', tdcId: 9, status: 'SIGNED' };

  test('one dataset owner is one data key, and the model owner is separate', () => {
    const owners = buildTrainingOwners({
      datasets: [
        { ownerId: 4, metadata: { kbsEndpoint: 'https://a.example/kbs' } },
        { ownerId: 4, metadata: { kbsEndpoint: 'https://a.example/kbs' } },
        { ownerId: 5, metadata: {} },
      ],
      models: [{ metadata: { kbsEndpoint: 'https://m.example/kbs' } }],
    }, contract);
    expect(owners).toEqual([
      { ownerId: 'user:4', keyType: 'DEK', endpoint: 'https://a.example/kbs' },
      { ownerId: 'user:5', keyType: 'DEK', endpoint: null },
      { ownerId: 'user:9', keyType: 'MEK', endpoint: 'https://m.example/kbs' },
    ]);
  });

  test('owner storage is required only when the flag is set', () => {
    const inputs = { datasets: [{ datasetId: 'd1', metadata: {} }], models: [{ metadata: {} }] };
    expect(() => assertOwnerObjects(inputs, {})).not.toThrow();
    expect(() => assertOwnerObjects(inputs, { CAN_REQUIRE_OWNER_STORAGE: 'true' }))
      .toThrow(/owner object URL/);
  });

  test('report data matches a full field or a leading digest', () => {
    const quote = { reportData: 'ab'.repeat(32) + '00'.repeat(32) };
    expect(reportDataMatches(quote, null)).toBe(true);
    expect(reportDataMatches(quote, '0x' + 'ab'.repeat(32))).toBe(true);
    expect(reportDataMatches(quote, 'ff')).toBe(false);
  });

  test('production does not call a broker before a verified quote and an owner URL', async () => {
    const jcs = { createJob: jest.fn(), orchestrateOwners: jest.fn() };
    const result = await orchestrateTrainingRelease({
      contract,
      inputs: {
        datasets: [{ ownerId: 1, metadata: {} }],
        models: [{ metadata: { kbsEndpoint: 'https://m.example/kbs' } }],
      },
      jcs,
      env: { CAN_KEY_RELEASE_PROFILE: 'production' },
    });
    expect(result.deferred).toBe(true);
    expect(result.summary.state).toBe('WAITING_FOR_QUOTE');
    expect(result.summary.reportFormat).toBe('SIMULATED');
    expect(jcs.createJob).not.toHaveBeenCalled();
  });
});
