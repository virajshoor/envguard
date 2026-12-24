const { getConditions, isValidEnvKey } = require('./parser');
const {
  SUPPORTED_TYPES,
  isBoolean,
  isEmail,
  isInteger,
  isIp,
  isNumber,
  isPort,
  isUri,
  isUrl,
  isUuid
} = require('./validator');

const SENSITIVE_KEY_PATTERN = /(?:secret|token|password|passwd|pwd|private_key|api_key|access_key|jwt)|(?:^|[^a-z0-9])(?:pin|private|credentials?|signature|signing)(?:[^a-z0-9]|$)/i;
const PORT_KEY_PATTERN = /(?:^|_)PORT$|^PORT_/;
const INTERFACE_NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED_TYPE_NAMES = new Set([
  'any', 'as', 'asserts', 'async', 'await', 'bigint', 'boolean', 'break', 'case', 'catch',
  'class', 'const', 'continue', 'debugger', 'declare', 'default', 'delete', 'do', 'else',
  'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'implements',
  'import', 'in', 'infer', 'instanceof', 'interface', 'is', 'keyof', 'let', 'module',
  'namespace', 'never', 'new', 'null', 'number', 'object', 'package', 'private', 'protected',
  'public', 'readonly', 'return', 'static', 'string', 'super', 'switch', 'symbol', 'this',
  'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'unique', 'unknown', 'var', 'void',
  'while', 'with', 'yield'
]);
const BUILTIN_TYPE_SET = new Set(SUPPORTED_TYPES);
const NUMERIC_TYPES = new Set(['port', 'integer', 'float', 'number']);
const EXAMPLE_QUOTE_PATTERN = /[\s#"']/;
const MARKDOWN_PIPE_PATTERN = /\|/g;
const MARKDOWN_NEWLINE_PATTERN = /\r\n|\r|\n/g;
const WHITESPACE_COLLAPSE_PATTERN = /\s+/g;
const TS_NEEDS_ESCAPE_PATTERN = new RegExp(`[\\\\'${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}\\u2028\\u2029]`);
const DOUBLE_QUOTE_ESCAPE_PATTERN = /[\\"\n\r\t]/g;
const DOUBLE_QUOTE_ESCAPE_MAP = Object.freeze(Object.assign(Object.create(null), {
  '\\': '\\\\',
  '"': '\\"',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t'
}));
const HTML_ESCAPE_PATTERN = /[&<>"]/g;
const HTML_ESCAPE_MAP = Object.freeze(Object.assign(Object.create(null), {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;'
}));
const EXAMPLE_PLACEHOLDERS = Object.freeze(Object.assign(Object.create(null), {
  port: '3000',
  integer: '1',
  float: '1.0',
  number: '1.0',
  boolean: 'true',
  url: 'https://example.com',
  uri: 'postgresql://user:pass@localhost:5432/app',
  email: 'admin@example.com',
  hostname: 'example.com',
  host: 'example.com',
  ip: '127.0.0.1',
  uuid: '00000000-0000-4000-8000-000000000000',
  duration: '30s',
  semver: '1.0.0',
  base64: 'ZXhhbXBsZQ==',
  hex: 'deadbeef',
  json: '{}'
}));

function escapeDoubleQuotedEnvChar(ch) {
  return DOUBLE_QUOTE_ESCAPE_MAP[ch];
}

function escapeHtmlChar(ch) {
  return HTML_ESCAPE_MAP[ch];
}

function isSensitiveKey(key) {
  return SENSITIVE_KEY_PATTERN.test(key);
}

const STARTER_SCHEMA = [
  '# .env.schema',
  '# Format: KEY:type:required|optional[:description][:/pattern/][:modifier]',
  '# Types: string, number, integer, float, boolean, url, uri, email, port, json, hostname, ip, uuid, duration, semver, base64, hex, enum(...)',
  '# Modifiers: default=value, allow-empty, deprecated, deprecated=reason, min-length=N, max-length=N, sensitive',
  '# Conditional rule: @require-if:KEY=value:TARGET[:reason]',
  '# Conditional rule: @require-if-missing:SOURCE:TARGET[:reason]',
  '# Conditional rule: @forbidden-if:KEY=value:TARGET[:reason]',
  '',
  'NODE_ENV:enum(development,test,production):required:Application environment',
  'PORT:port:required:HTTP server port:default=3000',
  'DATABASE_URL:uri:required:Database connection URL',
  'ADMIN_EMAIL:email:optional:Admin contact email',
  'FEATURE_FLAGS:boolean:optional:Enable feature flags',
  'SENTRY_DSN:url:optional:Sentry DSN',
  '@require-if:NODE_ENV=production:SENTRY_DSN:SENTRY_DSN is required in production',
  ''
].join('\n');

function starterSchema() {
  return STARTER_SCHEMA;
}

function looksLikeJson(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return false;
  }

  const firstRaw = value.charCodeAt(0);
  if (firstRaw > 32 && firstRaw < 127 && firstRaw !== 123 && firstRaw !== 91) {
    return false;
  }

  const trimmed = value.trim();
  const first = trimmed.charCodeAt(0);
  const last = trimmed.charCodeAt(trimmed.length - 1);
  if (!((first === 123 && last === 125) || (first === 91 && last === 93))) {
    return false;
  }

  try {
    JSON.parse(trimmed);
    return true;
  } catch (_error) {
    return false;
  }
}

function inferType(key, value) {
  const text = typeof value === 'string' ? value : String(value === undefined || value === null ? '' : value);
  if (text.length === 0) {
    return 'string';
  }
  const keyText = typeof key === 'string' ? key : String(key || '');

  const first = text.charCodeAt(0);
  if (((first >= 48 && first <= 57) || first === 45 || first === 46) && isNumber(text)) {
    if (isSensitiveKey(keyText)) {
      return 'string';
    }
    if (isPort(text) && PORT_KEY_PATTERN.test(keyText)) {
      return 'port';
    }
    return isInteger(text) ? 'integer' : 'float';
  }

  if (isUuid(text)) {
    return 'uuid';
  }

  if (isIp(text)) {
    return 'ip';
  }

  if (isEmail(text)) {
    return 'email';
  }

  if (text.indexOf(':') !== -1) {
    if (isUrl(text)) {
      return 'url';
    }

    if (isUri(text)) {
      return 'uri';
    }
  }

  if (isBoolean(text)) {
    return 'boolean';
  }

  if (looksLikeJson(text)) {
    return 'json';
  }

  return 'string';
}

function schemaFromEnv(env, options = {}) {
  if (!env || typeof env !== 'object' || Array.isArray(env)) {
    throw new TypeError('schemaFromEnv expected an env object');
  }

  const defaultRequired = options.defaultRequired !== false;
  const requiredFlag = defaultRequired ? 'required' : 'optional';
  const lines = [
    '# .env.schema',
    '# Generated by envguard init --from',
    ''
  ];

  const keys = Object.keys(env);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    if (!isValidEnvKey(key)) {
      throw new TypeError(`Cannot generate schema for invalid env key: ${key}`);
    }

    const value = env[key];
    const text = typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value));
    const empty = text.length === 0 || text.trim() === '';
    const type = empty ? 'string' : inferType(key, text);
    const suffix = empty ? '::allow-empty' : '';
    lines.push(`${key}:${type}:${requiredFlag}:Inferred from env file${suffix}`);
  }

  lines.push('');
  return lines.join('\n');
}

function assertSchemaObject(schema, functionName) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new TypeError(`${functionName} expected a schema object`);
  }
}

function ruleKey(rule, fallback) {
  return typeof rule.key === 'string' && rule.key ? rule.key : fallback;
}

function baseType(rule) {
  if (rule && rule.typeSpec && typeof rule.typeSpec.baseType === 'string' && rule.typeSpec.baseType) {
    return rule.typeSpec.baseType;
  }
  const type = rule && typeof rule.type === 'string' ? rule.type : 'string';
  const paren = type.indexOf('(');
  return paren === -1 ? type : type.slice(0, paren);
}

function enumValues(rule) {
  if (Array.isArray(rule.enumValues)) {
    return rule.enumValues;
  }
  if (rule.typeSpec && Array.isArray(rule.typeSpec.args)) {
    return rule.typeSpec.args;
  }
  return [];
}

function customDefinition(customTypes, name) {
  if (!customTypes || !name) {
    return undefined;
  }
  if (customTypes instanceof Map) {
    return customTypes.get(name);
  }
  if (typeof customTypes === 'object' && Object.prototype.hasOwnProperty.call(customTypes, name)) {
    return customTypes[name];
  }
  return undefined;
}

function customTsType(rule, customTypes, knownBaseType) {
  if (!customTypes) {
    return undefined;
  }
  const base = knownBaseType === undefined ? baseType(rule) : knownBaseType;
  if (BUILTIN_TYPE_SET.has(base)) {
    return undefined;
  }
  let definition = customDefinition(customTypes, rule.type);
  if (!definition && base !== rule.type) {
    definition = customDefinition(customTypes, base);
  }
  if (definition && typeof definition.tsType === 'string' && definition.tsType.trim() !== '') {
    return definition.tsType.trim();
  }
  return undefined;
}

function escapeTsString(value) {
  const text = typeof value === 'string' ? value : String(value);
  if (!TS_NEEDS_ESCAPE_PATTERN.test(text)) {
    return `'${text}'`;
  }

  let output = '';
  let sliceStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 32 && code < 127 && code !== 39 && code !== 92) {
      continue;
    }

    let replacement;
    if (code === 92) {
      replacement = '\\\\';
    } else if (code === 39) {
      replacement = "\\'";
    } else if (code === 10) {
      replacement = '\\n';
    } else if (code === 13) {
      replacement = '\\r';
    } else if (code === 9) {
      replacement = '\\t';
    } else if (code < 32 || code === 127) {
      replacement = `\\x${code < 16 ? '0' : ''}${code.toString(16)}`;
    } else if (code === 0x2028) {
      replacement = '\\u2028';
    } else if (code === 0x2029) {
      replacement = '\\u2029';
    } else {
      continue;
    }

    if (index > sliceStart) {
      output += text.slice(sliceStart, index);
    }
    output += replacement;
    sliceStart = index + 1;
  }

  if (sliceStart === 0) {
    return `'${text}'`;
  }
  return sliceStart < text.length ? `'${output}${text.slice(sliceStart)}'` : `'${output}'`;
}

function tsPropertyName(key) {
  return INTERFACE_NAME_PATTERN.test(key) ? key : escapeTsString(key);
}

function enumTsUnionInfo(rule, knownBaseType) {
  const type = knownBaseType === undefined ? baseType(rule) : knownBaseType;
  if (type !== 'enum') {
    return undefined;
  }
  const values = enumValues(rule);
  const length = values.length;
  if (length === 0) {
    return undefined;
  }

  const parts = new Array(length);
  let hasEmpty = false;
  for (let index = 0; index < length; index += 1) {
    const raw = values[index];
    const text = typeof raw === 'string' ? raw : String(raw);
    if (text === '') {
      hasEmpty = true;
    }
    parts[index] = escapeTsString(text);
  }
  return { union: parts.join(' | '), hasEmpty };
}

function coercedTsType(rule, customTypes, knownBaseType, knownEnumInfo) {
  const type = knownBaseType === undefined ? baseType(rule) : knownBaseType;
  const customType = customTypes ? customTsType(rule, customTypes, type) : undefined;
  if (customType) {
    return rule.allowEmpty && customType !== 'string' ? `${customType} | ''` : customType;
  }

  if (NUMERIC_TYPES.has(type)) {
    return rule.allowEmpty ? "number | ''" : 'number';
  }
  if (type === 'boolean') {
    return rule.allowEmpty ? "boolean | ''" : 'boolean';
  }
  if (type === 'json') {
    return 'unknown';
  }

  const enumInfo = knownEnumInfo === undefined ? enumTsUnionInfo(rule, type) : knownEnumInfo;
  if (enumInfo) {
    return rule.allowEmpty && !enumInfo.hasEmpty ? `${enumInfo.union} | ''` : enumInfo.union;
  }

  return 'string';
}

function normalizeInlineText(value) {
  if (value === undefined || value === null || value === '') {
    return '';
  }
  return (typeof value === 'string' ? value : String(value)).replace(WHITESPACE_COLLAPSE_PATTERN, ' ').trim();
}

function escapeJsDocText(value) {
  const text = normalizeInlineText(value);
  return text.indexOf('*/') === -1 ? text : text.replaceAll('*/', '*\\/');
}

function pushJsDoc(lines, indent, description, deprecated, deprecatedReason) {
  if (!description && !deprecated) {
    return;
  }

  lines.push(`${indent}/**`);
  if (description) {
    lines.push(`${indent} * ${description}`);
  }
  if (deprecated) {
    lines.push(`${indent} * @deprecated${deprecatedReason ? ` ${deprecatedReason}` : ''}`);
  }
  lines.push(`${indent} */`);
}

function generateTypes(schema, options = {}) {
  assertSchemaObject(schema, 'generateTypes');
  const interfaceName = options.interfaceName === undefined ? 'EnvConfig' : options.interfaceName;
  if (typeof interfaceName !== 'string' || !INTERFACE_NAME_PATTERN.test(interfaceName) || RESERVED_TYPE_NAMES.has(interfaceName)) {
    throw new TypeError('generateTypes expected interfaceName to be a valid TypeScript identifier');
  }

  const customTypes = options.customTypes;
  const includeProcessEnv = options.includeProcessEnv !== false;
  const keys = Object.keys(schema);
  const processEnvLines = includeProcessEnv
    ? ['// Generated by envguard types', '', 'declare global {', '  namespace NodeJS {', '    interface ProcessEnv {']
    : null;
  const interfaceLines = includeProcessEnv
    ? [`export interface ${interfaceName} {`]
    : ['// Generated by envguard types', '', `export interface ${interfaceName} {`];

  for (let index = 0; index < keys.length; index += 1) {
    const rule = schema[keys[index]];
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
      continue;
    }
    const key = ruleKey(rule, '');
    if (!key) {
      continue;
    }

    const propName = tsPropertyName(key);
    const deprecated = Boolean(rule.deprecated);
    const description = escapeJsDocText(rule.description);
    const deprecatedReason = deprecated ? escapeJsDocText(rule.deprecatedReason) : '';
    const type = baseType(rule);
    const sensitive = Boolean(rule.sensitive) || isSensitiveKey(key);
    const enumInfo = sensitive ? null : enumTsUnionInfo(rule, type);

    if (includeProcessEnv) {
      pushJsDoc(processEnvLines, '      ', description, deprecated, deprecatedReason);
      const envType = enumInfo ? enumInfo.union : 'string';
      processEnvLines.push(`      ${propName}${rule.required ? '' : '?'}: ${envType};`);
    }

    pushJsDoc(interfaceLines, '  ', description, deprecated, deprecatedReason);
    const required = Boolean(rule.required) || rule.defaultValue !== undefined;
    interfaceLines.push(`  ${propName}${required ? '' : '?'}: ${coercedTsType(rule, customTypes, type, enumInfo)};`);
  }

  interfaceLines.push('}');
  if (includeProcessEnv) {
    processEnvLines.push('    }', '  }', '}');
    return `${processEnvLines.join('\n')}\n\n${interfaceLines.join('\n')}\n`;
  }
  return `${interfaceLines.join('\n')}\n`;
}

function escapeDoubleQuotedEnv(value) {
  const text = typeof value === 'string' ? value : String(value);
  return text.replace(DOUBLE_QUOTE_ESCAPE_PATTERN, escapeDoubleQuotedEnvChar);
}

function formatExampleValue(value, quoteEmpty = false) {
  const text = typeof value === 'string' ? value : String(value);
  if (text === '') {
    return quoteEmpty ? '""' : '';
  }
  return EXAMPLE_QUOTE_PATTERN.test(text) ? `"${escapeDoubleQuotedEnv(text)}"` : text;
}

function examplePlaceholderValue(rule, type) {
  if (type === 'enum' || type === 'enum-i') {
    const values = enumValues(rule);
    if (values.length > 0) {
      return values[0];
    }
  }

  const value = EXAMPLE_PLACEHOLDERS[type];
  return value === undefined ? null : value;
}

function customExample(rule, customTypes, knownBaseType) {
  if (!customTypes) {
    return undefined;
  }
  let definition = customDefinition(customTypes, rule.type);
  if (!definition) {
    const base = knownBaseType === undefined ? baseType(rule) : knownBaseType;
    if (base !== rule.type) {
      definition = customDefinition(customTypes, base);
    }
  }
  if (definition && typeof definition.example === 'string') {
    return definition.example;
  }
  return undefined;
}

function displayRuleType(rule, sensitive) {
  const rawType = typeof rule.type === 'string' && rule.type ? rule.type : 'string';
  if (!sensitive) {
    return rawType;
  }
  const base = baseType(rule);
  return base === 'enum' || base === 'enum-i' ? base : rawType;
}

function exampleComment(rule, sensitive) {
  const description = normalizeInlineText(rule.description) || 'No description';
  const requirement = rule.required ? 'required' : 'optional';
  const type = displayRuleType(rule, sensitive);
  const sensitiveSuffix = sensitive ? ', sensitive' : '';
  return `# ${description} (${type}, ${requirement}${sensitiveSuffix})`;
}

function generateExample(schema, options = {}) {
  assertSchemaObject(schema, 'generateExample');
  const customTypes = options.customTypes;
  const keys = Object.keys(schema);
  const blocks = [];

  for (let index = 0; index < keys.length; index += 1) {
    const rule = schema[keys[index]];
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
      continue;
    }
    const key = ruleKey(rule, '');
    if (!key) {
      continue;
    }

    const sensitive = Boolean(rule.sensitive) || isSensitiveKey(key);
    const comment = exampleComment(rule, sensitive);
    if (sensitive) {
      const prefix = !rule.required && rule.defaultValue === undefined ? '# ' : '';
      blocks.push(`${comment}\n${prefix}${key}=`);
    } else {
      const hasDefault = rule.defaultValue !== undefined;
      let value;
      let quoteEmpty = false;
      if (hasDefault) {
        value = rule.defaultValue;
      } else {
        const type = baseType(rule);
        const customValue = customTypes ? customExample(rule, customTypes, type) : undefined;
        if (customValue !== undefined) {
          value = customValue;
        } else {
          const placeholder = examplePlaceholderValue(rule, type);
          if (placeholder === null) {
            value = '';
            quoteEmpty = true;
          } else {
            value = placeholder;
          }
        }
      }
      const formatted = formatExampleValue(value, quoteEmpty);
      const prefix = !rule.required && !hasDefault ? '# ' : '';
      blocks.push(`${comment}\n${prefix}${key}=${formatted}`);
    }
  }

  return blocks.length === 0 ? '' : `${blocks.join('\n\n')}\n`;
}

function markdownText(value) {
  if (value === undefined || value === null || value === '') {
    return '';
  }
  let text = typeof value === 'string' ? value : String(value);
  if (text.indexOf('<') !== -1 || text.indexOf('>') !== -1) {
    text = text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  if (text.indexOf('|') !== -1) {
    text = text.replace(MARKDOWN_PIPE_PATTERN, '\\|');
  }
  if (text.indexOf('\n') !== -1 || text.indexOf('\r') !== -1) {
    text = text.replace(MARKDOWN_NEWLINE_PATTERN, '<br>');
  }
  return text.trim();
}

function escapeHtmlText(value) {
  const text = typeof value === 'string' ? value : String(value);
  return text.replace(HTML_ESCAPE_PATTERN, escapeHtmlChar);
}

function inlineCode(value) {
  const text = markdownText(value);
  if (!text.includes('`')) {
    return `\`${text}\``;
  }
  return `<code>${escapeHtmlText(text)}</code>`;
}

function docsDefault(rule, sensitive) {
  if (rule.defaultValue === undefined) {
    return '—';
  }
  if (sensitive) {
    return '_(redacted)_';
  }
  return inlineCode(rule.defaultValue);
}

function redactConditionReason(reason, sensitive, expectedValue) {
  const text = normalizeInlineText(reason);
  if (sensitive && typeof expectedValue === 'string' && expectedValue.length > 0 && expectedValue.length <= text.length) {
    return text.replaceAll(expectedValue, '(redacted)');
  }
  return text;
}

function conditionExpectedDisplay(condition, schema) {
  const sourceRule = schema && typeof schema === 'object' ? schema[condition.sourceKey] : undefined;
  const sensitive = Boolean(sourceRule && sourceRule.sensitive) || isSensitiveKey(condition.sourceKey || '');
  return {
    sensitive,
    display: sensitive ? '_(redacted)_' : inlineCode(condition.expectedValue)
  };
}

function conditionMarkdown(condition, schema) {
  const expected = conditionExpectedDisplay(condition, schema);
  const reason = redactConditionReason(condition.reason, expected.sensitive, condition.expectedValue);
  const suffix = reason ? ` — ${markdownText(reason)}` : '';
  const source = inlineCode(condition.sourceKey || '');
  const target = inlineCode(condition.targetKey || '');

  if (condition.type === 'require-if') {
    return `- ${target} is required when ${source} is ${expected.display}.${suffix}`;
  }
  if (condition.type === 'forbidden-if') {
    return `- ${target} is forbidden when ${source} is ${expected.display}.${suffix}`;
  }
  if (condition.type === 'require-if-missing') {
    return `- ${target} is required when ${source} is missing.${suffix}`;
  }
  if (condition.type === 'require-if-present') {
    return `- ${target} is required when ${source} is present.${suffix}`;
  }
  if (condition.type === 'mutually-exclusive') {
    return `- ${source} and ${target} cannot both be set.${suffix}`;
  }
  if (condition.type === 'require-one-of' && Array.isArray(condition.keys)) {
    return `- At least one of ${condition.keys.map((key) => inlineCode(key)).join(', ')} is required.${suffix}`;
  }
  return `- ${inlineCode(condition.type || 'conditional-rule')}${suffix}`;
}

function generateDocs(schema, options = {}) {
  assertSchemaObject(schema, 'generateDocs');
  const title = markdownText(normalizeInlineText(options.title === undefined ? 'Environment Variables' : options.title)) || 'Environment Variables';
  const lines = [
    `# ${title}`,
    '',
    '| Variable | Type | Required | Default | Description |',
    '| --- | --- | --- | --- | --- |'
  ];

  const keys = Object.keys(schema);
  for (let index = 0; index < keys.length; index += 1) {
    const rule = schema[keys[index]];
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
      continue;
    }
    const key = ruleKey(rule, '');
    if (!key) {
      continue;
    }

    const sensitive = Boolean(rule.sensitive) || isSensitiveKey(key);
    const type = displayRuleType(rule, sensitive);
    let descriptionCell = markdownText(rule.description);
    if (rule.deprecated) {
      const deprecatedReason = markdownText(rule.deprecatedReason);
      const note = `**Deprecated**${deprecatedReason ? `: ${deprecatedReason}` : '.'}`;
      descriptionCell = descriptionCell ? `${descriptionCell}<br>${note}` : note;
    }

    lines.push(`| ${markdownText(key)} | ${markdownText(type)} | ${rule.required ? 'yes' : 'no'} | ${docsDefault(rule, sensitive)} | ${descriptionCell} |`);
  }

  const conditions = getConditions(schema);
  if (conditions.length > 0) {
    lines.push('', '## Conditional Rules', '');
    for (const condition of conditions) {
      lines.push(conditionMarkdown(condition, schema));
    }
  }

  return `${lines.join('\n')}\n`;
}

module.exports = {
  starterSchema,
  looksLikeJson,
  inferType,
  schemaFromEnv,
  generateTypes,
  generateExample,
  generateDocs
};
