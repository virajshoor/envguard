const net = require('node:net');
const { debugCaught, isDebugEnabled } = require('./debug');

const SCHEMA_CONDITIONS = Symbol.for('envguard.conditions');
const TYPE_CACHE_LIMIT = 512;
const typeSpecCache = new Map();
const typeSpecMetaCache = new Map();

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const WHITESPACE_OR_CONTROL_PATTERN = new RegExp(`[\\s${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`);
const URI_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*$/i;
const HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const DURATION_PATTERN = /^(?:\d+(?:\.\d+)?|\.\d+)(?:ms|s|m|h|d)$/i;
const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const BASE64_STD = /^[A-Za-z0-9+/]+$/;
const BASE64_STD_PAD = /^[A-Za-z0-9+/]+={1,2}$/;
const BASE64_URL = /^[A-Za-z0-9_-]+$/;
const BASE64_URL_PAD = /^[A-Za-z0-9_-]+={1,2}$/;
const HEX_PATTERN = /^[0-9a-f]+$/i;
const TYPE_SPEC_PATTERN = /^([A-Za-z][A-Za-z0-9_-]*)(?:\((.*)\))?$/;

const HEX_LUT = new Uint8Array(128);
const ALNUM_LUT = new Uint8Array(128);
const EMAIL_LOCAL_LUT = new Uint8Array(128);
for (let code = 48; code <= 57; code += 1) {
  HEX_LUT[code] = 1;
  ALNUM_LUT[code] = 1;
  EMAIL_LOCAL_LUT[code] = 1;
}
for (let code = 65; code <= 90; code += 1) {
  ALNUM_LUT[code] = 1;
  ALNUM_LUT[code + 32] = 1;
  EMAIL_LOCAL_LUT[code] = 1;
  EMAIL_LOCAL_LUT[code + 32] = 1;
}
for (let code = 65; code <= 70; code += 1) {
  HEX_LUT[code] = 1;
  HEX_LUT[code + 32] = 1;
}
const EMAIL_LOCAL_SYMBOLS = "!#$%&'*+/=?^_`{|}~.-";
for (let index = 0; index < EMAIL_LOCAL_SYMBOLS.length; index += 1) {
  EMAIL_LOCAL_LUT[EMAIL_LOCAL_SYMBOLS.charCodeAt(index)] = 1;
}
const SUPPORTED_CONDITION_TYPES = new Set([
  'require-if',
  'forbidden-if',
  'require-if-missing',
  'require-if-present',
  'mutually-exclusive',
  'require-one-of'
]);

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


const RESULT_CODES = Object.freeze({
  OK: 'OK',
  MISSING_REQUIRED: 'MISSING_REQUIRED',
  OPTIONAL_NOT_SET: 'OPTIONAL_NOT_SET',
  EMPTY_VALUE: 'EMPTY_VALUE',
  EMPTY_ALLOWED: 'EMPTY_ALLOWED',
  INVALID_TYPE: 'INVALID_TYPE',
  INVALID_SCHEMA: 'INVALID_SCHEMA',
  INVALID_DEFAULT: 'INVALID_DEFAULT',
  INVALID_PATTERN: 'INVALID_PATTERN',
  PATTERN_MISMATCH: 'PATTERN_MISMATCH',
  LENGTH_TOO_SHORT: 'LENGTH_TOO_SHORT',
  LENGTH_TOO_LONG: 'LENGTH_TOO_LONG',
  DEFAULT_DECLARED: 'DEFAULT_DECLARED',
  DEPRECATED: 'DEPRECATED',
  CONDITION_REQUIRED: 'CONDITION_REQUIRED',
  CONDITION_FORBIDDEN: 'CONDITION_FORBIDDEN',
  UNKNOWN_KEY: 'UNKNOWN_KEY',
  EMPTY_SCHEMA: 'EMPTY_SCHEMA'
});

function isPlainValueString(value) {
  return typeof value === 'string' || value instanceof String;
}

function isEmpty(value) {
  if (value === undefined || value === null) {
    return true;
  }
  if (typeof value === 'string') {
    if (value.length === 0) {
      return true;
    }
    const first = value.charCodeAt(0);
    if (first > 32 && first < 127) {
      return false;
    }
    return value.trim() === '';
  }
  return String(value).trim() === '';
}

function isNumber(value) {
  if (!isPlainValueString(value)) {
    return false;
  }
  const length = value.length;
  if (length === 0) {
    return false;
  }
  let index = 0;
  if (value.charCodeAt(0) === 45) {
    if (length === 1) {
      return false;
    }
    index = 1;
  }
  let seenDigit = false;
  let seenDot = false;
  for (; index < length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 48 && code <= 57) {
      seenDigit = true;
    } else if (code === 46 && !seenDot) {
      seenDot = true;
      if (index + 1 === length) {
        return false;
      }
    } else {
      return false;
    }
  }
  return seenDigit && (length <= 308 || Number.isFinite(Number(value)));
}

function isInteger(value) {
  if (!isPlainValueString(value)) {
    return false;
  }
  const length = value.length;
  if (length === 0) {
    return false;
  }
  let index = 0;
  if (value.charCodeAt(0) === 45) {
    if (length === 1 || (length === 2 && value.charCodeAt(1) === 48)) {
      return false;
    }
    index = 1;
  }
  for (; index < length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 48 || code > 57) {
      return false;
    }
  }
  return length <= 15 || Number.isSafeInteger(Number(value));
}

function isBoolean(value) {
  if (!isPlainValueString(value)) {
    return false;
  }
  const length = value.length;
  if (length === 4) {
    return (value.charCodeAt(0) | 32) === 116 &&
      (value.charCodeAt(1) | 32) === 114 &&
      (value.charCodeAt(2) | 32) === 117 &&
      (value.charCodeAt(3) | 32) === 101;
  }
  if (length === 5) {
    return (value.charCodeAt(0) | 32) === 102 &&
      (value.charCodeAt(1) | 32) === 97 &&
      (value.charCodeAt(2) | 32) === 108 &&
      (value.charCodeAt(3) | 32) === 115 &&
      (value.charCodeAt(4) | 32) === 101;
  }
  return false;
}

function isIpCandidate(value) {
  const length = value.length;
  if (length < 2) {
    return false;
  }
  const first = value.charCodeAt(0);
  if (first === 58) {
    return true;
  }
  if (!((first >= 48 && first <= 57) || (first >= 65 && first <= 70) || (first >= 97 && first <= 102))) {
    return false;
  }
  if (value.indexOf(':') !== -1) {
    return true;
  }
  if (length < 7 || length > 15) {
    return false;
  }
  for (let index = 1; index < length; index += 1) {
    const code = value.charCodeAt(index);
    if (code !== 46 && (code < 48 || code > 57)) {
      return false;
    }
  }
  return true;
}

const INVALID_JSON = Symbol('invalid-json');
const JSON_NUMBER_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function isJsonWhitespace(code) {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function hasOnlyJsonWhitespace(value, startIndex) {
  for (let index = startIndex; index < value.length; index += 1) {
    if (!isJsonWhitespace(value.charCodeAt(index))) {
      return false;
    }
  }
  return true;
}

function hasHttpScheme(value) {
  if (value.length < 5) {
    return false;
  }
  if (
    (value.charCodeAt(0) | 32) !== 104 || // h
    (value.charCodeAt(1) | 32) !== 116 || // t
    (value.charCodeAt(2) | 32) !== 116 || // t
    (value.charCodeAt(3) | 32) !== 112    // p
  ) {
    return false;
  }
  const fifth = value.charCodeAt(4);
  return fifth === 58 || (value.length >= 6 && (fifth | 32) === 115 && value.charCodeAt(5) === 58);
}

function isUrl(value) {
  if (!isPlainValueString(value)) {
    return false;
  }

  if (!hasHttpScheme(value)) {
    if (isDebugEnabled() && value.indexOf(':') === -1 && !WHITESPACE_OR_CONTROL_PATTERN.test(value)) {
      debugCaught(null, 'url');
    }
    return false;
  }

  if (WHITESPACE_OR_CONTROL_PATTERN.test(value)) {
    return false;
  }

  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname !== '';
  } catch (error) {
    debugCaught(error, 'url');
    return false;
  }
}

function normalizeProtocols(allowedProtocols) {
  if (allowedProtocols === undefined || allowedProtocols === null) {
    return null;
  }

  const list = Array.isArray(allowedProtocols) ? allowedProtocols : [allowedProtocols];
  const normalized = list.map((protocol) => String(protocol).trim().replace(/:$/, '').toLowerCase()).filter(Boolean);
  return normalized.length === 0 ? null : new Set(normalized);
}

function isUriWithProtocols(value, protocolSet) {
  if (!isPlainValueString(value)) {
    return false;
  }

  const colonIndex = value.indexOf(':');
  if (colonIndex === -1) {
    if (isDebugEnabled() && !WHITESPACE_OR_CONTROL_PATTERN.test(value)) {
      debugCaught(null, 'uri');
    }
    return false;
  }

  if (colonIndex === 0 || colonIndex === value.length - 1) {
    return false;
  }

  const scheme = value.slice(0, colonIndex);
  if (!URI_SCHEME_PATTERN.test(scheme)) {
    return false;
  }

  if (protocolSet && !protocolSet.has(scheme.toLowerCase())) {
    return false;
  }

  if (WHITESPACE_OR_CONTROL_PATTERN.test(value)) {
    return false;
  }

  try {
    const parsed = new URL(value);
    return value.length > parsed.protocol.length;
  } catch (error) {
    debugCaught(error, 'uri');
    return false;
  }
}

function isUri(value, allowedProtocols) {
  return isUriWithProtocols(value, normalizeProtocols(allowedProtocols));
}

function isEmail(value) {
  if (!isPlainValueString(value)) {
    return false;
  }
  const length = value.length;
  if (length > 254) {
    return false;
  }

  const atIndex = value.indexOf('@');
  if (atIndex <= 0 || atIndex > 64 || atIndex === length - 1 || value.indexOf('@', atIndex + 1) !== -1) {
    return false;
  }

  if (value.charCodeAt(0) === 46 || value.charCodeAt(atIndex - 1) === 46) {
    return false;
  }

  // Validate domain in-place (labels of [A-Za-z0-9-] starting/ending with [A-Za-z0-9], at least one dot).
  let labelStart = atIndex + 1;
  let dots = 0;
  for (let index = atIndex + 1; index < length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 46) {
      if (index === labelStart || value.charCodeAt(index - 1) === 45) {
        return false;
      }
      dots += 1;
      labelStart = index + 1;
    } else if (code === 45) {
      if (index === labelStart) {
        return false;
      }
    } else if (!ALNUM_LUT[code]) {
      return false;
    }
  }
  if (dots === 0 || labelStart === length || value.charCodeAt(length - 1) === 45) {
    return false;
  }

  let prevDot = false;
  for (let index = 0; index < atIndex; index += 1) {
    const code = value.charCodeAt(index);
    if (!EMAIL_LOCAL_LUT[code]) {
      return false;
    }
    if (code === 46) {
      if (prevDot) {
        return false;
      }
      prevDot = true;
    } else {
      prevDot = false;
    }
  }
  return true;
}

function isPort(value) {
  if (!isPlainValueString(value)) {
    return false;
  }
  const length = value.length;
  if (length === 0 || length > 5) {
    return false;
  }
  let port = value.charCodeAt(0) - 48;
  if (port < 1 || port > 9) {
    return false;
  }
  for (let index = 1; index < length; index += 1) {
    const digit = value.charCodeAt(index) - 48;
    if (digit < 0 || digit > 9) {
      return false;
    }
    port = port * 10 + digit;
  }
  return port <= 65535;
}

function parseJsonValue(value) {
  if (!isPlainValueString(value)) {
    return INVALID_JSON;
  }

  const length = value.length;
  let index = 0;
  while (index < length && isJsonWhitespace(value.charCodeAt(index))) {
    index += 1;
  }

  if (index === length) {
    debugCaught(null, 'json');
    return INVALID_JSON;
  }

  const firstCode = value.charCodeAt(index);
  if (firstCode === 116) { // t
    if (value.startsWith('true', index) && hasOnlyJsonWhitespace(value, index + 4)) {
      return true;
    }
    debugCaught(null, 'json');
    return INVALID_JSON;
  }
  if (firstCode === 102) { // f
    if (value.startsWith('false', index) && hasOnlyJsonWhitespace(value, index + 5)) {
      return false;
    }
    debugCaught(null, 'json');
    return INVALID_JSON;
  }
  if (firstCode === 110) { // n
    if (value.startsWith('null', index) && hasOnlyJsonWhitespace(value, index + 4)) {
      return null;
    }
    debugCaught(null, 'json');
    return INVALID_JSON;
  }
  if (firstCode === 45 || (firstCode >= 48 && firstCode <= 57)) {
    let end = length;
    while (end > index && isJsonWhitespace(value.charCodeAt(end - 1))) {
      end -= 1;
    }
    const token = index === 0 && end === length ? value : value.slice(index, end);
    if (JSON_NUMBER_PATTERN.test(token)) {
      return Number(token);
    }
    debugCaught(null, 'json');
    return INVALID_JSON;
  }
  if (firstCode !== 123 && firstCode !== 91 && firstCode !== 34) {
    debugCaught(null, 'json');
    return INVALID_JSON;
  }

  try {
    return JSON.parse(value);
  } catch (error) {
    debugCaught(error, 'json');
    return INVALID_JSON;
  }
}

function isJson(value) {
  return parseJsonValue(value) !== INVALID_JSON;
}

function isHostname(value) {
  if (!isPlainValueString(value)) {
    return false;
  }

  let hostname = typeof value === 'string' ? value : String(value);
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    hostname = hostname.slice(1, -1);
  }

  // net.isIP and HOSTNAME_PATTERN both strictly reject whitespace and control chars.
  if (isIpCandidate(hostname) && net.isIP(hostname) !== 0) {
    return true;
  }

  if (hostname.endsWith('.')) {
    hostname = hostname.slice(0, -1);
  }

  return hostname.length > 0 && hostname.length <= 253 && HOSTNAME_PATTERN.test(hostname);
}

function isIpWithVersion(value, expectedVersion) {
  if (!isPlainValueString(value)) {
    return false;
  }

  const text = typeof value === 'string' ? value : String(value);
  const normalizedInput = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1) : text;
  if (!isIpCandidate(normalizedInput)) {
    return false;
  }

  // net.isIP strictly rejects all whitespace and control characters (including in zone IDs).
  const detected = net.isIP(normalizedInput);
  if (expectedVersion === undefined) {
    return detected !== 0;
  }

  return detected === expectedVersion;
}

function isIp(value, version) {
  if (version === undefined || version === null || version === '') {
    return isIpWithVersion(value, undefined);
  }
  return isIpWithVersion(value, Number(String(version).toLowerCase().replace(/^v/, '')));
}

function isUuid(value) {
  if (
    !isPlainValueString(value) ||
    value.length !== 36 ||
    value.charCodeAt(8) !== 45 ||
    value.charCodeAt(13) !== 45 ||
    value.charCodeAt(18) !== 45 ||
    value.charCodeAt(23) !== 45
  ) {
    return false;
  }
  for (let index = 0; index < 36; index += 1) {
    if (index === 8 || index === 13 || index === 18 || index === 23) {
      continue;
    }
    if (!HEX_LUT[value.charCodeAt(index)]) {
      return false;
    }
  }
  return true;
}

function isDuration(value) {
  if (!isPlainValueString(value) || value.length === 0) {
    return false;
  }
  const first = value.charCodeAt(0);
  return ((first >= 48 && first <= 57) || first === 46) && DURATION_PATTERN.test(value);
}

function isSemver(value) {
  if (!isPlainValueString(value) || value.length < 5) {
    return false;
  }
  const first = value.charCodeAt(0);
  return first >= 48 && first <= 57 && SEMVER_PATTERN.test(value);
}

function isBase64(value) {
  if (!isPlainValueString(value) || value.length === 0 || value.length % 4 === 1) {
    return false;
  }

  const padded = value.charCodeAt(value.length - 1) === 61;
  if (padded && value.length % 4 !== 0) {
    return false;
  }

  // Standard and URL-safe alphabets only overlap on [A-Za-z0-9], so '+' or '/'
  // uniquely selects the standard regex and rejects mixed alphabets in one pass.
  const isStd = value.indexOf('+') !== -1 || value.indexOf('/') !== -1;
  if (padded) {
    return isStd ? BASE64_STD_PAD.test(value) : BASE64_URL_PAD.test(value);
  }

  return isStd ? BASE64_STD.test(value) : BASE64_URL.test(value);
}

function isHex(value) {
  return isPlainValueString(value) && value.length > 0 && HEX_PATTERN.test(value);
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

function testPattern(pattern, value) {
  if (!(pattern instanceof RegExp)) {
    return false;
  }

  try {
    pattern.lastIndex = 0;
    const matched = pattern.test(String(value));
    pattern.lastIndex = 0;
    return matched;
  } catch (_error) {
    pattern.lastIndex = 0;
    return false;
  }
}

function lengthError(value, rule) {
  if (rule.minLength === undefined && rule.maxLength === undefined) {
    return null;
  }

  const length = String(value).length;
  const minimum = rule.minLength === undefined ? undefined : Number(rule.minLength);
  const maximum = rule.maxLength === undefined ? undefined : Number(rule.maxLength);

  if (minimum !== undefined && Number.isFinite(minimum) && length < minimum) {
    return { code: RESULT_CODES.LENGTH_TOO_SHORT, reason: `Expected at least ${minimum} characters` };
  }

  if (maximum !== undefined && Number.isFinite(maximum) && length > maximum) {
    return { code: RESULT_CODES.LENGTH_TOO_LONG, reason: `Expected at most ${maximum} characters` };
  }

  return null;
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

function getRuleBaseType(rule) {
  if (!rule || typeof rule.type !== 'string') {
    return '';
  }
  return parseTypeSpec(rule.type).baseType;
}

function defaultIsValid(rule, defaultErrorCache, customTypeState) {
  return rule && rule.defaultValue !== undefined && getDefaultError(rule, defaultErrorCache, null, customTypeState) === null;
}

function valuesMatch(actual, expected, sourceRule) {
  if (actual === expected) {
    return true;
  }

  if (getRuleBaseType(sourceRule) === 'boolean' && isBoolean(actual) && isBoolean(expected)) {
    return actual.toLowerCase() === expected.toLowerCase();
  }

  return false;
}

function conditionResult(condition, key, code, required, includeValues = true) {
  if (Array.isArray(condition.keys)) {
    const keys = condition.keys.slice();
    if (includeValues) {
      return { key, type: 'conditional', required, value: undefined, pass: false, code, ruleKind: 'conditional', keys, reason: condition.reason };
    }
    return { key, type: 'conditional', required, pass: false, code, ruleKind: 'conditional', keys, reason: condition.reason };
  }
  if (includeValues) {
    return { key, type: 'conditional', required, value: undefined, pass: false, code, ruleKind: 'conditional', reason: condition.reason };
  }
  return { key, type: 'conditional', required, pass: false, code, ruleKind: 'conditional', reason: condition.reason };
}

function targetIsSet(env, key, schema, defaultErrorCache, customTypeState) {
  if (hasOwn(env, key)) {
    return !isEmpty(env[key]);
  }
  const rule = schema && hasOwn(schema, key) ? schema[key] : undefined;
  return Boolean(defaultIsValid(rule, defaultErrorCache, customTypeState) && !isEmpty(rule.defaultValue));
}

function validateCondition(env, condition, schema, defaultErrorCache, includeValues, customTypeState) {
  if (!condition || typeof condition !== 'object') {
    return null;
  }

  if (condition.type === 'require-if' || condition.type === 'forbidden-if') {
    const sourceKey = condition.sourceKey;
    const sourceRule = schema && hasOwn(schema, sourceKey) ? schema[sourceKey] : undefined;
    let sourcePresent = false;
    let sourceValue;
    if (hasOwn(env, sourceKey)) {
      sourcePresent = true;
      sourceValue = env[sourceKey];
    } else if (defaultIsValid(sourceRule, defaultErrorCache, customTypeState)) {
      sourcePresent = true;
      sourceValue = sourceRule.defaultValue;
    }

    if (!sourcePresent || !valuesMatch(String(sourceValue), String(condition.expectedValue), sourceRule)) {
      return null;
    }

    if (condition.type === 'require-if') {
      if (targetIsSet(env, condition.targetKey, schema, defaultErrorCache, customTypeState)) {
        return null;
      }
      return conditionResult(condition, condition.targetKey, RESULT_CODES.CONDITION_REQUIRED, true, includeValues);
    }

    if (!targetIsSet(env, condition.targetKey, schema, defaultErrorCache, customTypeState)) {
      return null;
    }
    return conditionResult(condition, condition.targetKey, RESULT_CODES.CONDITION_FORBIDDEN, false, includeValues);
  }

  if (condition.type === 'require-if-missing' || condition.type === 'require-if-present') {
    const sourceSet = targetIsSet(env, condition.sourceKey, schema, defaultErrorCache, customTypeState);
    const shouldRequire = condition.type === 'require-if-missing' ? !sourceSet : sourceSet;

    if (!shouldRequire || targetIsSet(env, condition.targetKey, schema, defaultErrorCache, customTypeState)) {
      return null;
    }

    return conditionResult(condition, condition.targetKey, RESULT_CODES.CONDITION_REQUIRED, true, includeValues);
  }

  if (condition.type === 'mutually-exclusive') {
    if (!targetIsSet(env, condition.sourceKey, schema, defaultErrorCache, customTypeState) || !targetIsSet(env, condition.targetKey, schema, defaultErrorCache, customTypeState)) {
      return null;
    }

    return conditionResult(condition, condition.targetKey, RESULT_CODES.CONDITION_FORBIDDEN, false, includeValues);
  }

  if (condition.type === 'require-one-of') {
    const keys = Array.isArray(condition.keys) ? condition.keys : String(condition.keys || '').split(',').filter(Boolean);
    if (keys.some((key) => targetIsSet(env, key, schema, defaultErrorCache, customTypeState))) {
      return null;
    }

    return conditionResult(condition, keys.join(','), RESULT_CODES.CONDITION_REQUIRED, true, includeValues);
  }

  return null;
}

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

  const envKeys = Object.keys(env);
  for (let index = 0; index < envKeys.length; index += 1) {
    const key = envKeys[index];
    const schemaValue = hasOwn(schema, key) ? schema[key] : undefined;
    const documented = schemaValue && typeof schemaValue === 'object' && !Array.isArray(schemaValue) && schemaValue.key === key;
    if ((ignored !== null && ignored.has(key)) || documented) {
      continue;
    }

    if (includeValues) {
      results.push({
        key,
        type: 'unknown',
        required: false,
        value: undefined,
        pass: false,
        code: RESULT_CODES.UNKNOWN_KEY,
        ruleKind: 'strict',
        reason: 'Unknown key not in schema'
      });
    } else {
      results.push({
        key,
        type: 'unknown',
        required: false,
        pass: false,
        code: RESULT_CODES.UNKNOWN_KEY,
        ruleKind: 'strict',
        reason: 'Unknown key not in schema'
      });
    }
  }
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

function validateSchema(schema, options = {}) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new TypeError('validateSchema(schema) requires a schema object');
  }

  const customTypeState = createCustomTypeState(options);
  const issues = [];
  const pushIssue = (key, reason, lineNumber) => {
    issues.push({
      key: key || '',
      type: 'schema',
      required: false,
      value: undefined,
      pass: false,
      code: RESULT_CODES.INVALID_SCHEMA,
      ruleKind: 'schema',
      lineNumber,
      reason
    });
  };
  const validKey = (key) => typeof key === 'string' && ENV_KEY_PATTERN.test(key);
  const validateCondRef = (role, key, lineNumber) => {
    if (typeof key !== 'string' || !key) {
      pushIssue('', `Conditional rule is missing a ${role} key`, lineNumber);
    } else if (!validKey(key)) {
      pushIssue(key, `Invalid conditional key: ${key}`, lineNumber);
    } else if (!hasOwn(schema, key) || (key === '__conditions' && Array.isArray(schema[key]))) {
      pushIssue(key, `Conditional rule references undeclared key: ${key}`, lineNumber);
    }
  };

  const schemaKeys = Object.keys(schema);
  for (let index = 0; index < schemaKeys.length; index += 1) {
    const entryKey = schemaKeys[index];
    if (entryKey === '__conditions' && Array.isArray(schema[entryKey])) {
      continue;
    }

    const rule = schema[entryKey];
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
      pushIssue(entryKey, `Invalid schema rule for key: ${entryKey}`, undefined);
      continue;
    }

    if (!validKey(rule.key)) {
      pushIssue(String(rule.key || entryKey), `Invalid schema key: ${rule.key}`, rule.lineNumber);
    } else if (rule.key !== entryKey) {
      pushIssue(entryKey, `Schema entry "${entryKey}" does not match rule key "${rule.key}"`, rule.lineNumber);
    }

    const meta = getTypeSpecMetaWithState(rule.type, customTypeState);
    if (meta.shapeError) {
      pushIssue(rule.key || entryKey, meta.shapeError, rule.lineNumber);
    }

    if (typeof rule.required !== 'boolean') {
      pushIssue(rule.key || entryKey, 'Invalid required flag', rule.lineNumber);
    }

    const defaultError = meta.shapeError ? null : validateDefaultWithMeta(rule, meta);
    if (defaultError) {
      pushIssue(rule.key || entryKey, `Invalid schema default: ${defaultError}`, rule.lineNumber);
    }

    if (rule.pattern && !(rule.pattern instanceof RegExp)) {
      pushIssue(rule.key || entryKey, 'Invalid schema pattern', rule.lineNumber);
    }

    const minLen = rule.minLength === undefined ? undefined : Number(rule.minLength);
    const maxLen = rule.maxLength === undefined ? undefined : Number(rule.maxLength);
    if (minLen !== undefined && (!Number.isInteger(minLen) || minLen < 0)) {
      pushIssue(rule.key || entryKey, 'Invalid min-length modifier', rule.lineNumber);
    }

    if (maxLen !== undefined && (!Number.isInteger(maxLen) || maxLen < 0)) {
      pushIssue(rule.key || entryKey, 'Invalid max-length modifier', rule.lineNumber);
    }

    if (minLen !== undefined && maxLen !== undefined && minLen > maxLen) {
      pushIssue(rule.key || entryKey, 'min-length cannot exceed max-length', rule.lineNumber);
    }
  }

  const conditionSignatures = new Set();
  const conditions = getLocalConditions(schema);
  for (let index = 0; index < conditions.length; index += 1) {
    const condition = conditions[index];
    if (!condition || typeof condition !== 'object') {
      pushIssue('', 'Invalid conditional rule', undefined);
      continue;
    }

    const isSupportedType = SUPPORTED_CONDITION_TYPES.has(condition.type);
    if (!isSupportedType) {
      pushIssue(condition.targetKey || condition.sourceKey || '', `Unknown conditional rule type: ${condition.type}`, condition.lineNumber);
    }

    if (condition.type === 'require-one-of') {
      if (!Array.isArray(condition.keys) || condition.keys.length < 2) {
        pushIssue('', 'require-one-of requires at least two keys', condition.lineNumber);
      } else {
        if (new Set(condition.keys).size !== condition.keys.length) {
          pushIssue(condition.keys.join(','), 'require-one-of keys must be distinct', condition.lineNumber);
        }
        for (let keyIndex = 0; keyIndex < condition.keys.length; keyIndex += 1) {
          const key = condition.keys[keyIndex];
          if (!validKey(key)) {
            pushIssue(String(key || ''), `Invalid conditional key: ${key}`, condition.lineNumber);
          } else if (!hasOwn(schema, key) || (key === '__conditions' && Array.isArray(schema[key]))) {
            pushIssue(key, `Conditional rule references undeclared key: ${key}`, condition.lineNumber);
          }
        }
      }
    } else if (isSupportedType) {
      validateCondRef('source', condition.sourceKey, condition.lineNumber);
      validateCondRef('target', condition.targetKey, condition.lineNumber);
    }

    if ((condition.type === 'require-if' || condition.type === 'forbidden-if') && condition.expectedValue === undefined) {
      pushIssue(condition.targetKey, 'Conditional rule is missing an expected value', condition.lineNumber);
    }

    if (condition.type === 'require-if-missing' && condition.sourceKey && condition.sourceKey === condition.targetKey) {
      pushIssue(condition.targetKey, 'Conditional source and target keys must differ', condition.lineNumber);
    }

    if (condition.type === 'mutually-exclusive' && condition.sourceKey && condition.sourceKey === condition.targetKey) {
      pushIssue(condition.targetKey, 'Mutually exclusive keys must differ', condition.lineNumber);
    }

    const signature = JSON.stringify([
      condition.type,
      condition.sourceKey,
      condition.expectedValue,
      condition.targetKey,
      condition.keys,
      condition.reason
    ]);
    if (conditionSignatures.has(signature)) {
      pushIssue(condition.targetKey || '', 'Duplicate conditional rule', condition.lineNumber);
    }
    conditionSignatures.add(signature);
  }

  return issues;
}

function coerceBoolean(value) {
  const text = String(value).toLowerCase();
  if (text === 'true' || text === '1' || text === 'yes' || text === 'on') {
    return true;
  }
  if (text === 'false' || text === '0' || text === 'no' || text === 'off') {
    return false;
  }
  return undefined;
}

function coerceRuleValue(value, rule, typeSpec, customTypeState) {
  if (rule.allowEmpty && isEmpty(value)) {
    return '';
  }

  const baseType = typeSpec.baseType;
  if (baseType === 'port' || baseType === 'integer' || baseType === 'float' || baseType === 'number') {
    const number = Number(value);
    return Number.isFinite(number) ? number : String(value);
  }

  if (baseType === 'boolean') {
    const boolean = coerceBoolean(value);
    return boolean === undefined ? String(value) : boolean;
  }

  if (baseType === 'json') {
    try {
      return JSON.parse(String(value));
    } catch (_error) {
      debugCaught(null, 'json-coerce');
      return String(value);
    }
  }

  const customType = resolveCustomType(baseType, customTypeState);
  if (customType && typeof customType.coerce === 'function') {
    try {
      return customType.coerce(value, typeSpec.args);
    } catch (_error) {
      debugCaught(null, 'custom-type-coerce');
      return String(value);
    }
  }

  return String(value);
}

function schemaRuleForKey(schema, key) {
  if (!hasOwn(schema, key)) {
    return undefined;
  }
  const rule = schema[key];
  return rule && typeof rule === 'object' && !Array.isArray(rule) && rule.key === key ? rule : undefined;
}

function coerceEnv(env, schema, options = {}) {
  if (!env || typeof env !== 'object' || Array.isArray(env)) {
    throw new TypeError('coerceEnv(env, schema) requires an env object');
  }

  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new TypeError('coerceEnv(env, schema) requires a schema object');
  }

  const customTypeState = createCustomTypeState(options);
  const resolved = resolveEnvWithState(env, schema, customTypeState);
  const coerced = Object.create(null);
  const schemaKeys = Object.keys(schema);
  for (let index = 0; index < schemaKeys.length; index += 1) {
    const key = schemaKeys[index];
    const rule = schema[key];
    if (key === '__conditions' && Array.isArray(rule)) {
      continue;
    }
    if (!rule || typeof rule !== 'object' || typeof rule.key !== 'string' || !hasOwn(resolved, rule.key)) {
      continue;
    }

    coerced[rule.key] = coerceRuleValue(resolved[rule.key], rule, parseTypeSpec(rule.type), customTypeState);
  }

  if (options.includeUnknown === true) {
    const envKeys = Object.keys(env);
    for (let index = 0; index < envKeys.length; index += 1) {
      const key = envKeys[index];
      if (!schemaRuleForKey(schema, key)) {
        coerced[key] = String(env[key]);
      }
    }
  }

  return coerced;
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
