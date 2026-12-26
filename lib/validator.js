const { suggestKey } = require('./match');
const {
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
  isHex
} = require('./validation/types');
const { RESULT_CODES, testPattern } = require('./validation/constraints');
const {
  SCHEMA_CONDITIONS,
  SUPPORTED_TYPES,
  validateKey,
  validateDefault,
  resolveEnv,
  validateTypeSpec,
  parseTypeSpec,
  checkType,
  validateTypeSpecShape,
  createCustomTypeState,
  hasOwn,
  getLocalConditions,
  validateKeyWithCache
} = require('./validation/rules');
const { validateCondition } = require('./validation/conditions');
const { validateSchema } = require('./validation/schema');
const { coerceEnv } = require('./validation/coercion');

function keyList(value) {
  if (!value || value === true) {
    return [];
  }
  return typeof value === 'string' ? [value] : Array.from(value);
}

function appendStrictFailures(results, env, schema, options = {}, includeValues = true) {
  const ignoreKeys = keyList(options.ignoreKeys);
  const allowKeys = options.allowUnknown !== true ? keyList(options.allowUnknown) : [];
  let ignored = null;
  if (ignoreKeys.length > 0 || allowKeys.length > 0) {
    ignored = new Set(ignoreKeys);
    for (let index = 0; index < allowKeys.length; index += 1) {
      ignored.add(allowKeys[index]);
    }
  }

  const candidates = Object.keys(schema).filter(key => schema[key]?.key === key && !hasOwn(env, key));
  const envKeys = Object.keys(env);
  for (let index = 0; index < envKeys.length; index += 1) {
    const key = envKeys[index];
    const schemaValue = hasOwn(schema, key) ? schema[key] : undefined;
    const documented = schemaValue && typeof schemaValue === 'object' && !Array.isArray(schemaValue) && schemaValue.key === key;
    if ((ignored !== null && ignored.has(key)) || documented) {
      continue;
    }

    const suggestion = suggestKey(key, candidates);
    results.push({
      key,
      type: 'unknown',
      required: false,
      ...(includeValues ? { value: undefined } : {}),
      pass: false,
      code: RESULT_CODES.UNKNOWN_KEY,
      ruleKind: 'strict',
      reason: 'Unknown key not in schema' + (suggestion ? `. Did you mean ${suggestion}?` : '')
    });
  }
}

function validate(env, schema, options = {}) {
  if (!env || typeof env !== 'object' || Array.isArray(env)) {
    throw new TypeError('validate(env, schema) requires an env object');
  }

  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new TypeError('validate(env, schema) requires a schema object');
  }

  const schemaKeys = Object.keys(schema);
  const conditions = getLocalConditions(schema);
  const includeValues = options.includeValues !== false;
  const customTypeState = createCustomTypeState(options);
  const defaultErrorCache = conditions.length > 0 ? new Map() : null;
  const conditionFailures = [];

  for (let index = 0; index < conditions.length; index += 1) {
    const result = validateCondition(env, conditions[index], schema, defaultErrorCache, includeValues, customTypeState);
    if (result) {
      conditionFailures.push(result);
    }
  }

  let conditionFailureKeys = null;
  if (conditionFailures.length > 0) {
    conditionFailureKeys = new Set();
    for (let index = 0; index < conditionFailures.length; index += 1) {
      const failure = conditionFailures[index];
      if (Array.isArray(failure.keys)) {
        for (const key of failure.keys) {
          conditionFailureKeys.add(key);
        }
      } else {
        conditionFailureKeys.add(failure.key);
      }
    }
  }
  const results = [];
  let ruleCount = 0;

  for (let index = 0; index < schemaKeys.length; index += 1) {
    const key = schemaKeys[index];
    const entry = schema[key];
    if (key === '__conditions' && Array.isArray(entry)) {
      continue;
    }
    if (!entry || typeof entry !== 'object' || typeof entry.key !== 'string') {
      continue;
    }
    ruleCount += 1;
    const result = validateKeyWithCache(env, entry, includeValues, defaultErrorCache, customTypeState);
    const suppressed = conditionFailureKeys !== null &&
      (result.code === RESULT_CODES.OPTIONAL_NOT_SET || result.code === RESULT_CODES.DEFAULT_DECLARED) &&
      conditionFailureKeys.has(result.key);
    if (!suppressed) {
      results.push(result);
    }
  }

  for (let index = 0; index < conditionFailures.length; index += 1) {
    results.push(conditionFailures[index]);
  }

  if (ruleCount === 0 && options.warnEmptySchema) {
    if (includeValues) {
      results.push({
        key: '',
        type: 'schema',
        required: false,
        value: undefined,
        pass: true,
        severity: 'warning',
        code: RESULT_CODES.EMPTY_SCHEMA,
        ruleKind: 'schema',
        reason: 'Schema contains no rules'
      });
    } else {
      results.push({
        key: '',
        type: 'schema',
        required: false,
        pass: true,
        severity: 'warning',
        code: RESULT_CODES.EMPTY_SCHEMA,
        ruleKind: 'schema',
        reason: 'Schema contains no rules'
      });
    }
  }

  if (options.strict && options.allowUnknown !== true) {
    appendStrictFailures(results, env, schema, options, includeValues);
  }

  return results;
}

module.exports = {
  SCHEMA_CONDITIONS,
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
};

Object.defineProperty(module.exports, 'validateTypeSpecShape', {
  value: validateTypeSpecShape,
  enumerable: false
});
Object.defineProperty(module.exports, 'createCustomTypeState', {
  value: createCustomTypeState,
  enumerable: false
});
