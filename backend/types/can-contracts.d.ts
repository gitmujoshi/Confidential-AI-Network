/**
 * Canonical TypeScript contracts for Confidential AI Network's PRR & crypto boundaries.
 */

export type PqcProfile = 'level3' | 'level5';
export type PqcMode = 'hybrid' | 'classical';
export type PartyRole = 'TDP' | 'TDC' | 'TSP' | 'CCRP' | 'Auditor' | 'AppAdmin';

export interface DualSignatureEnvelope {
  v: 1;
  classicalAlg: string;
  classicalSig: string;
  pqcAlg: 'ML-DSA-65' | 'ML-DSA-87';
  pqcSig: string;
}

export interface HybridGuestKeypair {
  hybridPublicKey: string;
  hpkePublicKey: string;
  privateKey: string;
  mlkemSecretKey: string;
  profile: PqcProfile;
  backend: string;
}

export interface KeyReleasePolicyClaims {
  tee_type?: 'sev-snp' | 'tdx' | 'mock' | string;
  debug_enabled?: boolean;
  nonce_fresh?: boolean;
  report_data_bound?: boolean;
}

export interface KeyReleaseDecision {
  allow: boolean;
}

export interface AppErrorEnvelope {
  error: string;
  code: string;
  message: string;
  requestId: string | null;
  details?: unknown;
}

export interface ValidatedEnvConfig {
  readonly nodeEnv: string;
  readonly isProduction: boolean;
  readonly isTest: boolean;
  readonly port: number;
  readonly logLevel: string;
  readonly logFormat: 'json' | 'pretty';
  readonly db: {
    readonly host: string;
    readonly port: number;
    readonly name: string;
    readonly hasDatabaseUrl: boolean;
  };
  readonly cors: {
    readonly allowedOrigins: string[];
  };
  readonly features: {
    readonly blockchainEnabled: boolean;
    readonly sweeperEnabled: boolean;
    readonly sweeperIntervalMs: number;
    readonly enableDebugRoutes: boolean;
  };
  readonly shutdownTimeoutMs: number;
}
