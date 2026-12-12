declare module '../services/vendor/ml-kem.js' {
  export interface MlKemSuite {
    keygen(): { publicKey: Uint8Array; secretKey: Uint8Array };
    encapsulate(publicKey: Uint8Array): { cipherText: Uint8Array; sharedSecret: Uint8Array };
    decapsulate(cipherText: Uint8Array, secretKey: Uint8Array): Uint8Array;
  }
  export const ml_kem768: MlKemSuite;
  export const ml_kem1024: MlKemSuite;
}

declare module '../services/vendor/ml-dsa.js' {
  export interface MlDsaSuite {
    keygen(): { publicKey: Uint8Array; secretKey: Uint8Array };
    sign(message: Uint8Array, secretKey: Uint8Array): Uint8Array;
    verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean;
  }
  export const ml_dsa65: MlDsaSuite;
  export const ml_dsa87: MlDsaSuite;
}
