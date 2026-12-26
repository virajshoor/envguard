const { isEmpty, isBoolean } = require('./types');
const { RESULT_CODES } = require('./constraints');
const { parseTypeSpec, hasOwn, defaultIsValid } = require('./rules');

function getRuleBaseType(rule) {
  if (!rule || typeof rule.type !== 'string') {
    return '';
  }
  return parseTypeSpec(rule.type).baseType;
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

module.exports = { validateCondition };
