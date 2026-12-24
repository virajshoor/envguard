const test = require('node:test');
const assert = require('node:assert/strict');
const {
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
} = require('../lib/reporter');

const sampleResults = [
  { key: 'PORT', type: 'port', required: true, value: '3000', pass: true, code: 'OK', ruleKind: 'rule', reason: 'OK' },
  { key: 'OLD_KEY', type: 'string', required: false, value: 'legacy', pass: true, severity: 'warning', code: 'DEPRECATED', ruleKind: 'rule', reason: 'Use NEW_KEY' },
  { key: 'DB_URL', type: 'uri', required: true, value: 'secret-bad-val', pass: false, code: 'INVALID_TYPE', ruleKind: 'rule', reason: 'Expected a valid URI' }
];

test('summarizeResults computes counts accurately and handles empty input', () => {
  assert.deepEqual(summarizeResults(sampleResults), {
    valid: false,
    passed: 1,
    warnings: 1,
    failed: 1,
    total: 3
  });
  assert.deepEqual(summarizeResults([]), {
    valid: true,
    passed: 0,
    warnings: 0,
    failed: 0,
    total: 0
  });
});

test('sanitizeResult and sanitizeResults strip raw values and normalize severity', () => {
  const sanitized = sanitizeResults(sampleResults);
  assert.equal(sanitized.length, 3);
  for (const item of sanitized) {
    assert.equal(Object.prototype.hasOwnProperty.call(item, 'value'), false);
  }
  assert.equal(sanitized[0].severity, 'info');
  assert.equal(sanitized[1].severity, 'warning');
  assert.equal(sanitized[2].severity, 'error');
  assert.equal(sanitizeResult({ key: 'A', pass: true, reason: 'OK', line: 4, lineNumber: 4 }).line, 4);
});

test('sanitizeTerminalText neutralizes ANSI CSI/OSC escapes, control chars, and BiDi overrides (F078)', () => {
  const malicious = '\x1b[31mRED\x1b[0m\x1b]0;title\x07\r\n\t\x00\u202eEVIL';
  const cleaned = sanitizeTerminalText(malicious);
  assert.equal(cleaned.includes('\x1b'), false);
  assert.equal(cleaned.includes('\r'), false);
  assert.equal(cleaned.includes('\n'), false);
  assert.equal(cleaned.includes('\x00'), false);
  assert.equal(cleaned.includes('\u202e'), false);
  assert.match(cleaned, /RED\\r\\n\\t\\x00\\u202eEVIL/);
  assert.equal(sanitizeTerminalText('\x1b[31mRED\x1b[0m'), 'RED');
  assert.equal(sanitizeTerminalText('\x1b]0;title\x1b\\'), '');
  assert.equal(sanitizeTerminalText('\x1b]0;title\x07\x1b]unclosed'), 'unclosed');
  assert.equal(sanitizeTerminalText('\x1b]'.repeat(1000)), '');
  assert.equal(sanitizeTerminalText('\x1b]0;a\x1b\\KEEP\x1b]0;b\x07'), 'KEEP');
  assert.equal(sanitizeTerminalText(null), '');
});

test('built-in zero-dependency ANSI painter respects color, NO_COLOR, FORCE_COLOR, TERM=dumb, and TTY', () => {
  const { COLOR_PAINTER, NO_COLOR_PAINTER, supportsColor, createPainter } = require('../lib/ansi');

  assert.equal(COLOR_PAINTER.red('err'), '\x1b[31merr\x1b[39m');
  assert.equal(COLOR_PAINTER.green('ok'), '\x1b[32mok\x1b[39m');
  assert.equal(COLOR_PAINTER.yellow('warn'), '\x1b[33mwarn\x1b[39m');
  assert.equal(COLOR_PAINTER.gray('hint'), '\x1b[90mhint\x1b[39m');
  assert.equal(COLOR_PAINTER.bold('head'), '\x1b[1mhead\x1b[22m');
  assert.equal(NO_COLOR_PAINTER.red('err'), 'err');

  assert.equal(supportsColor({ NO_COLOR: '' }, { isTTY: true }), false);
  assert.equal(supportsColor({ FORCE_COLOR: '1' }, { isTTY: false }), true);
  assert.equal(supportsColor({ FORCE_COLOR: '0' }, { isTTY: true }), false);
  assert.equal(supportsColor({ FORCE_COLOR: 'false' }, { isTTY: true }), false);
  assert.equal(supportsColor({ TERM: 'dumb' }, { isTTY: true }), false);
  assert.equal(supportsColor({}, { isTTY: true }), true);
  assert.equal(supportsColor({}, { isTTY: false }), false);
  assert.equal(supportsColor(null, { isTTY: true }), true);

  assert.equal(createPainter({ color: true }), COLOR_PAINTER);
  assert.equal(createPainter({ color: false }), NO_COLOR_PAINTER);
  assert.equal(createPainter({ env: { FORCE_COLOR: '1' }, stream: { isTTY: false } }), COLOR_PAINTER);
  assert.equal(createPainter({ env: { NO_COLOR: '1' }, stream: { isTTY: true } }), NO_COLOR_PAINTER);
});

test('formatJson and formatJsonError produce valid structured JSON envelopes', () => {
  const json = JSON.parse(formatJson(sampleResults));
  assert.equal(json.valid, false);
  assert.deepEqual(json.summary, { passed: 1, warnings: 1, failed: 1, total: 3 });
  assert.equal(json.results.every((r) => !Object.prototype.hasOwnProperty.call(r, 'value')), true);

  const err = new Error('Schema broken');
  err.line = 7;
  const errJson = JSON.parse(formatJsonError(err, 'SCHEMA_PARSE_ERROR'));
  assert.equal(errJson.valid, false);
  assert.equal(errJson.error.code, 'SCHEMA_PARSE_ERROR');
  assert.equal(errJson.error.line, 7);
  assert.deepEqual(errJson.results, []);
});

test('formatResults supports empty arrays, quiet/onlyFailures, NO_COLOR, truncation, Unicode, and large inputs', () => {
  assert.equal(formatResults([]), 'No checks to report.');
  assert.equal(formatResults([sampleResults[0]], { quiet: true }), 'No failing checks or warnings to report.');

  const quietTable = formatResults(sampleResults, { quiet: true, color: false });
  assert.equal(quietTable.includes('PORT'), false);
  assert.equal(quietTable.includes('OLD_KEY'), true);
  assert.equal(quietTable.includes('DB_URL'), true);
  assert.equal(quietTable.includes('\x1b['), false);

  const noColor = formatResults(sampleResults, { env: { NO_COLOR: '1' } });
  assert.equal(noColor.includes('\x1b['), false);

  const longReason = 'R'.repeat(200);
  const truncated = formatResults([{ key: 'LONG', type: 'string', required: true, pass: false, reason: longReason }], {
    color: false,
    maxColumnWidth: 20
  });
  assert.equal(truncated.includes('…'), true);
  assert.equal(truncated.includes(longReason), false);

  const unicodeTable = formatResults([
    { key: 'UNI', type: 'string', required: false, pass: true, reason: '日本語 🚀 café' },
    { key: 'ASC', type: 'string', required: false, pass: true, reason: '12345678901234' },
    { key: '鍵', type: '型', required: false, pass: true, reason: 'ok' }
  ], { color: false });
  const uniLines = unicodeTable.split('\n');
  assert.match(unicodeTable, /日本語 🚀 café/);
  assert.equal(uniLines[0].split('|').length, 5);
  assert.equal(uniLines[1].indexOf('+'), uniLines[0].indexOf('|'));
  // Every row should align its pipe separators identically to the header
  assert.equal(uniLines[2].indexOf('|'), uniLines[0].indexOf('|'));
  assert.equal(uniLines[3].indexOf('|'), uniLines[0].indexOf('|'));
  assert.equal(uniLines[4].indexOf('|'), uniLines[0].indexOf('|'));
  assert.equal(uniLines[4].lastIndexOf('|'), uniLines[0].lastIndexOf('|') - 2);

  const truncatedUnicode = formatResults([
    { key: 'U1', type: 'string', required: false, pass: true, reason: '日本語テスト' },
    { key: 'U2', type: 'string', required: false, pass: true, reason: '123456' }
  ], { color: false, maxColumnWidth: 6 });
  const truncUniLines = truncatedUnicode.split('\n');
  assert.match(truncUniLines[2], /日本…\s*$/);
  // Display width of "日本…" is 2 + 2 + 1 = 5 (padded by 1 space to match 6-wide "123456")
  // String length is 2 chars shorter because each wide CJK char occupies 2 display columns.
  assert.equal(truncUniLines[2].length, truncUniLines[3].length - 2);
  assert.match(truncUniLines[2], /日本… $/);
  assert.match(truncUniLines[3], /123456$/);

  const coloredLong = formatResults([{ key: 'LONG', type: 'string', required: true, pass: false, reason: longReason }], {
    color: true,
    maxColumnWidth: 20
  });
  assert.equal(coloredLong.includes('…'), true);
  assert.equal(coloredLong.includes('\x1b['), true);

  // 130,000 rows exceeds V8's Function.prototype.apply / spread argument limit (~120k)
  const many = Array.from({ length: 130000 }, (_, i) => ({
    key: `K_${i}`,
    type: 'string',
    required: true,
    pass: true,
    reason: 'OK'
  }));
  const rendered = formatResults(many, { color: false });
  assert.equal(rendered.split('\n').length, 130002);
});

test('formatSummary reports empty, pass, pass+warnings, and failure+warnings counts (F079, F080)', () => {
  assert.match(formatSummary([], { color: false }), /No checks to report\. Environment is valid\./);
  assert.match(formatSummary([sampleResults[0]], { color: false }), /1\/1 checks passed\. Environment is valid\./);
  assert.match(formatSummary([sampleResults[0], sampleResults[1]], { color: false }), /1\/2 checks passed with 1 warning\./);
  assert.match(formatSummary(sampleResults, { color: false }), /1\/3 checks failed \(1 warning\)\./);
});

test('formatCompact and formatGithubAnnotations render cleanly and escape workflow commands', () => {
  assert.equal(formatCompact([]), 'No checks to report.');
  assert.equal(formatCompact([sampleResults[0]], { quiet: true }), 'No failing checks or warnings to report.');

  const compact = formatCompact(sampleResults, { quiet: true });
  assert.equal(compact.includes('PASS PORT'), false);
  assert.match(compact, /WARN OLD_KEY \(string\): Use NEW_KEY/);
  assert.match(compact, /FAIL DB_URL \(uri\): Expected a valid URI/);

  const gh = formatGithubAnnotations([
    { key: 'A', type: 'string', pass: false, code: 'INVALID_TYPE', reason: '100% broken' },
    { key: 'B', type: 'string', pass: true, severity: 'warning', code: 'DEPRECATED', reason: 'old' },
    { key: 'C', type: 'string', pass: true, reason: 'OK' }
  ]);
  assert.match(gh, /::error::A \(string\) \[INVALID_TYPE\]: 100%25 broken/);
  assert.match(gh, /::warning::B \(string\) \[DEPRECATED\]: old/);
  assert.equal(gh.includes('C (string)'), false);
});
