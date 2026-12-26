const fs = require('fs');
const path = require('path');
const { debugCaught } = require('./debug');
const { parseTypeSpec, validateTypeSpecShape, createCustomTypeState, validateDefault } = require('./validator');

const SCHEMA_CONDITIONS = Symbol.for('envguard.conditions');
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DEFAULT_MAX_PATTERN_LENGTH = 2048;
const ESCAPED_DOLLAR_SENTINEL = '\u0000envguard-dollar\u0000';
const SPLIT_LINES_PATTERN = /\r\n|\r|\n/;
const CRLF_OR_CR_PATTERN = /\r\n|\r/g;
const EXPAND_VAR_PATTERN = /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g;
const WHITESPACE_CHAR_PATTERN = /\s/;
const FIRST_NON_WS_PATTERN = /\S/;
const SINGLE_QUOTE_ESCAPE_PATTERN = /\\'/g;
const SCHEMA_SPECIAL_CHAR_PATTERN = /[\\"'/]/;
const SCHEMA_COLON_ESCAPE_PATTERN = /\\:/g;
const DIGITS_ONLY_PATTERN = /^\d+$/;
const NEEDS_QUOTE_PATTERN = /[:#\s"'\\]/;
const SCHEMA_QUOTE_ESCAPE_TEST_PATTERN = /[\\"\n\r\t]/;
const SCHEMA_QUOTE_ESCAPE_PATTERN = /[\\"\n\r\t]/g;
const SCHEMA_QUOTE_ESCAPES = Object.freeze({
  '\\': '\\\\',
  '"': '\\"',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t'
});
const HEX_VALUE = new Int8Array(128).fill(-1);
for (let code = 48; code <= 57; code += 1) {
  HEX_VALUE[code] = code - 48;
}
for (let code = 65; code <= 70; code += 1) {
  HEX_VALUE[code] = code - 55;
  HEX_VALUE[code + 32] = code - 55;
}
const DOUBLE_QUOTE_ESCAPES = Object.freeze({
  n: '\n',
  r: '\r',
  t: '\t',
  b: '\b',
  f: '\f',
  0: '\0',
  "'": "'",
  '"': '"',
  '\\': '\\'
});

class EnvParseError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'EnvParseError';
    this.code = details.code || 'ENV_PARSE_ERROR';
    if (details.line !== undefined) {
      this.line = details.line;
    }
    if (details.key !== undefined) {
      this.key = details.key;
    }
  }
}

class SchemaParseError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'SchemaParseError';
    this.code = details.code || 'SCHEMA_PARSE_ERROR';
    if (details.line !== undefined) {
      this.line = details.line;
    }
    if (details.key !== undefined) {
      this.key = details.key;
    }
  }
}

function envError(message, line, key) {
  return new EnvParseError(message, { line, key });
}

function schemaError(message, line, key) {
  return new SchemaParseError(message, { line, key });
}

function schemaErrorWithCode(message, line, code) {
  return new SchemaParseError(message, { line, code });
}

function splitLines(content) {
  return content.indexOf('\r') === -1 ? content.split('\n') : content.split(SPLIT_LINES_PATTERN);
}

function isAsciiWhitespace(code) {
  return code === 32 || code === 9 || code === 11 || code === 12;
}

function skipAsciiWhitespace(text, startIndex, endIndex) {
  let index = startIndex;
  while (index < endIndex && isAsciiWhitespace(text.charCodeAt(index))) {
    index += 1;
  }
  return index;
}

function trimEndAscii(text, startIndex, endIndex) {
  let end = endIndex;
  while (end > startIndex && isAsciiWhitespace(text.charCodeAt(end - 1))) {
    end -= 1;
  }
  if (end > startIndex && text.charCodeAt(end - 1) >= 0x80) {
    return text.slice(startIndex, end).trimEnd();
  }
  return startIndex === 0 && end === text.length ? text : text.slice(startIndex, end);
}

function trimSlice(text, startIndex, endIndex) {
  let start = startIndex;
  while (start < endIndex && isAsciiWhitespace(text.charCodeAt(start))) {
    start += 1;
  }
  if (start === endIndex) {
    return '';
  }
  if (text.charCodeAt(start) >= 0x80) {
    return text.slice(start, endIndex).trim();
  }
  return trimEndAscii(text, start, endIndex);
}

function findFirstSignificant(text, startIndex, endIndex) {
  const index = skipAsciiWhitespace(text, startIndex, endIndex);
  if (index === endIndex) {
    return -1;
  }
  if (text.charCodeAt(index) >= 0x80) {
    const rest = text.slice(index, endIndex).search(FIRST_NON_WS_PATTERN);
    return rest === -1 ? -1 : index + rest;
  }
  return index;
}

function isEscaped(text, index) {
  let slashes = 0;
  for (let cursor = index - 1; cursor >= 0 && text.charCodeAt(cursor) === 92; cursor -= 1) {
    slashes += 1;
  }
  return (slashes & 1) === 1;
}

function decodeHex4(text, startIndex) {
  const h0 = HEX_VALUE[text.charCodeAt(startIndex)];
  const h1 = HEX_VALUE[text.charCodeAt(startIndex + 1)];
  const h2 = HEX_VALUE[text.charCodeAt(startIndex + 2)];
  const h3 = HEX_VALUE[text.charCodeAt(startIndex + 3)];
  if (h0 >= 0 && h1 >= 0 && h2 >= 0 && h3 >= 0) {
    return (h0 << 12) | (h1 << 8) | (h2 << 4) | h3;
  }
  return -1;
}

function decodeDoubleQuoted(value, protectEscapedDollar = false) {
  let slash = value.indexOf('\\');
  if (slash === -1) {
    return value;
  }

  const length = value.length;
  let decoded = '';
  let sliceStart = 0;

  while (slash !== -1 && slash < length - 1) {
    if (slash > sliceStart) {
      decoded += value.slice(sliceStart, slash);
    }

    const escaped = value[slash + 1];
    if (escaped === '$') {
      decoded += protectEscapedDollar ? ESCAPED_DOLLAR_SENTINEL : '$';
      sliceStart = slash + 2;
    } else if (escaped === 'u' && slash + 6 <= length) {
      const codePoint = decodeHex4(value, slash + 2);
      if (codePoint >= 0) {
        decoded += String.fromCharCode(codePoint);
        sliceStart = slash + 6;
      } else {
        decoded += value.slice(slash, slash + 2);
        sliceStart = slash + 2;
      }
    } else if (Object.prototype.hasOwnProperty.call(DOUBLE_QUOTE_ESCAPES, escaped)) {
      decoded += DOUBLE_QUOTE_ESCAPES[escaped];
      sliceStart = slash + 2;
    } else {
      decoded += value.slice(slash, slash + 2);
      sliceStart = slash + 2;
    }

    slash = value.indexOf('\\', sliceStart);
  }

  return sliceStart < length ? decoded + value.slice(sliceStart) : decoded;
}

function isValidEnvKey(key) {
  return typeof key === 'string' && ENV_KEY_PATTERN.test(key);
}

function expandVariables(value, envMap) {
  return value.replace(EXPAND_VAR_PATTERN, (match, bracedKey, bareKey) => {
    const key = bracedKey || bareKey;
    if (envMap.has(key)) {
      return envMap.get(key);
    }
    if (Object.prototype.hasOwnProperty.call(process.env, key)) {
      return process.env[key];
    }
    return match;
  });
}

function findClosingQuote(text, quote, startIndex) {
  let index = text.indexOf(quote, startIndex);
  while (index !== -1) {
    if (!isEscaped(text, index)) {
      return index;
    }
    index = text.indexOf(quote, index + 1);
  }
  return -1;
}

function decodeSingleQuoted(inner) {
  return inner.indexOf("\\'") === -1 ? inner : inner.replace(SINGLE_QUOTE_ESCAPE_PATTERN, "'");
}

function parseEnvInternal(content, options = {}, envTarget = null, externalExpansionEnv = null, externalSeenKeys = null) {
  if (typeof content !== 'string') {
    throw new TypeError('parseEnvContent(content) requires a string');
  }

  const source = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content;
  const normalized = source.indexOf('\r') === -1 ? source : source.replace(CRLF_OR_CR_PATTERN, '\n');
  const length = normalized.length;
  const collectEntries = envTarget === null;
  const entries = collectEntries ? [] : null;
  const allowDuplicates = options.allowDuplicates === true;
  const expand = Boolean(options.expandVariables);
  const expansionEnv = expand ? (externalExpansionEnv || new Map()) : null;
  const expansionKeys = expansionEnv !== null && !allowDuplicates && expansionEnv.size > 0 ? new Set() : null;
  const seenKeys = externalSeenKeys || (allowDuplicates || !collectEntries || expansionEnv !== null ? null : new Set());
  let pos = 0;
  let lineNumber = 1;
  // Track the next '#' monotonically so unquoted lines never rescan to EOF (O(N^2)).
  let nextHash = normalized.indexOf('#');

  while (pos < length) {
    const newlineIndex = normalized.indexOf('\n', pos);
    const lineEnd = newlineIndex === -1 ? length : newlineIndex;
    const start = findFirstSignificant(normalized, pos, lineEnd);

    if (start === -1 || normalized.charCodeAt(start) === 35) {
      pos = lineEnd + 1;
      lineNumber += 1;
      continue;
    }

    let keyStart = start;
    if (normalized.charCodeAt(start) === 101 && normalized.startsWith('export', start)) {
      const afterExport = start + 6;
      if (afterExport === lineEnd) {
        throw envError(`Invalid export on line ${lineNumber}: expected KEY=value`, lineNumber);
      }
      const nextCode = normalized.charCodeAt(afterExport);
      if (nextCode === 32 || nextCode === 9) {
        const nextStart = findFirstSignificant(normalized, afterExport, lineEnd);
        if (nextStart === -1) {
          throw envError(`Invalid export on line ${lineNumber}: expected KEY=value`, lineNumber);
        }
        keyStart = nextStart;
      }
    }

    const equalsIndex = normalized.indexOf('=', keyStart);

    if (equalsIndex === -1 || equalsIndex >= lineEnd) {
      throw envError(`Invalid .env line ${lineNumber}: expected KEY=value`, lineNumber);
    }

    const key = trimEndAscii(normalized, keyStart, equalsIndex);

    if (!isValidEnvKey(key)) {
      throw envError(`Invalid .env key on line ${lineNumber}`, lineNumber);
    }

    let value;
    let quoteStyle = null;
    let endLineNumber = lineNumber;
    let nextPos = lineEnd + 1;
    const firstSignificant = findFirstSignificant(normalized, equalsIndex + 1, lineEnd);
    if (firstSignificant !== -1) {
      const firstCode = normalized.charCodeAt(firstSignificant);
      if (firstCode === 34 || firstCode === 39) {
        const quote = firstCode === 34 ? '"' : "'";
        const closingIndex = findClosingQuote(normalized, quote, firstSignificant + 1);
        if (closingIndex === -1) {
          throw envError(`Unclosed quoted value on line ${lineNumber}`, lineNumber);
        }

        let closeLineEnd;
        if (closingIndex < lineEnd) {
          closeLineEnd = lineEnd;
        } else {
          let nlPos = normalized.indexOf('\n', lineEnd);
          while (nlPos !== -1 && nlPos < closingIndex) {
            endLineNumber += 1;
            nlPos = normalized.indexOf('\n', nlPos + 1);
          }
          closeLineEnd = nlPos === -1 ? length : nlPos;
        }

        if (closingIndex + 1 < closeLineEnd) {
          const trailingStart = findFirstSignificant(normalized, closingIndex + 1, closeLineEnd);
          if (trailingStart !== -1 && normalized.charCodeAt(trailingStart) !== 35) {
            throw envError(`Trailing characters after quoted value on line ${endLineNumber}`, endLineNumber);
          }
        }

        const inner = normalized.slice(firstSignificant + 1, closingIndex);
        value = firstCode === 34 ? decodeDoubleQuoted(inner, expand) : decodeSingleQuoted(inner);
        quoteStyle = quote;
        nextPos = closeLineEnd + 1;
      } else {
        if (nextHash !== -1 && nextHash < firstSignificant) {
          nextHash = normalized.indexOf('#', firstSignificant);
        }
        let valueEnd = lineEnd;
        while (nextHash !== -1 && nextHash < lineEnd) {
          if (nextHash === firstSignificant) {
            valueEnd = firstSignificant;
            break;
          }
          const prevCode = normalized.charCodeAt(nextHash - 1);
          if (isAsciiWhitespace(prevCode) || (prevCode >= 0x80 && WHITESPACE_CHAR_PATTERN.test(normalized[nextHash - 1]))) {
            valueEnd = nextHash;
            break;
          }
          nextHash = normalized.indexOf('#', nextHash + 1);
        }
        value = trimEndAscii(normalized, firstSignificant, valueEnd);
      }
    } else {
      value = '';
    }

    if (expansionEnv !== null) {
      if (expansionKeys !== null) {
        if (expansionKeys.has(key)) {
          throw envError(`Duplicate .env key on line ${lineNumber}: ${key}`, lineNumber, key);
        }
        expansionKeys.add(key);
        if (!expansionEnv.has(key)) {
          expansionEnv.set(key, value);
        }
      } else {
        if (!allowDuplicates && expansionEnv.has(key)) {
          throw envError(`Duplicate .env key on line ${lineNumber}: ${key}`, lineNumber, key);
        }
        expansionEnv.set(key, value);
      }
    } else if (seenKeys) {
      if (seenKeys.has(key)) {
        throw envError(`Duplicate .env key on line ${lineNumber}: ${key}`, lineNumber, key);
      }
      seenKeys.add(key);
    } else if (!allowDuplicates && Object.prototype.hasOwnProperty.call(envTarget, key)) {
      throw envError(`Duplicate .env key on line ${lineNumber}: ${key}`, lineNumber, key);
    }
    if (collectEntries) {
      entries.push({ key, value, lineNumber, endLineNumber, quote: quoteStyle });
    } else {
      envTarget[key] = value;
    }
    pos = nextPos;
    lineNumber = endLineNumber + 1;
  }

    if (collectEntries && expansionEnv) {
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (entry.quote !== "'") {
          let nextValue = entry.value;
          if (nextValue.includes('$')) {
            nextValue = expandVariables(nextValue, expansionEnv);
          }
          if (nextValue.includes(ESCAPED_DOLLAR_SENTINEL)) {
            nextValue = nextValue.replaceAll(ESCAPED_DOLLAR_SENTINEL, '$');
          }
          entry.value = nextValue;
          expansionEnv.set(entry.key, nextValue);
        } else {
          expansionEnv.set(entry.key, entry.value);
        }
      }
    }

  return entries;
}

function parseEnvLines(content, options = {}) {
  return parseEnvInternal(content, options, null);
}

function parseEnvContent(content, options = {}) {
  const env = Object.create(null);
  if (options.expandVariables) {
    const entries = parseEnvInternal(content, options, null);
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      env[entry.key] = entry.value;
    }
    return env;
  }

  parseEnvInternal(content, options, env);
  return env;
}

function splitSchemaLine(line, lineNumber) {
  if (!SCHEMA_SPECIAL_CHAR_PATTERN.test(line)) {
    const parts = [];
    let start = 0;
    let colon = line.indexOf(':');
    while (colon !== -1) {
      parts.push(trimSlice(line, start, colon));
      start = colon + 1;
      colon = line.indexOf(':', start);
    }
    parts.push(trimSlice(line, start, line.length));
    return parts;
  }

  const length = line.length;
  const parts = [];
  let segmentStart = 0;
  let inRegex = false;
  let regexClass = false;
  let quote = 0;
  let escaped = false;
  // 0 = whitespace only since segmentStart, 1 = last non-whitespace char was '=', 2 = other content
  let segmentState = 0;

  for (let index = 0; index < length; index += 1) {
    const code = line.charCodeAt(index);

    if (escaped) {
      escaped = false;
      if (quote === 0 && !inRegex) {
        segmentState = code === 61 ? 1 : 2;
      }
      continue;
    }

    if (code === 92) {
      escaped = true;
      if (quote === 0 && !inRegex) {
        segmentState = 2;
      }
      continue;
    }

    if (quote !== 0) {
      if (code === quote) {
        quote = 0;
      }
      continue;
    }

    if (inRegex) {
      if (code === 91) {
        regexClass = true;
      } else if (code === 93) {
        regexClass = false;
      } else if (code === 47 && !regexClass) {
        inRegex = false;
      }
      continue;
    }

    if (code === 58) {
      parts.push(trimSlice(line, segmentStart, index));
      segmentStart = index + 1;
      segmentState = 0;
    } else if (code === 39 || code === 34) {
      if (segmentState !== 2) {
        quote = code;
      }
      segmentState = 2;
    } else if (code === 47) {
      if (segmentState === 0) {
        inRegex = true;
        regexClass = false;
      }
      segmentState = 2;
    } else if (code === 61) {
      segmentState = 1;
    } else if (!isAsciiWhitespace(code) && (code < 0x80 || !WHITESPACE_CHAR_PATTERN.test(line[index]))) {
      segmentState = 2;
    }
  }

  if (quote !== 0) {
    throw schemaError(`Unclosed quote on schema line ${lineNumber}`, lineNumber);
  }

  if (inRegex) {
    throw schemaError(`Unclosed regex on schema line ${lineNumber}`, lineNumber);
  }

  parts.push(trimSlice(line, segmentStart, length));
  return parts;
}

function unescapeSchemaText(value) {
  return value.indexOf('\\:') === -1 ? value : value.replace(SCHEMA_COLON_ESCAPE_PATTERN, ':');
}

function unquoteSchemaText(value) {
  const text = unescapeSchemaText(value.trim());
  if (text.length >= 2) {
    const first = text[0];
    const last = text[text.length - 1];
    if (first === '"' && last === '"') {
      return decodeDoubleQuoted(text.slice(1, -1));
    }
    if (first === "'" && last === "'") {
      return text.slice(1, -1).replace(SINGLE_QUOTE_ESCAPE_PATTERN, "'");
    }
  }
  return text;
}

function findRegexClose(pattern) {
  let inClass = false;
  let escaped = false;
  for (let index = 1; index < pattern.length; index += 1) {
    if (escaped) {
      escaped = false;
      continue;
    }
    const char = pattern[index];
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '[') {
      inClass = true;
    } else if (char === ']') {
      inClass = false;
    } else if (char === '/' && !inClass) {
      return index;
    }
  }
  return -1;
}

function parseRegex(pattern, lineNumber, options = {}) {
  if (!pattern) {
    return null;
  }

  if (!pattern.startsWith('/')) {
    throw schemaError(`Invalid regex on schema line ${lineNumber}: expected /pattern/`, lineNumber);
  }

  const closeIndex = findRegexClose(pattern);
  if (closeIndex === -1) {
    throw schemaError(`Invalid regex on schema line ${lineNumber}: missing closing /`, lineNumber);
  }

  const source = pattern.slice(1, closeIndex);
  const flags = pattern.slice(closeIndex + 1);
  const maxPatternLength = options.maxPatternLength || DEFAULT_MAX_PATTERN_LENGTH;

  if (!source) {
    throw schemaError(`Invalid regex on schema line ${lineNumber}: empty regex pattern`, lineNumber);
  }

  if (source.length > maxPatternLength) {
    throw schemaError(`Invalid regex on schema line ${lineNumber}: pattern exceeds ${maxPatternLength} characters`, lineNumber);
  }

  try {
    return new RegExp(source, flags);
  } catch (error) {
    debugCaught(error, 'regex');
    throw schemaError(`Invalid regex on schema line ${lineNumber}: ${error.message}`, lineNumber);
  }
}

function assertEnvKey(key, lineNumber, label) {
  if (!isValidEnvKey(key)) {
    throw schemaError(`Invalid ${label} key on schema line ${lineNumber}: ${key}`, lineNumber, key);
  }
}

function parseIntegerModifier(value, name, lineNumber) {
  if (!DIGITS_ONLY_PATTERN.test(value)) {
    throw schemaError(`Invalid schema modifier on line ${lineNumber}: ${name}=${value}`, lineNumber);
  }
  return Number(value);
}

function parseModifiers(parts, startIndex, lineNumber) {
  const parsed = {
    defaultValue: undefined,
    allowEmpty: false,
    deprecated: false,
    deprecatedReason: '',
    minLength: undefined,
    maxLength: undefined,
    sensitive: false
  };
  let seenDefault = false;
  let seenAllowEmpty = false;
  let seenDeprecated = false;
  let seenMinLength = false;
  let seenMaxLength = false;
  let seenSensitive = false;

  for (let index = startIndex; index < parts.length; index += 1) {
    const modifier = parts[index];
    if (modifier === '') {
      throw schemaError(`Invalid schema modifier on line ${lineNumber}: ${modifier}`, lineNumber);
    }

    if (modifier === 'allow-empty') {
      if (seenAllowEmpty) {
        throw schemaError(`Duplicate allow-empty modifier on schema line ${lineNumber}`, lineNumber);
      }
      seenAllowEmpty = true;
      parsed.allowEmpty = true;
      continue;
    }

    if (modifier === 'sensitive') {
      if (seenSensitive) {
        throw schemaError(`Duplicate sensitive modifier on schema line ${lineNumber}`, lineNumber);
      }
      seenSensitive = true;
      parsed.sensitive = true;
      continue;
    }

    const hasDeprecatedValue = modifier.startsWith('deprecated=');
    if (modifier === 'deprecated' || hasDeprecatedValue) {
      if (seenDeprecated) {
        throw schemaError(`Duplicate deprecated modifier on schema line ${lineNumber}`, lineNumber);
      }
      seenDeprecated = true;
      parsed.deprecated = true;
      if (hasDeprecatedValue) {
        parsed.deprecatedReason = unquoteSchemaText(modifier.slice('deprecated='.length).trim());
      }
      continue;
    }

    if (modifier.startsWith('default=')) {
      if (seenDefault) {
        throw schemaError(`Duplicate default modifier on schema line ${lineNumber}`, lineNumber);
      }
      seenDefault = true;
      parsed.defaultValue = unquoteSchemaText(modifier.slice('default='.length).trim());
      continue;
    }

    if (modifier.startsWith('min-length=')) {
      if (seenMinLength) {
        throw schemaError(`Duplicate min-length modifier on schema line ${lineNumber}`, lineNumber);
      }
      seenMinLength = true;
      parsed.minLength = parseIntegerModifier(modifier.slice('min-length='.length).trim(), 'min-length', lineNumber);
      continue;
    }

    if (modifier.startsWith('max-length=')) {
      if (seenMaxLength) {
        throw schemaError(`Duplicate max-length modifier on schema line ${lineNumber}`, lineNumber);
      }
      seenMaxLength = true;
      parsed.maxLength = parseIntegerModifier(modifier.slice('max-length='.length).trim(), 'max-length', lineNumber);
      continue;
    }

    throw schemaError(`Invalid schema modifier on line ${lineNumber}: ${modifier}`, lineNumber);
  }

  if (parsed.minLength !== undefined && parsed.maxLength !== undefined && parsed.minLength > parsed.maxLength) {
    throw schemaError(`Invalid schema modifier on line ${lineNumber}: min-length cannot exceed max-length`, lineNumber);
  }

  return parsed;
}

function parseConditionExpression(expression, lineNumber, ruleName) {
  const equalsIndex = String(expression || '').indexOf('=');

  if (equalsIndex <= 0 || equalsIndex === expression.length - 1) {
    throw schemaError(`Invalid conditional rule on schema line ${lineNumber}: expected ${ruleName}:KEY=value:TARGET[:reason]`, lineNumber);
  }

  return {
    sourceKey: expression.slice(0, equalsIndex).trim(),
    expectedValue: unquoteSchemaText(expression.slice(equalsIndex + 1).trim())
  };
}

function directiveError(lineNumber, syntax) {
  return schemaError(`Invalid conditional rule on schema line ${lineNumber}: expected ${syntax}`, lineNumber);
}

function isModifierToken(token) {
  return token === 'allow-empty' ||
    token === 'sensitive' ||
    token === 'deprecated' ||
    token.startsWith('deprecated=') ||
    token.startsWith('default=') ||
    token.startsWith('min-length=') ||
    token.startsWith('max-length=');
}

function parseRuleFields(parts, lineNumber) {
  let cursor = 3;
  let description = '';
  let pattern = '';

  if (cursor < parts.length && parts[cursor] !== '' && !parts[cursor].startsWith('/') && !isModifierToken(parts[cursor])) {
    description = unquoteSchemaText(parts[cursor]);
    cursor += 1;
  }

  if (cursor < parts.length && parts[cursor] === '') {
    if (cursor === parts.length - 1) {
      throw schemaError(`Invalid schema line ${lineNumber}: trailing empty field`, lineNumber);
    }
    cursor += 1;
  }

  if (cursor < parts.length && parts[cursor].startsWith('/')) {
    pattern = parts[cursor];
    cursor += 1;
  }

  return {
    description,
    pattern,
    modifiersStart: cursor
  };
}

function conditionSignature(condition) {
  return JSON.stringify([
    condition.type,
    condition.sourceKey,
    condition.expectedValue,
    condition.targetKey,
    condition.keys,
    condition.reason
  ]);
}

function pushCondition(schema, condition, lineNumber, signature) {
  Object.defineProperty(condition, 'signature', {
    value: signature !== undefined ? signature : conditionSignature(condition),
    enumerable: false
  });
  condition.lineNumber = lineNumber;
  schema[SCHEMA_CONDITIONS].push(condition);
  return condition.signature;
}

function parseEqualityDirective(parts, lineNumber, directive) {
  const syntax = `${directive}:KEY=value:TARGET[:reason]`;
  if (parts.length < 3 || parts.length > 4) {
    throw directiveError(lineNumber, syntax);
  }

  const { sourceKey, expectedValue } = parseConditionExpression(parts[1], lineNumber, directive);
  const targetKey = (parts[2] || '').trim();
  if (!targetKey) {
    throw directiveError(lineNumber, syntax);
  }

  assertEnvKey(sourceKey, lineNumber, 'conditional source');
  assertEnvKey(targetKey, lineNumber, 'conditional target');
  const type = directive.slice(1);
  const customReason = parts[3] ? unquoteSchemaText(parts[3]) : '';
  const condition = {
    type,
    sourceKey,
    expectedValue,
    targetKey,
    reason: customReason || (
      type === 'require-if'
        ? `${targetKey} is required when ${sourceKey}=${expectedValue}`
        : `${targetKey} is forbidden when ${sourceKey}=${expectedValue}`
    )
  };
  Object.defineProperty(condition, 'hasCustomReason', {
    value: Boolean(customReason),
    enumerable: false
  });
  return condition;
}

function parsePresenceDirective(parts, lineNumber, directive) {
  const syntax = `${directive}:SOURCE:TARGET[:reason]`;
  if (parts.length < 3 || parts.length > 4) {
    throw directiveError(lineNumber, syntax);
  }

  const sourceKey = (parts[1] || '').trim();
  const targetKey = (parts[2] || '').trim();
  if (!sourceKey || !targetKey) {
    throw directiveError(lineNumber, syntax);
  }

  if (directive === '@require-if-missing' && sourceKey === targetKey) {
    throw schemaError(`Invalid conditional rule on schema line ${lineNumber}: source and target keys must differ`, lineNumber);
  }

  assertEnvKey(sourceKey, lineNumber, 'conditional source');
  assertEnvKey(targetKey, lineNumber, 'conditional target');
  const type = directive.slice(1);
  return {
    type,
    sourceKey,
    targetKey,
    reason: parts[3] ? unquoteSchemaText(parts[3]) : (
      type === 'require-if-missing'
        ? `${targetKey} is required when ${sourceKey} is missing`
        : `${targetKey} is required when ${sourceKey} is present`
    )
  };
}

function parseMutuallyExclusive(parts, lineNumber) {
  if (parts.length < 3 || parts.length > 4) {
    throw directiveError(lineNumber, '@mutually-exclusive:KEY_A:KEY_B[:reason]');
  }

  const sourceKey = (parts[1] || '').trim();
  const targetKey = (parts[2] || '').trim();
  assertEnvKey(sourceKey, lineNumber, 'conditional source');
  assertEnvKey(targetKey, lineNumber, 'conditional target');
  if (sourceKey === targetKey) {
    throw schemaError(`Invalid conditional rule on schema line ${lineNumber}: mutually exclusive keys must differ`, lineNumber);
  }

  return {
    type: 'mutually-exclusive',
    sourceKey,
    targetKey,
    reason: parts[3] ? unquoteSchemaText(parts[3]) : `${sourceKey} and ${targetKey} cannot both be set`
  };
}

function parseRequireOneOf(parts, lineNumber) {
  if (parts.length < 2 || parts.length > 3) {
    throw directiveError(lineNumber, '@require-one-of:KEY_A,KEY_B,...[:reason]');
  }

  const keys = (parts[1] || '').split(',').map((key) => key.trim()).filter(Boolean);
  if (keys.length < 2) {
    throw directiveError(lineNumber, '@require-one-of:KEY_A,KEY_B,...[:reason]');
  }
  keys.forEach((key) => assertEnvKey(key, lineNumber, 'conditional'));
  if (new Set(keys).size !== keys.length) {
    throw schemaError(`Invalid conditional rule on schema line ${lineNumber}: require-one-of keys must be distinct`, lineNumber);
  }

  return {
    type: 'require-one-of',
    keys,
    reason: parts[2] ? unquoteSchemaText(parts[2]) : `At least one of ${keys.join(', ')} is required`
  };
}

function addRule(schema, parts, lineNumber, options, ownKeys, customTypeState) {
  const [key, type, requiredFlag] = parts;
  if (!key || !type || !requiredFlag) {
    throw schemaError(`Invalid schema line ${lineNumber}: expected KEY:type:required|optional[:description][:/pattern/][:modifier]`, lineNumber, key);
  }

  assertEnvKey(key, lineNumber, 'schema');

  if (requiredFlag !== 'required' && requiredFlag !== 'optional') {
    throw schemaError(`Invalid required flag on schema line ${lineNumber}: ${requiredFlag}`, lineNumber, key);
  }

  const isDuplicate = ownKeys !== null
    ? ownKeys.has(key)
    : Object.prototype.hasOwnProperty.call(schema, key);
  if (isDuplicate) {
    throw schemaError(`Duplicate schema key on line ${lineNumber}: ${key}`, lineNumber, key);
  }

  const typeError = validateTypeSpecShape(type, options, customTypeState);
  if (typeError) {
    throw schemaError(`Invalid schema type on line ${lineNumber}: ${typeError}`, lineNumber, key);
  }

  const fields = parseRuleFields(parts, lineNumber);
  const modifiers = parseModifiers(parts, fields.modifiersStart, lineNumber);
  const pattern = parseRegex(fields.pattern, lineNumber, options);

  const typeSpec = parseTypeSpec(type);
  const candidateRule = {
    key,
    type,
    typeSpec: { baseType: typeSpec.baseType, args: typeSpec.args.length === 0 ? [] : typeSpec.args.slice() },
    enumValues: (typeSpec.baseType === 'enum' || typeSpec.baseType === 'enum-i') ? typeSpec.args.slice() : undefined,
    required: requiredFlag === 'required',
    description: fields.description,
    pattern,
    lineNumber,
    defaultValue: modifiers.defaultValue,
    allowEmpty: modifiers.allowEmpty,
    deprecated: modifiers.deprecated,
    deprecatedReason: modifiers.deprecatedReason,
    minLength: modifiers.minLength,
    maxLength: modifiers.maxLength,
    sensitive: modifiers.sensitive
  };

  if (options.validateDefaults === true && modifiers.defaultValue !== undefined) {
    const defaultError = validateDefault(candidateRule, options);
    if (defaultError) {
      throw schemaError(`Invalid schema default on line ${lineNumber}: ${defaultError}`, lineNumber, key);
    }
  }

  if (ownKeys !== null) {
    ownKeys.add(key);
  }
  schema[key] = candidateRule;
}

const SENSITIVE_COND_KEY = /(secret|token|password|passwd|pwd|private_key|api_key|access_key|jwt)/i;

function assertDeclaredRef(schema, key, role, lineNumber) {
  if (!Object.prototype.hasOwnProperty.call(schema, key)) {
    throw schemaError(`Conditional rule references undeclared ${role} key: ${key} on schema line ${lineNumber}`, lineNumber, key);
  }
}

function validateConditionReferences(schema) {
  for (const condition of schema[SCHEMA_CONDITIONS]) {
    if (condition.type === 'require-one-of') {
      for (const key of condition.keys) {
        assertDeclaredRef(schema, key, 'source', condition.lineNumber);
      }
      continue;
    }

    assertDeclaredRef(schema, condition.sourceKey, 'source', condition.lineNumber);
    if (condition.targetKey) {
      assertDeclaredRef(schema, condition.targetKey, 'target', condition.lineNumber);
    }

    if (condition.type === 'require-if' || condition.type === 'forbidden-if') {
      const sourceRule = schema[condition.sourceKey];
      if ((sourceRule && sourceRule.sensitive) || SENSITIVE_COND_KEY.test(condition.sourceKey)) {
        if (!condition.hasCustomReason) {
          condition.reason = condition.type === 'require-if'
            ? `${condition.targetKey} is required when ${condition.sourceKey} matches the configured condition`
            : `${condition.targetKey} is forbidden when ${condition.sourceKey} matches the configured condition`;
        } else if (typeof condition.expectedValue === 'string' && condition.expectedValue.length > 0 && condition.reason.includes(condition.expectedValue)) {
          condition.reason = condition.reason.replaceAll(condition.expectedValue, '[redacted]');
        }
      }
    }
  }
}

function createSchema() {
  const schema = Object.create(null);
  Object.defineProperty(schema, SCHEMA_CONDITIONS, {
    value: [],
    enumerable: false,
    writable: true
  });
  return schema;
}

function normalizedBaseDir(baseDir) {
  return baseDir === undefined || baseDir === null ? null : path.resolve(String(baseDir));
}

function canonicalPath(filePath) {
  const resolved = path.resolve(filePath);
  try {
    return fs.realpathSync(resolved);
  } catch (_error) {
    const missingParts = [];
    let current = resolved;
    while (true) {
      const parent = path.dirname(current);
      if (parent === current) {
        return resolved;
      }
      missingParts.unshift(path.basename(current));
      try {
        return path.join(fs.realpathSync(parent), ...missingParts);
      } catch (_parentError) {
        current = parent;
      }
    }
  }
}

function includeDepthLimit(context, options) {
  if (context.maxIncludeDepth !== undefined) {
    return context.maxIncludeDepth;
  }
  const value = options.maxIncludeDepth === undefined ? 16 : options.maxIncludeDepth;
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError('options.maxIncludeDepth must be a non-negative integer');
  }
  context.maxIncludeDepth = value;
  return value;
}

function isInsideRoot(resolvedPath, rootDir) {
  const relative = path.relative(rootDir, resolvedPath);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function assertIncludeInsideRoot(resolvedPath, context, options, lineNumber, includePath) {
  if (options.rootDir === undefined || options.rootDir === null) {
    return null;
  }

  if (context.canonicalRoot === undefined) {
    context.canonicalRoot = canonicalPath(path.resolve(String(options.rootDir)));
  }
  const canonicalResolved = canonicalPath(resolvedPath);
  if (!isInsideRoot(canonicalResolved, context.canonicalRoot)) {
    throw schemaErrorWithCode(
      `@include path on schema line ${lineNumber} resolves outside rootDir: ${includePath}`,
      lineNumber,
      'SCHEMA_INCLUDE_OUTSIDE_ROOT'
    );
  }
  return canonicalResolved;
}

function includeNotFoundError(lineNumber, includePath, resolvedPath) {
  return schemaErrorWithCode(
    `@include file not found on schema line ${lineNumber}: ${includePath} (resolved to ${resolvedPath})`,
    lineNumber,
    'SCHEMA_INCLUDE_NOT_FOUND'
  );
}

function resolveDiskInclude(includePath, fromDir, context, options, lineNumber) {
  if (!fromDir) {
    throw schemaError(
      `@include on schema line ${lineNumber} requires parseSchemaFile() or options.baseDir / options.resolveInclude`,
      lineNumber
    );
  }

  const resolvedPath = path.resolve(fromDir, includePath);
  const canonical = assertIncludeInsideRoot(resolvedPath, context, options, lineNumber, includePath)
    || canonicalPath(resolvedPath);
  options.onInclude?.(resolvedPath);
  let content;
  try {
    content = fs.readFileSync(resolvedPath, 'utf8');
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      throw includeNotFoundError(lineNumber, includePath, resolvedPath);
    }
    throw error;
  }

  return {
    content,
    id: canonical,
    baseDir: path.dirname(resolvedPath),
    resolvedPath
  };
}

function normalizeCallbackInclude(result, resolutionPath, canonicalResolved, fallbackDir, lineNumber) {
  let content;
  let id;
  let baseDir;
  if (typeof result === 'string') {
    content = result;
  } else if (result && typeof result === 'object' && !Array.isArray(result)) {
    if (typeof result.content !== 'string') {
      throw schemaError(`Invalid @include resolution on schema line ${lineNumber}: content must be a string`, lineNumber);
    }
    content = result.content;
    if (result.id !== undefined && result.id !== null) {
      id = String(result.id);
    }
    if (result.baseDir !== undefined && result.baseDir !== null) {
      baseDir = String(result.baseDir);
    }
  } else {
    throw schemaError(`Invalid @include resolution on schema line ${lineNumber}: expected string content or an object`, lineNumber);
  }

  const identityInput = id === undefined ? resolutionPath : (path.isAbsolute(id) ? id : path.resolve(fallbackDir, id));
  const canonical = id === undefined ? (canonicalResolved || canonicalPath(identityInput)) : id;
  return {
    content,
    id: canonical,
    baseDir: baseDir || path.dirname(identityInput),
    resolvedPath: resolutionPath
  };
}

function resolveIncludeTarget(includePath, fromDir, context, options, lineNumber) {
  if (typeof options.resolveInclude === 'function') {
    const fallbackDir = fromDir || process.cwd();
    const resolutionPath = path.resolve(fallbackDir, includePath);
    const canonicalResolved = assertIncludeInsideRoot(resolutionPath, context, options, lineNumber, includePath);
    return normalizeCallbackInclude(
      options.resolveInclude(includePath, fromDir),
      resolutionPath,
      canonicalResolved,
      fallbackDir,
      lineNumber
    );
  }

  if (options.resolveInclude !== undefined && options.resolveInclude !== null) {
    throw new TypeError('options.resolveInclude must be a function');
  }

  return resolveDiskInclude(includePath, fromDir, context, options, lineNumber);
}

function ensureIncludeState(context) {
  if (context.includeStack !== null) {
    return;
  }
  const stack = new Set();
  if (context.rootFilePath !== null) {
    const resolvedRoot = path.resolve(context.rootFilePath);
    context.baseDir = path.dirname(resolvedRoot);
    stack.add(canonicalPath(resolvedRoot));
  }
  context.includeStack = stack;
}

function loadIncludedSchema(includePath, context, options, lineNumber, depth, baseDir) {
  const nextDepth = depth + 1;
  const maxDepth = includeDepthLimit(context, options);
  if (nextDepth > maxDepth) {
    throw schemaError(`@include depth exceeds maximum of ${maxDepth} on schema line ${lineNumber}`, lineNumber);
  }

  ensureIncludeState(context);
  const effectiveBaseDir = baseDir !== null ? baseDir : context.baseDir;
  const resolved = resolveIncludeTarget(includePath, effectiveBaseDir, context, options, lineNumber);
  if (context.includeStack.has(resolved.id)) {
    throw schemaErrorWithCode(
      `Circular @include detected on schema line ${lineNumber}: ${includePath}`,
      lineNumber,
      'SCHEMA_INCLUDE_CYCLE'
    );
  }

  context.includeStack.add(resolved.id);
  try {
    return parseSchemaDocument(resolved.content, options, context, nextDepth, resolved.baseDir);
  } finally {
    context.includeStack.delete(resolved.id);
  }
}

function mergeIncludedSchema(target, fragment, ownKeys, mergedConditionSignatures) {
  const fragmentKeys = Object.keys(fragment);
  for (let index = 0; index < fragmentKeys.length; index += 1) {
    const key = fragmentKeys[index];
    if (!ownKeys.has(key)) {
      target[key] = fragment[key];
    }
  }

  const conditions = fragment[SCHEMA_CONDITIONS];
  for (let index = 0; index < conditions.length; index += 1) {
    const condition = conditions[index];
    const signature = condition.signature || conditionSignature(condition);
    if (!mergedConditionSignatures.has(signature)) {
      mergedConditionSignatures.add(signature);
      target[SCHEMA_CONDITIONS].push(condition);
    }
  }
}

function parseSchemaDocument(content, options, context, depth, baseDir) {
  const schema = createSchema();
  const source = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content;
  const lines = splitLines(source);
  const localConditionSignatures = new Set();
  const customTypeState = context.customTypeState;
  let ownKeys = null;
  let mergedConditionSignatures = null;

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const line = lines[index].trim();

    if (!line || line.startsWith('#')) {
      continue;
    }

    if (line.startsWith('@include:')) {
      const includePath = unquoteSchemaText(line.slice('@include:'.length).trim());
      if (!includePath) {
        throw schemaError(`Invalid @include directive on schema line ${lineNumber}: include path is empty`, lineNumber);
      }
      if (ownKeys === null) {
        ownKeys = new Set(Object.keys(schema));
        mergedConditionSignatures = new Set(localConditionSignatures);
      }
      const included = loadIncludedSchema(includePath, context, options, lineNumber, depth, baseDir);
      mergeIncludedSchema(schema, included, ownKeys, mergedConditionSignatures);
      continue;
    }

    const parts = splitSchemaLine(line, lineNumber);
    const key = parts[0];

    if (key && key.startsWith('@')) {
      let condition = null;
      if (key === '@require-if' || key === '@forbidden-if') {
        condition = parseEqualityDirective(parts, lineNumber, key);
      } else if (key === '@require-if-missing' || key === '@require-if-present') {
        condition = parsePresenceDirective(parts, lineNumber, key);
      } else if (key === '@mutually-exclusive') {
        condition = parseMutuallyExclusive(parts, lineNumber);
      } else if (key === '@require-one-of') {
        condition = parseRequireOneOf(parts, lineNumber);
      } else {
        throw schemaError(`Unknown schema directive on line ${lineNumber}: ${key}. Supported directives: @include, @require-if, @forbidden-if, @require-if-missing, @require-if-present, @mutually-exclusive, @require-one-of`, lineNumber);
      }

      const signature = conditionSignature(condition);
      if (localConditionSignatures.has(signature)) {
        throw schemaError(`Duplicate conditional rule on schema line ${lineNumber}`, lineNumber);
      }
      localConditionSignatures.add(signature);
      if (mergedConditionSignatures === null) {
        pushCondition(schema, condition, lineNumber, signature);
      } else if (!mergedConditionSignatures.has(signature)) {
        mergedConditionSignatures.add(signature);
        pushCondition(schema, condition, lineNumber, signature);
      }
      continue;
    }

    addRule(schema, parts, lineNumber, options, ownKeys, customTypeState);
  }

  return schema;
}

function finalizeParsedSchema(schema) {
  validateConditionReferences(schema);
  if (!Object.prototype.hasOwnProperty.call(schema, '__conditions')) {
    Object.defineProperty(schema, '__conditions', {
      value: schema[SCHEMA_CONDITIONS],
      enumerable: false,
      writable: true
    });
  }
  return schema;
}

function parseSchemaContent(content, options = {}) {
  if (typeof content !== 'string') {
    throw new TypeError('parseSchemaContent(content) requires a string');
  }

  const context = {
    rootFilePath: null,
    baseDir: normalizedBaseDir(options.baseDir),
    includeStack: null,
    canonicalRoot: undefined,
    maxIncludeDepth: undefined,
    customTypeState: createCustomTypeState(options)
  };
  const schema = parseSchemaDocument(content, options, context, 0, context.baseDir);
  return finalizeParsedSchema(schema);
}

function readUtf8File(filePath, label) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    const wrapped = new Error(`Unable to read ${label} at ${filePath}: ${error.message}`);
    wrapped.code = error.code || 'FILE_READ_ERROR';
    wrapped.filePath = filePath;
    wrapped.cause = error;
    throw wrapped;
  }
}

function parseEnvFile(filePath, options = {}) {
  return parseEnvContent(readUtf8File(filePath, '.env file'), options);
}

function parseEnvFiles(filePaths, options = {}) {
  let paths;
  if (typeof filePaths === 'string') {
    paths = [filePaths];
  } else if (Array.isArray(filePaths) && filePaths.length > 0) {
    for (let index = 0; index < filePaths.length; index += 1) {
      if (typeof filePaths[index] !== 'string') {
        throw new TypeError('parseEnvFiles(filePaths) requires a file path string or a non-empty array of file path strings');
      }
    }
    paths = filePaths;
  } else {
    throw new TypeError('parseEnvFiles(filePaths) requires a file path string or a non-empty array of file path strings');
  }

  const layered = Object.create(null);
  const expand = Boolean(options.expandVariables);
  const allowDuplicates = options.allowDuplicates === true;
  const expansionEnv = expand ? new Map() : null;

  for (let index = 0; index < paths.length; index += 1) {
    const content = readUtf8File(paths[index], '.env file');
    if (expand) {
      const entries = parseEnvInternal(content, options, null, expansionEnv);
      for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
        const entry = entries[entryIndex];
        layered[entry.key] = entry.value;
      }
    } else {
      const seenKeys = index === 0 || allowDuplicates ? null : new Set();
      parseEnvInternal(content, options, layered, null, seenKeys);
    }
  }
  return layered;
}

function readProcessEnv(sourceEnv = process.env) {
  const snapshot = Object.create(null);
  if (!sourceEnv || typeof sourceEnv !== 'object') {
    return snapshot;
  }

  const keys = Object.keys(sourceEnv);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    const value = sourceEnv[key];
    if (typeof value === 'string') {
      snapshot[key] = value;
    }
  }
  return snapshot;
}

function parseSchemaFile(filePath, options = {}) {
  const content = readUtf8File(filePath, '.env.schema file');
  const context = {
    rootFilePath: filePath,
    baseDir: null,
    includeStack: null,
    canonicalRoot: undefined,
    maxIncludeDepth: undefined,
    customTypeState: createCustomTypeState(options)
  };
  const schema = parseSchemaDocument(content, options, context, 0, null);
  return finalizeParsedSchema(schema);
}

function getConditions(schema) {
  if (!schema || typeof schema !== 'object') {
    return [];
  }

  const symbolConditions = schema[SCHEMA_CONDITIONS];
  if (Array.isArray(symbolConditions)) {
    return symbolConditions.slice();
  }

  if (Array.isArray(schema.__conditions)) {
    return schema.__conditions.slice();
  }

  return [];
}

function cloneSchema(schema) {
  if (!schema || typeof schema !== 'object') {
    throw new TypeError('cloneSchema(schema) requires a schema object');
  }

  const clone = Object.create(null);
  const schemaKeys = Object.keys(schema);
  for (let index = 0; index < schemaKeys.length; index += 1) {
    const key = schemaKeys[index];
    if (key === '__conditions' && Array.isArray(schema[key])) {
      continue;
    }
    const rule = schema[key];
    if (!rule || typeof rule !== 'object') {
      continue;
    }
    clone[key] = {
      ...rule,
      typeSpec: rule.typeSpec ? { ...rule.typeSpec, args: Array.isArray(rule.typeSpec.args) ? rule.typeSpec.args.slice() : [] } : undefined,
      enumValues: Array.isArray(rule.enumValues) ? rule.enumValues.slice() : rule.enumValues,
      pattern: rule.pattern instanceof RegExp ? new RegExp(rule.pattern.source, rule.pattern.flags) : rule.pattern
    };
  }

  const conditions = getConditions(schema);
  const clonedConditions = new Array(conditions.length);
  for (let index = 0; index < conditions.length; index += 1) {
    const condition = conditions[index];
    clonedConditions[index] = {
      ...condition,
      keys: Array.isArray(condition.keys) ? condition.keys.slice() : condition.keys
    };
  }
  Object.defineProperty(clone, SCHEMA_CONDITIONS, {
    value: clonedConditions,
    enumerable: false,
    writable: true
  });
  if (!Object.prototype.hasOwnProperty.call(clone, '__conditions')) {
    Object.defineProperty(clone, '__conditions', {
      value: clone[SCHEMA_CONDITIONS],
      enumerable: false,
      writable: true
    });
  }
  return clone;
}

function escapeSchemaChar(ch) {
  return SCHEMA_QUOTE_ESCAPES[ch];
}

function quoteSchemaText(value, options = {}) {
  const text = String(value);
  const needsQuote = text === '' ||
    NEEDS_QUOTE_PATTERN.test(text) ||
    (options.protectGrammar && (text.startsWith('/') || isModifierToken(text)));
  if (needsQuote) {
    const escaped = SCHEMA_QUOTE_ESCAPE_TEST_PATTERN.test(text)
      ? text.replace(SCHEMA_QUOTE_ESCAPE_PATTERN, escapeSchemaChar)
      : text;
    return `"${escaped}"`;
  }
  return text;
}

function serializeSchema(schema) {
  if (!schema || typeof schema !== 'object') {
    throw new TypeError('serializeSchema(schema) requires a schema object');
  }

  const lines = [];
  const schemaKeys = Object.keys(schema);
  for (let index = 0; index < schemaKeys.length; index += 1) {
    const key = schemaKeys[index];
    if (key === '__conditions' && Array.isArray(schema[key])) {
      continue;
    }
    const rule = schema[key];
    if (!rule || typeof rule !== 'object' || !rule.key) {
      continue;
    }

    const parts = [
      rule.key,
      rule.type,
      rule.required ? 'required' : 'optional',
      quoteSchemaText(rule.description || '', { protectGrammar: true })
    ];

    if (rule.pattern instanceof RegExp) {
      parts.push(rule.pattern.toString());
    } else if (rule.defaultValue !== undefined || rule.allowEmpty || rule.deprecated || rule.sensitive || rule.minLength !== undefined || rule.maxLength !== undefined) {
      parts.push('');
    }

    if (rule.defaultValue !== undefined) {
      parts.push(`default=${quoteSchemaText(rule.defaultValue)}`);
    }
    if (rule.allowEmpty) {
      parts.push('allow-empty');
    }
    if (rule.deprecated) {
      parts.push(rule.deprecatedReason ? `deprecated=${quoteSchemaText(rule.deprecatedReason)}` : 'deprecated');
    }
    if (rule.minLength !== undefined) {
      parts.push(`min-length=${rule.minLength}`);
    }
    if (rule.maxLength !== undefined) {
      parts.push(`max-length=${rule.maxLength}`);
    }
    if (rule.sensitive) {
      parts.push('sensitive');
    }
    lines.push(parts.join(':'));
  }

  const conditions = getConditions(schema);
  for (let index = 0; index < conditions.length; index += 1) {
    const condition = conditions[index];
    const reason = condition.reason ? `:${quoteSchemaText(condition.reason)}` : '';
    if (condition.type === 'require-if' || condition.type === 'forbidden-if') {
      lines.push(`@${condition.type}:${condition.sourceKey}=${quoteSchemaText(condition.expectedValue)}:${condition.targetKey}${reason}`);
    } else if (condition.type === 'require-if-missing' || condition.type === 'require-if-present' || condition.type === 'mutually-exclusive') {
      lines.push(`@${condition.type}:${condition.sourceKey}:${condition.targetKey}${reason}`);
    } else if (condition.type === 'require-one-of') {
      lines.push(`@require-one-of:${condition.keys.join(',')}${reason}`);
    }
  }

  return `${lines.join('\n')}${lines.length ? '\n' : ''}`;
}

module.exports = {
  SCHEMA_CONDITIONS,
  EnvParseError,
  SchemaParseError,
  isValidEnvKey,
  parseEnvContent,
  parseEnvLines,
  parseEnvFile,
  parseEnvFiles,
  readProcessEnv,
  parseSchemaContent,
  parseSchemaFile,
  getConditions,
  cloneSchema,
  serializeSchema
};
