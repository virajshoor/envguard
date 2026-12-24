const { NO_COLOR_PAINTER, createPainter } = require('./ansi');

const PACKAGE_VERSION = require('../package.json').version;

const DEFAULT_MAX_COLUMN_WIDTH = 80;
const ESC = String.fromCharCode(27);
const CSI_8BIT = String.fromCharCode(155);
const BEL = String.fromCharCode(7);
const OSC_PREFIX = `${ESC}]`;
const ST = `${ESC}\\`;
const SAFE_PRINTABLE_ASCII = /^[ -~]*$/;
const REGIONAL_INDICATOR_PATTERN = /[\u{1f1e6}-\u{1f1ff}]/u;
const EMOJI_PRESENTATION_PATTERN = /[\u2600-\u27bf]/;
const EMOJI_MODIFIER_PATTERN = /[\u{1f3fb}-\u{1f3ff}]/u;
const TABLE_HEADERS = ['Status', 'Key', 'Type', 'Required', 'Reason'];
const TABLE_HEADER_WIDTHS = [6, 3, 4, 8, 6];
const PAD_SPACES_LIMIT = 128;
const PAD_SPACES = ' '.repeat(PAD_SPACES_LIMIT);
const PAD_CACHE = Array.from({ length: PAD_SPACES_LIMIT + 1 }, (_, count) => PAD_SPACES.slice(0, count));

function padSpaces(count) {
  return count <= PAD_SPACES_LIMIT ? PAD_CACHE[count] : ' '.repeat(count);
}
const ANSI_BASE_ALTERNATIVES = [
  `${ESC}\\[[0-?]*[ -/]*[@-~]`,
  `${ESC}[@-Z\\\\-_]`,
  `${CSI_8BIT}[0-?]*[ -/]*[@-~]`
];
const ANSI_NO_OSC_PATTERN = new RegExp(ANSI_BASE_ALTERNATIVES.join('|'), 'g');
const ANSI_PATTERN = new RegExp([
  ANSI_BASE_ALTERNATIVES[0],
  `${ESC}\\][^${BEL}]*?(?:${BEL}|${ESC}\\\\)`,
  ANSI_BASE_ALTERNATIVES[1],
  ANSI_BASE_ALTERNATIVES[2]
].join('|'), 'g');

function stripAnsi(text) {
  const raw = typeof text === 'string' ? text : String(text);
  const firstEsc = raw.indexOf(ESC);
  let start = firstEsc;
  if (start !== 0) {
    const firstCsi = raw.indexOf(CSI_8BIT);
    if (firstEsc === -1 && firstCsi === -1) {
      return raw;
    }
    start = firstEsc === -1 ? firstCsi : (firstCsi === -1 || firstEsc < firstCsi ? firstEsc : firstCsi);
  }

  const hasPrefix = start > 0;
  const prefix = hasPrefix ? raw.slice(0, start) : '';
  const tail = hasPrefix ? raw.slice(start) : raw;
  // Bound OSC matching to the last BEL/ST terminator after the first ESC ]
  // so repeated unclosed sequences cannot trigger quadratic regex backtracking.
  const firstOsc = tail.indexOf(OSC_PREFIX);
  if (firstOsc === -1) {
    return hasPrefix ? prefix + tail.replace(ANSI_NO_OSC_PATTERN, '') : tail.replace(ANSI_NO_OSC_PATTERN, '');
  }
  const minTerm = firstOsc + 2;
  const lastBel = tail.lastIndexOf(BEL);
  const lastSt = tail.lastIndexOf(ST);
  const oscEnd = Math.max(lastBel >= minTerm ? lastBel + 1 : 0, lastSt >= minTerm ? lastSt + 2 : 0);
  if (oscEnd === 0) {
    return hasPrefix ? prefix + tail.replace(ANSI_NO_OSC_PATTERN, '') : tail.replace(ANSI_NO_OSC_PATTERN, '');
  }
  const stripped = (oscEnd < tail.length ? tail.slice(0, oscEnd) : tail).replace(ANSI_PATTERN, '');
  const body = oscEnd < tail.length ? stripped + tail.slice(oscEnd).replace(ANSI_NO_OSC_PATTERN, '') : stripped;
  return hasPrefix ? prefix + body : body;
}

function sanitizeTerminalText(text) {
  if (text === undefined || text === null) {
    return '';
  }

  const raw = typeof text === 'string' ? text : String(text);
  if (SAFE_PRINTABLE_ASCII.test(raw)) {
    return raw;
  }

  const withoutAnsi = stripAnsi(raw);
  let output = '';
  let sliceStart = 0;

  for (let index = 0; index < withoutAnsi.length; index += 1) {
    // All control code points handled here are in the BMP and disjoint from surrogates.
    const code = withoutAnsi.charCodeAt(index);
    if (code >= 0x20 && code < 0x7f) {
      continue;
    }
    const isControl = code <= 0x1f ||
      code <= 0x9f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x206f);
    if (isControl) {
      if (index > sliceStart) {
        output += withoutAnsi.slice(sliceStart, index);
      }
      if (code === 0x0a) {
        output += '\\n';
      } else if (code === 0x0d) {
        output += '\\r';
      } else if (code === 0x09) {
        output += '\\t';
      } else if (code <= 0xff) {
        output += `\\x${code.toString(16).padStart(2, '0')}`;
      } else {
        output += `\\u${code.toString(16).padStart(4, '0')}`;
      }
      sliceStart = index + 1;
    }
  }

  if (sliceStart === 0) {
    return withoutAnsi;
  }
  return sliceStart < withoutAnsi.length ? output + withoutAnsi.slice(sliceStart) : output;
}

function codePointWidth(codePoint) {
  if (
    codePoint === 0x200d ||
    (codePoint >= 0x0300 && codePoint <= 0x036f) ||
    (codePoint >= 0x1ab0 && codePoint <= 0x1aff) ||
    (codePoint >= 0x1dc0 && codePoint <= 0x1dff) ||
    (codePoint >= 0x20d0 && codePoint <= 0x20ff) ||
    (codePoint >= 0xfe00 && codePoint <= 0xfe0f) ||
    (codePoint >= 0xfe20 && codePoint <= 0xfe2f) ||
    (codePoint >= 0xe0100 && codePoint <= 0xe01ef)
  ) {
    return 0;
  }

  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2329 && codePoint <= 0x232a) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  ) {
    return 2;
  }

  return 1;
}

let segmenter;
function getSegmenter() {
  if (!segmenter) {
    segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  }
  return segmenter;
}

function segmentWidth(segment) {
  if (
    segment.includes('\u200d') ||
    segment.includes('\u20e3') ||
    REGIONAL_INDICATOR_PATTERN.test(segment) ||
    (segment.includes('\ufe0f') && EMOJI_PRESENTATION_PATTERN.test(segment)) ||
    // An emoji modifier sequence (base + U+1F3FB..U+1F3FF skin tone) is a single
    // 2-column grapheme; the modifier alone must not add two more columns.
    (segment.length > 2 && EMOJI_MODIFIER_PATTERN.test(segment))
  ) {
    return 2;
  }

  let width = 0;
  for (let index = 0; index < segment.length;) {
    const codePoint = segment.codePointAt(index);
    width += codePointWidth(codePoint);
    index += codePoint > 0xffff ? 2 : 1;
  }
  return width;
}

function visibleLength(value) {
  const text = typeof value === 'string' ? value : String(value);
  if (SAFE_PRINTABLE_ASCII.test(text)) {
    return text.length;
  }

  let width = 0;
  for (const part of getSegmenter().segment(text)) {
    width += segmentWidth(part.segment);
  }
  return width;
}

function fitToWidth(text, widthLimit) {
  if (SAFE_PRINTABLE_ASCII.test(text)) {
    if (text.length <= widthLimit) {
      return { text, width: text.length };
    }
    return {
      text: widthLimit === 1 ? '…' : `${text.slice(0, widthLimit - 1)}…`,
      width: widthLimit
    };
  }

  const target = widthLimit - 1;
  let width = 0;
  let offset = 0;
  let cutOffset = -1;
  let cutWidth = 0;

  for (const part of getSegmenter().segment(text)) {
    const segment = part.segment;
    const currentWidth = segmentWidth(segment);
    if (cutOffset === -1 && width + currentWidth > target) {
      cutOffset = offset;
      cutWidth = width;
    }
    width += currentWidth;
    if (width > widthLimit) {
      return { text: `${text.slice(0, cutOffset)}…`, width: cutWidth + 1 };
    }
    offset += segment.length;
  }

  return { text, width };
}

function normalizeSeverity(result) {
  const severity = result && result.severity;
  if (severity === 'info' || severity === 'warning' || severity === 'error') {
    return severity;
  }
  return result && result.pass ? 'info' : 'error';
}

function summarizeResults(results, options = {}) {
  const items = Array.isArray(results) ? results : [];
  let passed = 0;
  let warnings = 0;
  let failed = 0;

  for (let index = 0; index < items.length; index += 1) {
    const result = items[index];
    if (!result || !result.pass) {
      failed += 1;
    } else if (result.severity === 'warning') {
      warnings += 1;
    } else {
      passed += 1;
    }
  }

  const valid = failed === 0 && !(options.failOnWarnings && warnings > 0);

  return {
    valid,
    passed,
    warnings,
    failed,
    total: items.length
  };
}

function redactExactValue(text, value) {
  if (text === undefined || text === null) {
    return '';
  }
  const output = typeof text === 'string' ? text : String(text);
  if (
    output.length === 0 ||
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > output.length
  ) {
    return output;
  }
  return output.replaceAll(value, '[redacted]');
}

function sanitizeResult(result) {
  const item = result || {};
  const sanitized = {
    key: sanitizeTerminalText(item.key),
    type: sanitizeTerminalText(item.type),
    required: Boolean(item.required),
    pass: Boolean(item.pass),
    severity: normalizeSeverity(item),
    reason: sanitizeTerminalText(redactExactValue(item.reason, item.value))
  };

  if (item.code !== undefined) {
    sanitized.code = sanitizeTerminalText(item.code);
  }
  if (item.ruleKind !== undefined) {
    sanitized.ruleKind = sanitizeTerminalText(item.ruleKind);
  }
  if (Number.isInteger(item.line)) {
    sanitized.line = item.line;
  }
  if (Number.isInteger(item.lineNumber)) {
    sanitized.lineNumber = item.lineNumber;
  }

  return sanitized;
}

function sanitizeResults(results) {
  if (!Array.isArray(results)) {
    return [];
  }
  const length = results.length;
  const sanitized = new Array(length);
  for (let index = 0; index < length; index += 1) {
    sanitized[index] = sanitizeResult(results[index]);
  }
  return sanitized;
}

function formatJson(results, options = {}) {
  const items = Array.isArray(results) ? results : [];
  const length = items.length;
  const sanitized = new Array(length);
  let passed = 0;
  let warnings = 0;
  let failed = 0;

  for (let index = 0; index < length; index += 1) {
    const result = items[index];
    if (!result || !result.pass) {
      failed += 1;
    } else if (result.severity === 'warning') {
      warnings += 1;
    } else {
      passed += 1;
    }
    sanitized[index] = sanitizeResult(result);
  }

  const valid = failed === 0 && !(options.failOnWarnings && warnings > 0);
  return JSON.stringify({
    valid,
    summary: {
      passed,
      warnings,
      failed,
      total: length
    },
    results: sanitized
  }, null, 2);
}

function formatJsonError(error, code = 'ENVGUARD_ERROR') {
  const payload = {
    valid: false,
    error: {
      code: sanitizeTerminalText(code || 'ENVGUARD_ERROR'),
      message: sanitizeTerminalText(error && error.message ? error.message : error)
    },
    summary: {
      passed: 0,
      warnings: 0,
      failed: 0,
      total: 0
    },
    results: []
  };

  const line = error && Number.isInteger(error.line)
    ? error.line
    : (error && Number.isInteger(error.lineNumber) ? error.lineNumber : undefined);
  if (line !== undefined) {
    payload.error.line = line;
  }

  return JSON.stringify(payload, null, 2);
}

function buildTable(columns, widths, rowCount, painter, statusCells) {
  const lineParts = new Array(TABLE_HEADERS.length);
  const headerParts = new Array(TABLE_HEADERS.length);
  for (let col = 0; col < TABLE_HEADERS.length; col += 1) {
    const width = widths[col];
    lineParts[col] = '-'.repeat(width);
    headerParts[col] = painter.bold(TABLE_HEADERS[col]) + padSpaces(Math.max(0, width - TABLE_HEADER_WIDTHS[col]));
  }

  const keyColWidth = widths[1];
  const typeColWidth = widths[2];
  const requiredColWidth = widths[3];
  const reasonColWidth = widths[4];
  const reqNoCell = `no${padSpaces(requiredColWidth - 2)} | `;
  const reqYesCell = `yes${padSpaces(requiredColWidth - 3)} | `;
  const { flags, keys, types, reasons, keyWidths, typeWidths, reasonWidths } = columns;
  const bodyLines = new Array(rowCount);

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const flag = flags[rowIndex];
    bodyLines[rowIndex] =
      statusCells[flag & 3] +
      keys[rowIndex] + padSpaces(keyColWidth - keyWidths[rowIndex]) + ' | ' +
      types[rowIndex] + padSpaces(typeColWidth - typeWidths[rowIndex]) + ' | ' +
      ((flag & 4) ? reqYesCell : reqNoCell) +
      reasons[rowIndex] + padSpaces(reasonColWidth - reasonWidths[rowIndex]);
  }

  return `${headerParts.join(' | ')}\n${lineParts.join('-+-')}\n${bodyLines.join('\n')}`;
}

function formatResults(results, options = {}) {
  if (!Array.isArray(results) || results.length === 0) {
    return 'No checks to report.';
  }

  const onlyFailures = Boolean(options && (options.onlyFailures || options.quiet));
  const painter = createPainter(options || undefined);
  const useColor = painter !== NO_COLOR_PAINTER;
  const statusCells = [
    `${useColor ? painter.red('FAIL') : 'FAIL'}   | `,
    `${useColor ? painter.green('PASS') : 'PASS'}   | `,
    `${useColor ? painter.yellow('WARN') : 'WARN'}   | `
  ];
  const maxColumnWidth = Math.max(1, Number(options && options.maxColumnWidth) || DEFAULT_MAX_COLUMN_WIDTH);
  const widths = TABLE_HEADER_WIDTHS.slice();
  const total = results.length;
  const flags = onlyFailures ? [] : new Uint8Array(total);
  const keys = onlyFailures ? [] : new Array(total);
  const types = onlyFailures ? [] : new Array(total);
  const reasons = onlyFailures ? [] : new Array(total);
  const keyWidths = onlyFailures ? [] : new Int32Array(total);
  const typeWidths = onlyFailures ? [] : new Int32Array(total);
  const reasonWidths = onlyFailures ? [] : new Int32Array(total);
  let rowCount = 0;

  for (let index = 0; index < total; index += 1) {
    const result = results[index];
    const pass = Boolean(result && result.pass);
    const isWarn = pass && result.severity === 'warning';
    if (onlyFailures && pass && !isWarn) {
      continue;
    }

    const flag = (isWarn ? 2 : (pass ? 1 : 0)) | (result && result.required ? 4 : 0);
    const rawKey = result && result.key;
    const rawType = result && result.type;
    const rawReason = result && result.reason;

    let key;
    let keyWidth;
    if (typeof rawKey === 'string' && SAFE_PRINTABLE_ASCII.test(rawKey)) {
      key = rawKey;
      keyWidth = rawKey.length;
    } else {
      key = sanitizeTerminalText(rawKey);
      keyWidth = visibleLength(key);
    }

    let type;
    let typeWidth;
    if (typeof rawType === 'string' && SAFE_PRINTABLE_ASCII.test(rawType)) {
      type = rawType;
      typeWidth = rawType.length;
    } else {
      type = sanitizeTerminalText(rawType);
      typeWidth = visibleLength(type);
    }

    let reasonClean;
    let reasonWidth;
    if (typeof rawReason === 'string' && SAFE_PRINTABLE_ASCII.test(rawReason)) {
      if (rawReason.length <= maxColumnWidth) {
        reasonClean = rawReason;
        reasonWidth = rawReason.length;
      } else {
        reasonClean = maxColumnWidth === 1 ? '…' : `${rawReason.slice(0, maxColumnWidth - 1)}…`;
        reasonWidth = maxColumnWidth;
      }
    } else {
      const fitted = fitToWidth(sanitizeTerminalText(rawReason), maxColumnWidth);
      reasonClean = fitted.text;
      reasonWidth = fitted.width;
    }

    const reason = useColor
      ? (isWarn ? painter.yellow(reasonClean) : (pass ? painter.green(reasonClean) : painter.red(reasonClean)))
      : reasonClean;

    if (keyWidth > widths[1]) widths[1] = keyWidth;
    if (typeWidth > widths[2]) widths[2] = typeWidth;
    if (reasonWidth > widths[4]) widths[4] = reasonWidth;

    if (onlyFailures) {
      flags.push(flag);
      keys.push(key);
      types.push(type);
      reasons.push(reason);
      keyWidths.push(keyWidth);
      typeWidths.push(typeWidth);
      reasonWidths.push(reasonWidth);
    } else {
      flags[rowCount] = flag;
      keys[rowCount] = key;
      types[rowCount] = type;
      reasons[rowCount] = reason;
      keyWidths[rowCount] = keyWidth;
      typeWidths[rowCount] = typeWidth;
      reasonWidths[rowCount] = reasonWidth;
    }
    rowCount += 1;
  }

  if (rowCount === 0) {
    return 'No failing checks or warnings to report.';
  }

  return buildTable(
    { flags, keys, types, reasons, keyWidths, typeWidths, reasonWidths },
    widths,
    rowCount,
    painter,
    statusCells
  );
}

function plural(count, singular, pluralWord) {
  return count === 1 ? singular : (pluralWord || `${singular}s`);
}

function formatSummary(results, options = {}) {
  const painter = createPainter(options || undefined);
  const summary = summarizeResults(results, options);

  if (summary.total === 0) {
    return painter.green('\nNo checks to report. Environment is valid.');
  }

  if (summary.failed === 0) {
    if (summary.warnings > 0) {
      if (options.failOnWarnings) {
        return painter.red(`\n${summary.passed}/${summary.total} checks passed with ${summary.warnings} ${plural(summary.warnings, 'warning')}. Failing due to --fail-on-warnings.`);
      }
      return painter.yellow(`\n${summary.passed}/${summary.total} checks passed with ${summary.warnings} ${plural(summary.warnings, 'warning')}. Environment is valid.`);
    }

    return painter.green(`\n${summary.passed}/${summary.total} checks passed. Environment is valid.`);
  }

  const warningNote = summary.warnings > 0 ? ` (${summary.warnings} ${plural(summary.warnings, 'warning')})` : '';
  return painter.red(`\n${summary.failed}/${summary.total} checks failed${warningNote}. Fix your env file before deploying.`);
}

function formatCompact(results, options = {}) {
  if (!Array.isArray(results) || results.length === 0) {
    return 'No checks to report.';
  }

  const onlyFailures = Boolean(options.onlyFailures || options.quiet);
  const lines = [];

  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    const pass = Boolean(result && result.pass);
    const isWarning = pass && result.severity === 'warning';
    if (onlyFailures && pass && !isWarning) {
      continue;
    }
    const status = isWarning ? 'WARN' : (pass ? 'PASS' : 'FAIL');
    const key = sanitizeTerminalText(result && result.key);
    const type = sanitizeTerminalText(result && result.type);
    const reason = sanitizeTerminalText(result && result.reason);
    lines.push(`${status} ${key} (${type}): ${reason}`);
  }

  if (lines.length === 0) {
    return 'No failing checks or warnings to report.';
  }

  return lines.join('\n');
}

function escapeWorkflowCommand(value) {
  const sanitized = sanitizeTerminalText(value);
  return sanitized.indexOf('%') === -1 ? sanitized : sanitized.replace(/%/g, '%25');
}

function formatGithubAnnotations(results, _options = {}) {
  if (!Array.isArray(results) || results.length === 0) {
    return '';
  }

  const lines = [];
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    const pass = Boolean(result && result.pass);
    if (pass && result.severity !== 'warning') {
      continue;
    }
    const level = pass ? 'warning' : 'error';
    const key = escapeWorkflowCommand(result && result.key);
    const type = escapeWorkflowCommand(result && result.type);
    const reason = escapeWorkflowCommand(result && result.reason);
    const code = result && result.code ? ` [${escapeWorkflowCommand(result.code)}]` : '';
    lines.push(`::${level}::${key} (${type})${code}: ${reason}`);
  }
  return lines.join('\n');
}


function sarifPath(value, fallback) {
  const raw = value === undefined || value === null || value === '' ? fallback : value;
  const normalized = sanitizeTerminalText(raw).replace(/\\/g, '/');
  return encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

function sarifLineNumber(result) {
  if (Number.isInteger(result.lineNumber) && result.lineNumber > 0) {
    return result.lineNumber;
  }
  if (Number.isInteger(result.line) && result.line > 0) {
    return result.line;
  }
  return undefined;
}

function formatSarif(results, options = {}) {
  const items = Array.isArray(results) ? results : [];
  const rules = [];
  const seenRuleIds = new Set();
  const sarifResults = [];
  let envUri;
  let schemaUri;

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const pass = Boolean(item && item.pass);
    const warning = pass && item.severity === 'warning';
    if (pass && !warning) {
      continue;
    }

    const rawCode = item && item.code !== undefined ? sanitizeTerminalText(item.code) : '';
    const ruleId = rawCode || 'ENVGUARD_FINDING';
    if (!seenRuleIds.has(ruleId)) {
      seenRuleIds.add(ruleId);
      rules.push({
        id: ruleId,
        name: ruleId,
        shortDescription: {
          text: `envguard validation rule ${ruleId}`
        }
      });
    }

    const rawRuleKind = item && item.ruleKind;
    let isSchema = false;
    if (rawRuleKind === 'schema') {
      isSchema = true;
    } else if (rawRuleKind !== undefined && !(typeof rawRuleKind === 'string' && SAFE_PRINTABLE_ASCII.test(rawRuleKind))) {
      isSchema = sanitizeTerminalText(rawRuleKind) === 'schema';
    }

    let uri;
    if (isSchema) {
      if (schemaUri === undefined) {
        schemaUri = sarifPath(options.schemaPath, '.env.schema');
      }
      uri = schemaUri;
    } else {
      if (envUri === undefined) {
        envUri = sarifPath(options.envPath, '.env');
      }
      uri = envUri;
    }

    const physicalLocation = {
      artifactLocation: { uri }
    };
    const startLine = item ? sarifLineNumber(item) : undefined;
    if (startLine !== undefined) {
      physicalLocation.region = { startLine };
    }

    const key = sanitizeTerminalText(item && item.key);
    const reason = sanitizeTerminalText(redactExactValue(item && item.reason, item && item.value));
    const messageText = key && reason ? `${key}: ${reason}` : (reason || key || 'envguard validation finding');

    sarifResults.push({
      ruleId,
      level: pass ? 'warning' : 'error',
      message: {
        text: messageText
      },
      locations: [
        {
          physicalLocation
        }
      ]
    });
  }

  const document = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'envguard',
            version: PACKAGE_VERSION,
            informationUri: 'https://github.com/virajshoor/envguard',
            rules
          }
        },
        results: sarifResults
      }
    ]
  };

  return JSON.stringify(document, null, options.pretty !== false ? 2 : 0);
}

module.exports = {
  summarizeResults,
  sanitizeResult,
  sanitizeResults,
  formatJson,
  formatJsonError,
  formatResults,
  formatSummary,
  formatCompact,
  formatGithubAnnotations,
  formatSarif,
  sanitizeTerminalText
};
