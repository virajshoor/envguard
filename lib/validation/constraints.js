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

module.exports = { RESULT_CODES, testPattern, lengthError };
