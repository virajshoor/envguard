import type { EnvMap, Schema } from './index';

export {
  secretWarnings,
  shannonEntropy,
  type EnvMap,
  type SecretWarningOptions,
  type ValidationResult
} from './index';

export function isDevelopmentEnv(env?: EnvMap | Record<string, unknown>, schema?: Schema): boolean;
