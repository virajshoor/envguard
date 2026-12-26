const { isEmpty } = require('./types');
const {
  parseTypeSpec,
  createCustomTypeState,
  hasOwn,
  resolveEnvWithState,
  resolveCustomType
} = require('./rules');
const { debugCaught } = require('../debug');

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

module.exports = { coerceEnv };
