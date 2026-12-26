const net = require('node:net');
const { debugCaught, isDebugEnabled } = require('../debug');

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
    if (length === 1 || /^-0+$/.test(value)) {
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

module.exports = {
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
  isUriWithProtocols,
  isIpWithVersion,
  parseJsonValue,
  INVALID_JSON,
  URI_SCHEME_PATTERN
};
