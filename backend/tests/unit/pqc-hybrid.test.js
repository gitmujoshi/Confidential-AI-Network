const {
  generateMlKem768,
  hybridPublicKey,
  hybridSeal,
  hybridOpen,
  generateMlDsa65,
  verifyMlDsa65,
  pqcMode,
} = require('../../services/pqc');
const { generateHpkeKeyPair } = require('../../services/hpke');

describe('post-quantum hybrid wrap', () => {
  test('the default mode is hybrid', () => {
    expect(pqcMode({})).toBe('hybrid');
    expect(pqcMode({ CAN_PQC_MODE: 'classical' })).toBe('classical');
  });

  test('ML-KEM-768 and X25519 are both required to open a sealed key', async () => {
    const hpke = generateHpkeKeyPair();
    const kem = await generateMlKem768();
    const other = await generateMlKem768();
    const publicKey = hybridPublicKey(hpke.publicKey, kem.publicKey);
    const sealed = await hybridSeal({
      recipientPublicKey: publicKey,
      plaintext: Buffer.from('dataset-dek'),
    });
    expect(sealed.startsWith('hybrid1.')).toBe(true);
    const opened = await hybridOpen({
      recipientPrivateKey: hpke.privateKey,
      mlkemSecretKey: kem.secretKey,
      encapsulated: sealed,
    });
    expect(opened.toString()).toBe('dataset-dek');
    await expect(hybridOpen({
      recipientPrivateKey: hpke.privateKey,
      mlkemSecretKey: other.secretKey,
      encapsulated: sealed,
    })).rejects.toThrow();
  });

  test('an ML-DSA-65 signature verifies beside the receipt body', async () => {
    const signer = await generateMlDsa65();
    const body = Buffer.from('receipt-body');
    const signature = signer.sign(body);
    expect(await verifyMlDsa65({
      message: body,
      signature,
      publicKey: signer.publicKey,
    })).toBe(true);
    expect(await verifyMlDsa65({
      message: Buffer.from('other'),
      signature,
      publicKey: signer.publicKey,
    })).toBe(false);
  });
});
