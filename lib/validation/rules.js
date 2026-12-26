const {
  isEmpty,
  isNumber,
  isInteger,
  isBoolean,
  isUrl,
  isEmail,
  isPort,
  isHostname,
  isUuid,
  isDuration,
  isSemver,
  isBase64,
  isHex,
  isUriWithProtocols,
  isIpWithVersion,
  parseJsonValue,
  INVALID_JSON,
  URI_SCHEME_PATTERN
} = require('./types');
const { RESULT_CODES, testPattern, lengthError } = require('./constraints');
const { debugCaught } = require('../debug');

const SCHEMA_CONDITIONS = Symbol.for('envguard.conditions');
const TYPE_CACHE_LIMIT = 512;
const typeSpecCache = new Map();
const typeSpecMetaCache = new Map();

const TYPE_SPEC_PATTERN = /^([A-Za-z][A-Za-z0-9_-]*)(?:\((.*)\))?$/;

const SUPPORTED_TYPES = Object.freeze([
  'string',
  'number',
  'boolean',
  'url',
  'uri',
  'email',
  'port',
  'integer',
  'float',
  'json',
  'enum',
  'enum-i',
  'hostname',
  'host',
  'ip',
  'uuid',
  'duration',
  'semver',
  'base64',
  'hex'
]);

const VALID_TYPES = new Set(SUPPORTED_TYPES);
const CUSTOM_TYPE_NAME_PATTERN = /^[a-z][a-z0-9_-]*$/;
const IGNORED_CUSTOM_TYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isCustomTypeMap(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeCustomTypes(customTypes) {
  if (!isCustomTypeMap(customTypes)) {
    throw new TypeError('options.customTypes must be a plain object');
  }

  const normalized = Object.create(null);
  const names = Object.keys(customTypes);
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];
    if (IGNORED_CUSTOM_TYPE_KEYS.has(name)) {
      continue;
    }
    if (!CUSTOM_TYPE_NAME_PATTERN.test(name)) {
      throw new TypeError(`Invalid custom type name "${name}": expected lowercase letters, numbers, hyphens, or underscores`);
    }
    if (VALID_TYPES.has(name)) {
      continue;
    }

    const definition = customTypes[name];
    let validateFn;
    let coerceFn;
    let tsType;
    let example;
    if (typeof definition === 'function') {
      validateFn = definition;
    } else if (definition && typeof definition === 'object' && !Array.isArray(definition)) {
      validateFn = definition.validate;
      coerceFn = definition.coerce;
      tsType = definition.tsType;
      example = definition.example;
    }

    if (typeof validateFn !== 'function') {
      throw new TypeError(`Invalid custom type "${name}": expected a validator function or a descriptor with a validate function`);
    }
    if (coerceFn !== undefined && typeof coerceFn !== 'function') {
      throw new TypeError(`Invalid custom type "${name}": coerce must be a function`);
    }
    if (tsType !== undefined && typeof tsType !== 'string') {
      throw new TypeError(`Invalid custom type "${name}": tsType must be a string`);
    }
    if (example !== undefined && typeof example !== 'string') {
      throw new TypeError(`Invalid custom type "${name}": example must be a string`);
    }

    normalized[name] = {
      validate: validateFn,
      coerce: coerceFn,
      tsType,
      example
    };
  }
  return normalized;
}

function createCustomTypeState(options) {
  if (!options || options.customTypes === undefined || options.customTypes === null) {
    return null;
  }
  return { source: options.customTypes, normalized: undefined };
}

function ensureCustomTypesNormalized(state) {
  if (state.normalized === undefined) {
    state.normalized = normalizeCustomTypes(state.source);
  }
  return state.normalized;
}

function resolveCustomType(baseType, state) {
  if (state === null) {
    return null;
  }
  const customTypes = ensureCustomTypesNormalized(state);
  if (VALID_TYPES.has(baseType)) {
    return null;
  }
  return hasOwn(customTypes, baseType) ? customTypes[baseType] : null;
}


function splitArgs(value) {
  return value.split(',').map((item) => item.trim());
}

function parseTypeSpec(type) {
  if (typeof type !== 'string') {
    return { baseType: '', args: [], hasArguments: false, error: `Unknown schema type "${String(type)}"` };
  }

  const cached = typeSpecCache.get(type);
  if (cached !== undefined) {
    return cached;
  }

  let parsed;
  const match = TYPE_SPEC_PATTERN.exec(type);
  if (!match || (match[2] !== undefined && /[()]/.test(match[2]))) {
    parsed = { baseType: type, args: [], hasArguments: false, error: `Unknown schema type "${type}"` };
  } else {
    parsed = {
      baseType: match[1],
      args: match[2] === undefined ? [] : splitArgs(match[2]),
      hasArguments: match[2] !== undefined,
      error: null
    };
  }

  Object.freeze(parsed.args);
  Object.freeze(parsed);
  if (typeSpecCache.size >= TYPE_CACHE_LIMIT) {
    typeSpecCache.delete(typeSpecCache.keys().next().value);
  }
  typeSpecCache.set(type, parsed);
  return parsed;
}

function validRangeBound(value, baseType) {
  return baseType === 'integer' ? isInteger(value) : isNumber(value);
}

function computeTypeSpecShapeError(spec, type, customType = null) {
  if (spec.error) {
    return spec.error;
  }

  const { baseType, args, hasArguments } = spec;
  if (!VALID_TYPES.has(baseType)) {
    return customType ? null : `Unknown schema type "${type}"`;
  }

  if (baseType === 'enum' || baseType === 'enum-i') {
    if (!hasArguments || args.length === 0 || (args.length === 1 && args[0] === '')) {
      return 'Enum type requires at least one value';
    }

    if (args.some((arg) => arg === '')) {
      return 'Enum values must not be empty';
    }

    const seen = new Set();
    for (const arg of args) {
      const normalized = baseType === 'enum-i' ? arg.toLowerCase() : arg;
      if (seen.has(normalized)) {
        return `Duplicate enum value: ${arg}`;
      }
      seen.add(normalized);
    }
    return null;
  }

  if (baseType === 'number' || baseType === 'integer' || baseType === 'float') {
    if (!hasArguments) {
      return null;
    }

    if (args.length !== 2 || args.some((arg) => !validRangeBound(arg, baseType))) {
      return `Invalid ${baseType} range`;
    }

    const minimum = Number(args[0]);
    const maximum = Number(args[1]);
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum > maximum) {
      return `Invalid ${baseType} range`;
    }
    return null;
  }

  if (baseType === 'uri') {
    if (!hasArguments) {
      return null;
    }
    if (args.length === 0 || args.some((arg) => !URI_SCHEME_PATTERN.test(arg))) {
      return 'Invalid uri scheme list';
    }
    return null;
  }

  if (baseType === 'ip') {
    if (!hasArguments) {
      return null;
    }
    if (args.length !== 1 || !['v4', 'v6', '4', '6'].includes(args[0].toLowerCase())) {
      return 'Invalid ip version';
    }
    return null;
  }

  if (baseType === 'json') {
    if (!hasArguments) {
      return null;
    }
    if (args.length !== 1 || (args[0] !== 'object' && args[0] !== 'array')) {
      return 'Invalid json shape';
    }
    return null;
  }

  if (args.length > 0 || (hasArguments && args.length === 0)) {
    return `Type "${baseType}" does not accept arguments`;
  }

  return null;
}

function getTypeSpecMetaWithState(type, state) {
  if (typeof type !== 'string') {
    return {
      spec: parseTypeSpec(type),
      shapeError: `Unknown schema type "${String(type)}"`,
      min: undefined,
      max: undefined,
      enumSet: null,
      enumLowerSet: null,
      protocolSet: null,
      ipVersion: undefined,
      customType: null
    };
  }

  let cached;
  let customType = null;
  if (state === null) {
    cached = typeSpecMetaCache.get(type);
    if (cached !== undefined) {
      return cached;
    }
  } else {
    const customTypes = ensureCustomTypesNormalized(state);
    cached = typeSpecMetaCache.get(type);
    if (cached !== undefined) {
      if (cached.shapeError === null || VALID_TYPES.has(cached.spec.baseType)) {
        return cached;
      }
      customType = hasOwn(customTypes, cached.spec.baseType) ? customTypes[cached.spec.baseType] : null;
      if (customType === null) {
        return cached;
      }
    }
  }

  const spec = cached !== undefined ? cached.spec : parseTypeSpec(type);
  if (customType === null && state !== null) {
    customType = resolveCustomType(spec.baseType, state);
  }

  const shapeError = computeTypeSpecShapeError(spec, type, customType);
  let min;
  let max;
  let enumSet = null;
  let enumLowerSet = null;
  let protocolSet = null;
  let ipVersion;

  if (!shapeError) {
    const { baseType, args } = spec;
    if (baseType === 'enum') {
      enumSet = new Set(args);
    } else if (baseType === 'enum-i') {
      enumLowerSet = new Set(args.map((arg) => arg.toLowerCase()));
    } else if (args.length > 0 && (baseType === 'number' || baseType === 'integer' || baseType === 'float')) {
      min = Number(args[0]);
      max = Number(args[1]);
    } else if (args.length > 0 && baseType === 'uri') {
      protocolSet = new Set(args.map((arg) => arg.toLowerCase()));
    } else if (args.length > 0 && baseType === 'ip') {
      ipVersion = Number(args[0].toLowerCase().replace(/^v/, ''));
    }
  }

  const meta = { spec, shapeError, min, max, enumSet, enumLowerSet, protocolSet, ipVersion, customType };
  if (customType === null) {
    if (typeSpecMetaCache.size >= TYPE_CACHE_LIMIT) {
      typeSpecMetaCache.delete(typeSpecMetaCache.keys().next().value);
    }
    typeSpecMetaCache.set(type, meta);
  }
  return meta;
}

function getTypeSpecMeta(type, options = {}) {
  return getTypeSpecMetaWithState(type, createCustomTypeState(options));
}

function validateTypeSpecShape(type, options = {}, customTypeState) {
  const state = customTypeState !== undefined ? customTypeState : createCustomTypeState(options);
  return getTypeSpecMetaWithState(type, state).shapeError;
}

function validateTypeSpec(type, value, options = {}) {
  const meta = getTypeSpecMeta(type, options);
  if (meta.shapeError) {
    return meta.shapeError;
  }

  if (arguments.length > 1) {
    return checkTypeWithMeta(value, meta);
  }

  return null;
}

function stringValueSafely(value) {
  if (typeof value === 'string') {
    return value;
  }
  try {
    return String(value);
  } catch (_error) {
    return '';
  }
}

function redactCustomReason(reason, value, baseType) {
  const fallback = `Expected a valid ${baseType}`;
  if (typeof reason !== 'string' || reason.length === 0) {
    return fallback;
  }

  const text = stringValueSafely(value);
  return text && reason.includes(text) ? reason.replaceAll(text, '[redacted]') : reason;
}

const SENSITIVE_RULE_KEY_PATTERN = /(?:secret|token|password|passwd|pwd|private_key|api_key|access_key|jwt)|(?:^|[^a-z0-9])(?:pin|private|credentials?|signature|signing)(?:[^a-z0-9]|$)/i;

function isSensitiveRule(rule) {
  return Boolean(rule && (rule.sensitive || (typeof rule.key === 'string' && SENSITIVE_RULE_KEY_PATTERN.test(rule.key))));
}

function checkCustomType(value, args, customType, baseType, sensitive = false) {
  const fallback = `Expected a valid ${baseType}`;
  let outcome;
  try {
    outcome = customType.validate(value, args);
  } catch (_error) {
    debugCaught(null, 'custom-type');
    return fallback;
  }

  if (outcome === true) {
    return null;
  }
  if (outcome && typeof outcome === 'object' && !Array.isArray(outcome) && outcome.valid === true) {
    return null;
  }

  if (sensitive) {
    return fallback;
  }

  if (typeof outcome === 'string') {
    return redactCustomReason(outcome, value, baseType);
  }
  if (outcome && typeof outcome === 'object' && !Array.isArray(outcome) && typeof outcome.reason === 'string') {
    return redactCustomReason(outcome.reason, value, baseType);
  }
  return fallback;
}

function checkTypeWithMeta(value, meta, sensitive = false) {
  if (meta.shapeError) {
    return meta.shapeError;
  }

  const { baseType, args } = meta.spec;

  if (meta.customType) {
    return checkCustomType(value, args, meta.customType, baseType, sensitive);
  }

  switch (baseType) {
    case 'string':
      return null;
    case 'enum':
    case 'enum-i': {
      const text = typeof value === 'string' ? value : String(value);
      const matches = baseType === 'enum-i'
        ? meta.enumLowerSet.has(text.toLowerCase())
        : meta.enumSet.has(text);
      if (matches) {
        return null;
      }
      return sensitive ? 'Expected a valid enum value' : `Expected one of: ${args.join(', ')}`;
    }
    case 'number':
      if (!isNumber(value)) {
        return 'Expected a number';
      }
      break;
    case 'boolean':
      return isBoolean(value) ? null : 'Expected true or false';
    case 'url':
      return isUrl(value) ? null : 'Expected a valid http(s) URL';
    case 'uri':
      return isUriWithProtocols(value, meta.protocolSet)
        ? null
        : (args.length > 0 ? `Expected a valid URI with scheme: ${args.join(', ')}` : 'Expected a valid URI');
    case 'email':
      return isEmail(value) ? null : 'Expected a valid email address';
    case 'port':
      return isPort(value) ? null : 'Expected a port between 1 and 65535';
    case 'integer':
      if (!isInteger(value)) {
        return 'Expected an integer';
      }
      break;
    case 'float':
      if (!isNumber(value)) {
        return 'Expected a float';
      }
      break;
    case 'hostname':
    case 'host':
      return isHostname(value) ? null : 'Expected a valid hostname';
    case 'ip':
      return isIpWithVersion(value, meta.ipVersion)
        ? null
        : (args.length > 0 ? `Expected a valid IPv${args[0].toLowerCase().replace(/^v/, '')} address` : 'Expected a valid IP address');
    case 'uuid':
      return isUuid(value) ? null : 'Expected a valid UUID';
    case 'duration':
      return isDuration(value) ? null : 'Expected a duration such as 500ms, 30s, 5m, 2h, or 7d';
    case 'semver':
      return isSemver(value) ? null : 'Expected a valid semantic version';
    case 'base64':
      return isBase64(value) ? null : 'Expected valid base64';
    case 'hex':
      return isHex(value) ? null : 'Expected a hexadecimal value';
    case 'json': {
      const parsed = parseJsonValue(value);
      if (parsed === INVALID_JSON) {
        return 'Expected valid JSON';
      }
      if (args[0] === 'object' && (parsed === null || Array.isArray(parsed) || typeof parsed !== 'object')) {
        return 'Expected a JSON object';
      }
      if (args[0] === 'array' && !Array.isArray(parsed)) {
        return 'Expected a JSON array';
      }
      return null;
    }
    default:
      return null;
  }

  if (meta.min !== undefined) {
    const number = Number(value);
    if (number < meta.min || number > meta.max) {
      return `Expected ${baseType} between ${meta.min} and ${meta.max}`;
    }
  }

  return null;
}

function checkType(value, type, options = {}) {
  return checkTypeWithMeta(value, getTypeSpecMeta(type, options));
}

function makeResult(rule, value, pass, code, reason, includeValues, severity) {
  const required = Boolean(rule.required);
  if (includeValues) {
    if (severity) {
      return { key: rule.key, type: rule.type, required, value, pass, code, ruleKind: 'rule', severity, reason };
    }
    return { key: rule.key, type: rule.type, required, value, pass, code, ruleKind: 'rule', reason };
  }
  if (severity) {
    return { key: rule.key, type: rule.type, required, pass, code, ruleKind: 'rule', severity, reason };
  }
  return { key: rule.key, type: rule.type, required, pass, code, ruleKind: 'rule', reason };
}

function validateDefaultWithMeta(rule, meta) {
  if (rule.defaultValue === undefined) {
    return null;
  }

  if (isEmpty(rule.defaultValue)) {
    return rule.allowEmpty ? null : 'Value is empty';
  }

  const typeError = checkTypeWithMeta(rule.defaultValue, meta, isSensitiveRule(rule));
  if (typeError) {
    return typeError;
  }

  const lengths = lengthError(rule.defaultValue, rule);
  if (lengths) {
    return lengths.reason;
  }

  if (rule.pattern && !testPattern(rule.pattern, rule.defaultValue)) {
    return `does not match ${rule.pattern}`;
  }

  return null;
}

function validateDefault(rule, options = {}) {
  return validateDefaultWithMeta(rule, getTypeSpecMeta(rule.type, options));
}

function getDefaultError(rule, defaultErrorCache, meta, customTypeState) {
  if (rule.defaultValue === undefined) {
    return null;
  }
  if (defaultErrorCache && defaultErrorCache.has(rule)) {
    return defaultErrorCache.get(rule);
  }
  const error = validateDefaultWithMeta(rule, meta || getTypeSpecMetaWithState(rule.type, customTypeState));
  if (defaultErrorCache) {
    defaultErrorCache.set(rule, error);
  }
  return error;
}

function validateKeyWithCache(env, rule, includeValues, defaultErrorCache, customTypeState) {
  const present = Boolean(env) && hasOwn(env, rule.key);
  const value = present ? env[rule.key] : undefined;
  const meta = getTypeSpecMetaWithState(rule.type, customTypeState);

  if (meta.shapeError) {
    return makeResult(rule, present ? value : undefined, false, RESULT_CODES.INVALID_SCHEMA, meta.shapeError, includeValues);
  }

  if (rule.pattern && !(rule.pattern instanceof RegExp)) {
    return makeResult(rule, present ? value : undefined, false, RESULT_CODES.INVALID_PATTERN, 'Invalid schema pattern', includeValues);
  }

  const defaultError = getDefaultError(rule, defaultErrorCache, meta, customTypeState);
  if (defaultError) {
    return makeResult(rule, present ? value : undefined, false, RESULT_CODES.INVALID_DEFAULT, `Invalid schema default: ${defaultError}`, includeValues);
  }

  if (!present) {
    if (rule.defaultValue !== undefined) {
      return makeResult(rule, undefined, true, RESULT_CODES.DEFAULT_DECLARED, 'Default declared in schema', includeValues);
    }

    return makeResult(
      rule,
      undefined,
      !rule.required,
      rule.required ? RESULT_CODES.MISSING_REQUIRED : RESULT_CODES.OPTIONAL_NOT_SET,
      rule.required ? 'Missing required key' : 'Optional key not set',
      includeValues
    );
  }

  if (isEmpty(value)) {
    if (rule.allowEmpty) {
      if (rule.deprecated) {
        return makeResult(rule, value, true, RESULT_CODES.DEPRECATED, rule.deprecatedReason || 'Deprecated key is still set', includeValues, 'warning');
      }

      return makeResult(rule, value, true, RESULT_CODES.EMPTY_ALLOWED, 'Empty value allowed by schema', includeValues);
    }

    return makeResult(rule, value, false, RESULT_CODES.EMPTY_VALUE, 'Value is empty', includeValues);
  }

  const typeError = checkTypeWithMeta(value, meta, isSensitiveRule(rule));
  if (typeError) {
    return makeResult(rule, value, false, RESULT_CODES.INVALID_TYPE, typeError, includeValues);
  }

  const lengths = lengthError(value, rule);
  if (lengths) {
    return makeResult(rule, value, false, lengths.code, lengths.reason, includeValues);
  }

  if (rule.pattern && !testPattern(rule.pattern, value)) {
    return makeResult(rule, value, false, RESULT_CODES.PATTERN_MISMATCH, `Does not match ${rule.pattern}`, includeValues);
  }

  if (rule.deprecated) {
    return makeResult(rule, value, true, RESULT_CODES.DEPRECATED, rule.deprecatedReason || 'Deprecated key is still set', includeValues, 'warning');
  }

  return makeResult(rule, value, true, RESULT_CODES.OK, 'OK', includeValues);
}

function validateKey(env, rule, options = {}) {
  return validateKeyWithCache(env, rule, options.includeValues !== false, null, createCustomTypeState(options));
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function defaultIsValid(rule, defaultErrorCache, customTypeState) {
  return rule && rule.defaultValue !== undefined && getDefaultError(rule, defaultErrorCache, null, customTypeState) === null;
}

function resolveEnvWithState(env, schema, customTypeState) {
  const resolved = Object.create(null);
  const envKeys = Object.keys(env);
  for (let index = 0; index < envKeys.length; index += 1) {
    const key = envKeys[index];
    resolved[key] = env[key];
  }

  const schemaKeys = Object.keys(schema);
  for (let index = 0; index < schemaKeys.length; index += 1) {
    const key = schemaKeys[index];
    const entry = schema[key];
    if (key === '__conditions' && Array.isArray(entry)) {
      continue;
    }
    if (entry && typeof entry === 'object' && typeof entry.key === 'string' && !hasOwn(resolved, entry.key) && defaultIsValid(entry, null, customTypeState)) {
      resolved[entry.key] = entry.defaultValue;
    }
  }

  return resolved;
}

function resolveEnv(env, schema, options = {}) {
  if (!env || typeof env !== 'object' || Array.isArray(env)) {
    throw new TypeError('resolveEnv(env, schema) requires an env object');
  }

  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new TypeError('resolveEnv(env, schema) requires a schema object');
  }

  return resolveEnvWithState(env, schema, createCustomTypeState(options));
}

function getLocalConditions(schema) {
  const symbolConditions = schema[SCHEMA_CONDITIONS];
  if (Array.isArray(symbolConditions)) {
    return symbolConditions;
  }

  if (Array.isArray(schema.__conditions)) {
    return schema.__conditions;
  }

  return [];
}

module.exports = {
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
  defaultIsValid,
  getLocalConditions,
  getTypeSpecMetaWithState,
  validateDefaultWithMeta,
  resolveEnvWithState,
  resolveCustomType,
  validateKeyWithCache
};
