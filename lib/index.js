const {
  SCHEMA_CONDITIONS,
  EnvParseError,
  SchemaParseError,
  isValidEnvKey,
  parseEnvContent,
  parseEnvLines,
  parseEnvFile,
  parseEnvFiles,
  readProcessEnv,
  parseSchemaContent,
  parseSchemaFile,
  getConditions,
  cloneSchema,
  serializeSchema
} = require('./parser');
const {
  presetNames,
  describePresets,
  presetMetadata,
  schemaFromPreset
} = require('./presets');
const {
  secretWarnings,
  shannonEntropy,
  isDevelopmentEnv
} = require('./secrets');
const {
  SUPPORTED_TYPES,
  RESULT_CODES,
  validate,
  validateKey,
  validateDefault,
  validateSchema,
  resolveEnv,
  coerceEnv,
  validateTypeSpec,
  parseTypeSpec,
  testPattern,
  isEmpty,
  isNumber,
  isInteger,
  isBoolean,
  isUrl,
  isUri,
  isEmail,
  isPort,
  isJson,
  isHostname,
  isIp,
  isUuid,
  isDuration,
  isSemver,
  isBase64,
  isHex,
  checkType
} = require('./validator');
const {
  debugCaught,
  isDebugEnabled,
  redactError
} = require('./debug');
const {
  starterSchema,
  looksLikeJson,
  inferType,
  schemaFromEnv,
  generateTypes,
  generateExample,
  generateDocs
} = require('./generator');

let cachedReporter = null;
function getReporter() {
  if (!cachedReporter) {
    cachedReporter = require('./reporter');
  }
  return cachedReporter;
}

function summarizeResults(...args) {
  return getReporter().summarizeResults(...args);
}

function sanitizeResult(...args) {
  return getReporter().sanitizeResult(...args);
}

function sanitizeResults(...args) {
  return getReporter().sanitizeResults(...args);
}

function formatJson(...args) {
  return getReporter().formatJson(...args);
}

function formatJsonError(...args) {
  return getReporter().formatJsonError(...args);
}

function formatResults(...args) {
  return getReporter().formatResults(...args);
}

function formatSummary(...args) {
  return getReporter().formatSummary(...args);
}

function formatCompact(...args) {
  return getReporter().formatCompact(...args);
}

function formatGithubAnnotations(...args) {
  return getReporter().formatGithubAnnotations(...args);
}

function formatSarif(...args) {
  return getReporter().formatSarif(...args);
}

function sanitizeTerminalText(...args) {
  return getReporter().sanitizeTerminalText(...args);
}

class EnvValidationError extends Error {
  constructor(report) {
    const results = sanitizeResults(report && report.results);
    const summary = report && report.summary && typeof report.summary === 'object'
      ? report.summary
      : summarizeResults(results);
    const failures = results.filter((result) => result && result.pass === false);
    const warnings = results.filter((result) => result && result.pass === true && result.severity === 'warning');
    const failedCount = Number.isInteger(summary.failed) ? summary.failed : failures.length;
    const warningCount = Number.isInteger(summary.warnings) ? summary.warnings : warnings.length;
    const items = failedCount > 0 ? failures : warnings;
    const details = items
      .map((result) => {
        const key = typeof result.key === 'string' ? result.key : '';
        const reason = typeof result.reason === 'string' && result.reason ? result.reason : 'Validation failed';
        return key ? `${key}: ${reason}` : reason;
      })
      .filter(Boolean)
      .join('; ');
    const countLabel = failedCount === 0 && warningCount > 0
      ? `0 errors, ${warningCount} warning${warningCount === 1 ? '' : 's'}`
      : `${failedCount} error${failedCount === 1 ? '' : 's'}`;
    super(details
      ? `Environment validation failed (${countLabel}): ${details}`
      : `Environment validation failed (${countLabel})`);
    this.name = 'EnvValidationError';
    this.code = 'ENV_VALIDATION_FAILED';
    this.summary = summary;
    this.results = results;
  }
}

function copyEnvValues(target, source) {
  if (!source || typeof source !== 'object') {
    return target;
  }
  const keys = Object.keys(source);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    target[key] = source[key];
  }
  return target;
}

function layerEnv(baseEnv, overrideEnv) {
  const layered = Object.create(null);
  copyEnvValues(layered, baseEnv);
  copyEnvValues(layered, overrideEnv);
  return layered;
}

function mergeProcessEnv(target, sourceEnv) {
  if (!sourceEnv || typeof sourceEnv !== 'object') {
    return target;
  }
  const keys = Object.keys(sourceEnv);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    const value = sourceEnv[key];
    if (typeof value === 'string') {
      target[key] = value;
    }
  }
  return target;
}

function check(env, schema, options = {}) {
  const results = validate(env, schema, { ...options, includeValues: false });

  if (options.secrets || options.secretWarnings) {
    const warnings = secretWarnings(env, { ...options, schema });
    for (let index = 0; index < warnings.length; index += 1) {
      results.push(warnings[index]);
    }
  }

  const summary = summarizeResults(results, { failOnWarnings: Boolean(options.failOnWarnings) });
  return {
    valid: summary.valid,
    summary,
    results: sanitizeResults(results)
  };
}

function checkFiles(envPath, schemaPath, options = {}) {
  let env;
  if (envPath) {
    env = parseEnvFiles(envPath, options);
    if (options.processEnv === true) {
      mergeProcessEnv(env, options.processEnvSource || process.env);
    }
  } else if (options.processEnv === true) {
    env = readProcessEnv(options.processEnvSource || process.env);
  } else {
    env = parseEnvFile(envPath, options);
  }
  const schema = parseSchemaFile(schemaPath, options);
  return check(env, schema, options);
}

function loadEnv(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('loadEnv(options) requires an options object');
  }

  let envObj;
  if (options.env !== undefined) {
    if (!options.env || typeof options.env !== 'object' || Array.isArray(options.env)) {
      throw new TypeError('loadEnv(options.env) requires an env object');
    }
    envObj = layerEnv(options.env, null);
    if (options.processEnv === true) {
      mergeProcessEnv(envObj, options.processEnvSource || process.env);
    }
  } else {
    const configuredEnvPath = options.envPaths || options.envPath;
    if (configuredEnvPath) {
      envObj = parseEnvFiles(configuredEnvPath, options);
      if (options.processEnv === true) {
        mergeProcessEnv(envObj, options.processEnvSource || process.env);
      }
    } else if (options.processEnv === true) {
      envObj = readProcessEnv(options.processEnvSource || process.env);
    } else {
      envObj = parseEnvFiles('.env', options);
    }
  }

  const schemaObj = options.schema !== undefined
    ? options.schema
    : parseSchemaFile(options.schemaPath || '.env.schema', options);
  const report = check(envObj, schemaObj, options);
  if (!report.valid) {
    throw new EnvValidationError(report);
  }
  return coerceEnv(envObj, schemaObj, options);
}

module.exports = {
  SCHEMA_CONDITIONS,
  EnvParseError,
  SchemaParseError,
  isValidEnvKey,
  parseEnvContent,
  parseEnvLines,
  parseEnvFile,
  parseEnvFiles,
  readProcessEnv,
  parseSchemaContent,
  parseSchemaFile,
  getConditions,
  cloneSchema,
  serializeSchema,
  presetNames,
  describePresets,
  presetMetadata,
  schemaFromPreset,
  secretWarnings,
  shannonEntropy,
  isDevelopmentEnv,
  SUPPORTED_TYPES,
  RESULT_CODES,
  validate,
  validateKey,
  validateDefault,
  validateSchema,
  resolveEnv,
  coerceEnv,
  validateTypeSpec,
  parseTypeSpec,
  testPattern,
  isEmpty,
  isNumber,
  isInteger,
  isBoolean,
  isUrl,
  isUri,
  isEmail,
  isPort,
  isJson,
  isHostname,
  isIp,
  isUuid,
  isDuration,
  isSemver,
  isBase64,
  isHex,
  checkType,
  debugCaught,
  isDebugEnabled,
  redactError,
  starterSchema,
  looksLikeJson,
  inferType,
  schemaFromEnv,
  generateTypes,
  generateExample,
  generateDocs,
  summarizeResults,
  sanitizeResult,
  sanitizeResults,
  formatJson,
  formatJsonError,
  formatResults,
  formatSummary,
  formatCompact,
  formatGithubAnnotations,
  formatSarif,
  sanitizeTerminalText,
  EnvValidationError,
  check,
  checkFiles,
  loadEnv
};
