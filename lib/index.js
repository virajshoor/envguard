const {
  SCHEMA_CONDITIONS,
  EnvParseError,
  SchemaParseError,
  isValidEnvKey,
  parseEnvContent,
  parseEnvLines,
  parseEnvFile,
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
  shannonEntropy
} = require('./secrets');
const {
  SUPPORTED_TYPES,
  RESULT_CODES,
  validate,
  validateKey,
  validateDefault,
  validateSchema,
  resolveEnv,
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
  schemaFromEnv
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

function sanitizeTerminalText(...args) {
  return getReporter().sanitizeTerminalText(...args);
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
  const env = parseEnvFile(envPath, options);
  const schema = parseSchemaFile(schemaPath, options);
  return check(env, schema, options);
}

module.exports = {
  SCHEMA_CONDITIONS,
  EnvParseError,
  SchemaParseError,
  isValidEnvKey,
  parseEnvContent,
  parseEnvLines,
  parseEnvFile,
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
  SUPPORTED_TYPES,
  RESULT_CODES,
  validate,
  validateKey,
  validateDefault,
  validateSchema,
  resolveEnv,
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
  summarizeResults,
  sanitizeResult,
  sanitizeResults,
  formatJson,
  formatJsonError,
  formatResults,
  formatSummary,
  formatCompact,
  formatGithubAnnotations,
  sanitizeTerminalText,
  check,
  checkFiles
};
