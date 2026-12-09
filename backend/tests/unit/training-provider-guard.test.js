jest.mock('../../models', () => ({
  TrainingJob: { create: jest.fn(), findOne: jest.fn() },
  sequelize: { authenticate: jest.fn(), close: jest.fn() },
}));

const db = require('../../models');
const TdcTrainingExecutionService = require('../../../training/tdcTrainingExecutionService');

describe('cloud training provider guard', () => {
  test('AWS returns 501 before any job or key-release record is written', async () => {
    const service = new TdcTrainingExecutionService();
    await expect(
      service.startCloudTraining({
        contract: { contractId: 'c1', tdcId: 1 },
        userId: 1,
        decision: { ok: true, provider: 'AWS', executionMode: 'aws-ccr' },
        governance: {},
        withGovernance: async (id) => ({ jobId: id }),
      })
    ).rejects.toMatchObject({ statusCode: 501, message: expect.stringContaining('Training was not started') });
    expect(db.TrainingJob.create).not.toHaveBeenCalled();
  });
});
