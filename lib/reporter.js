const chalk = require('chalk');

const DEFAULT_MAX_COLUMN_WIDTH = 80;
const ESC = String.fromCharCode(27);
const CSI_8BIT = String.fromCharCode(155);
const BEL = String.fromCharCode(7);
const OSC_PREFIX = `${ESC}]`;
const ST = `${ESC}\\`;
const SAFE_PRINTABLE_ASCII = /^[ -~]*$/;
const REGIONAL_INDICATOR_PATTERN = /[\u{1f1e6}-\u{1f1ff}]/u;
const EMOJI_PRESENTATION_PATTERN = /[\u2600-\u27bf]/;
const TABLE_HEADERS = ['Status', 'Key', 'Type', 'Required', 'Reason'];
const TABLE_HEADER_WIDTHS = [6, 3, 4, 8, 6];
const PAD_SPACES_LIMIT = 128;
const PAD_SPACES = ' '.repeat(PAD_SPACES_LIMIT);

function padSpaces(count) {
  return count <= PAD_SPACES_LIMIT ? PAD_SPACES.slice(0, count) : ' '.repeat(count);
}
const NO_COLOR_PAINTER = new chalk.Instance({ level: 0 });
const COLOR_PAINTER = new chalk.Instance({ level: 1 });
const ANSI_BASE_ALTERNATIVES = [
  `${ESC}\\[[0-?]*[ -/]*[@-~]`,
  `${ESC}[@-Z\\\\-_]`,
  `${CSI_8BIT}[0-?]*[ -/]*[@-~]`
];
const ANSI_NO_OSC_PATTERN = new RegExp(ANSI_BASE_ALTERNATIVES.join('|'), 'g');
const ANSI_PATTERN = new RegExp([
  ANSI_BASE_ALTERNATIVES[0],
  `${ESC}\\][^${BEL}]*(?:${BEL}|${ESC}\\\\)`,
  ANSI_BASE_ALTERNATIVES[1],
  ANSI_BASE_ALTERNATIVES[2]
].join('|'), 'g');

function stripAnsi(text) {
  const raw = typeof text === 'string' ? text : String(text);
  if (!raw.includes(ESC) && !raw.includes(CSI_8BIT)) {
    return raw;
  }
  // Bound OSC matching to the last BEL/ST terminator so repeated unclosed
  // ESC ] sequences cannot trigger quadratic regex backtracking.
  if (!raw.includes(OSC_PREFIX)) {
    return raw.replace(ANSI_NO_OSC_PATTERN, '');
  }
  const lastBel = raw.lastIndexOf(BEL);
  const lastSt = raw.lastIndexOf(ST);
  const oscEnd = Math.max(lastBel === -1 ? 0 : lastBel + 1, lastSt === -1 ? 0 : lastSt + 2);
  if (oscEnd === 0) {
    return raw.replace(ANSI_NO_OSC_PATTERN, '');
  }
  const stripped = raw.slice(0, oscEnd).replace(ANSI_PATTERN, '');
  return oscEnd < raw.length ? stripped + raw.slice(oscEnd).replace(ANSI_NO_OSC_PATTERN, '') : stripped;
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
    const codePoint = withoutAnsi.codePointAt(index);
    const step = codePoint > 0xffff ? 2 : 1;
    const isControl = codePoint <= 0x1f ||
      (codePoint >= 0x7f && codePoint <= 0x9f) ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2066 && codePoint <= 0x206f);
    if (isControl) {
      if (index > sliceStart) {
        output += withoutAnsi.slice(sliceStart, index);
      }
      if (codePoint === 0x0a) {
        output += '\\n';
      } else if (codePoint === 0x0d) {
        output += '\\r';
      } else if (codePoint === 0x09) {
        output += '\\t';
      } else if (codePoint <= 0xff) {
        output += `\\x${codePoint.toString(16).padStart(2, '0')}`;
      } else {
        output += `\\u${codePoint.toString(16).padStart(4, '0')}`;
      }
      sliceStart = index + step;
    }
    if (step === 2) {
      index += 1;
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
    (segment.includes('\ufe0f') && EMOJI_PRESENTATION_PATTERN.test(segment))
  ) {
    return 2;
  }

  let width = 0;
  for (const char of segment) {
    width += codePointWidth(char.codePointAt(0));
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

function sanitizeResult(result) {
  const item = result || {};
  const sanitized = {
    key: sanitizeTerminalText(item.key),
    type: sanitizeTerminalText(item.type),
    required: Boolean(item.required),
    pass: Boolean(item.pass),
    severity: normalizeSeverity(item),
    reason: sanitizeTerminalText(item.reason)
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
  return (Array.isArray(results) ? results : []).map(sanitizeResult);
}

function formatJson(results, options = {}) {
  const summary = summarizeResults(results, options);
  return JSON.stringify({
    valid: summary.valid,
    summary: {
      passed: summary.passed,
      warnings: summary.warnings,
      failed: summary.failed,
      total: summary.total
    },
    results: sanitizeResults(results)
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

function getPainter(options = {}) {
  const env = options.env || process.env;
  if (typeof options.color === 'boolean') {
    return options.color ? COLOR_PAINTER : NO_COLOR_PAINTER;
  }
  if (env && env.NO_COLOR !== undefined) {
    return NO_COLOR_PAINTER;
  }
  return chalk;
}

function selectRows(results, options = {}) {
  const items = Array.isArray(results) ? results : [];
  if (options.onlyFailures || options.quiet) {
    return items.filter((result) => !result || !result.pass || normalizeSeverity(result) === 'warning');
  }
  return items;
}

function buildTable(columns, widths, rowCount, painter) {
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
  const { statuses, keys, types, requireds, reasons, keyWidths, typeWidths, reasonWidths } = columns;
  const bodyLines = new Array(rowCount);

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const required = requireds[rowIndex];
    const requiredPad = requiredColWidth - required.length;
    bodyLines[rowIndex] =
      `${statuses[rowIndex]}   | ` +
      `${keys[rowIndex]}${padSpaces(keyColWidth - keyWidths[rowIndex])} | ` +
      `${types[rowIndex]}${padSpaces(typeColWidth - typeWidths[rowIndex])} | ` +
      `${required}${padSpaces(requiredPad)} | ` +
      `${reasons[rowIndex]}${padSpaces(reasonColWidth - reasonWidths[rowIndex])}`;
  }

  return `${headerParts.join(' | ')}\n${lineParts.join('-+-')}\n${bodyLines.join('\n')}`;
}

function formatResults(results, options = {}) {
  if (!Array.isArray(results) || results.length === 0) {
    return 'No checks to report.';
  }

  const items = selectRows(results, options);
  if (items.length === 0) {
    return 'No failing checks or warnings to report.';
  }

  const painter = getPainter(options);
  const useColor = painter !== NO_COLOR_PAINTER;
  const statusWarn = useColor ? painter.yellow('WARN') : 'WARN';
  const statusPass = useColor ? painter.green('PASS') : 'PASS';
  const statusFail = useColor ? painter.red('FAIL') : 'FAIL';
  const maxColumnWidth = Math.max(1, Number(options.maxColumnWidth) || DEFAULT_MAX_COLUMN_WIDTH);
  const widths = TABLE_HEADER_WIDTHS.slice();
  const rowCount = items.length;
  const statuses = new Array(rowCount);
  const keys = new Array(rowCount);
  const types = new Array(rowCount);
  const requireds = new Array(rowCount);
  const reasons = new Array(rowCount);
  const keyWidths = new Array(rowCount);
  const typeWidths = new Array(rowCount);
  const reasonWidths = new Array(rowCount);

  for (let index = 0; index < rowCount; index += 1) {
    const result = items[index];
    const severity = normalizeSeverity(result);
    const pass = Boolean(result && result.pass);
    const isWarn = severity === 'warning' && pass;
    const status = isWarn ? statusWarn : (pass ? statusPass : statusFail);
    const rawKey = result && result.key;
    const rawType = result && result.type;
    const rawReason = result && result.reason;
    const required = result && result.required ? 'yes' : 'no';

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
    const requiredWidth = required.length;

    if (keyWidth > widths[1]) widths[1] = keyWidth;
    if (typeWidth > widths[2]) widths[2] = typeWidth;
    if (requiredWidth > widths[3]) widths[3] = requiredWidth;
    if (reasonWidth > widths[4]) widths[4] = reasonWidth;

    statuses[index] = status;
    keys[index] = key;
    types[index] = type;
    requireds[index] = required;
    reasons[index] = reason;
    keyWidths[index] = keyWidth;
    typeWidths[index] = typeWidth;
    reasonWidths[index] = reasonWidth;
  }

  return buildTable(
    { statuses, keys, types, requireds, reasons, keyWidths, typeWidths, reasonWidths },
    widths,
    rowCount,
    painter
  );
}

function plural(count, singular, pluralWord) {
  return count === 1 ? singular : (pluralWord || `${singular}s`);
}

function formatSummary(results, options = {}) {
  const painter = getPainter(options);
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
  return (Array.isArray(results) ? results : [])
    .filter((result) => !result || !result.pass || normalizeSeverity(result) === 'warning')
    .map((result) => {
      const level = result && result.pass ? 'warning' : 'error';
      const key = escapeWorkflowCommand(result && result.key);
      const type = escapeWorkflowCommand(result && result.type);
      const reason = escapeWorkflowCommand(result && result.reason);
      const code = result && result.code ? ` [${escapeWorkflowCommand(result.code)}]` : '';
      return `::${level}::${key} (${type})${code}: ${reason}`;
    })
    .join('\n');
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
  sanitizeTerminalText
};
