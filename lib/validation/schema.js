const { RESULT_CODES } = require('./constraints');
const {
  createCustomTypeState,
  hasOwn,
  getLocalConditions,
  getTypeSpecMetaWithState,
  validateDefaultWithMeta
} = require('./rules');

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SUPPORTED_CONDITION_TYPES = new Set([
  'require-if',
  'forbidden-if',
  'require-if-missing',
  'require-if-present',
  'mutually-exclusive',
  'require-one-of'
]);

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

module.exports = { validateSchema };
