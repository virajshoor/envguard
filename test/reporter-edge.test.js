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

const ESC = '\x1b';
const BEL = '\x07';
const ST = `${ESC}\\`;
const CSI_8BIT = '\x9b';
const SGR_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

function stripSgr(text) {
  return text.replace(SGR_PATTERN, '');
}

function charCodes(text) {
  return [...text].map((char) => char.codePointAt(0).toString(16).padStart(4, '0')).join(' ');
}

function rawControls(text) {
  return [...text].filter((char) => {
    const code = char.codePointAt(0);
    return code < 0x20 || (code >= 0x7f && code <= 0x9f) || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x206f);
  }).length;
}

function result(key, overrides = {}) {
  return { key, type: 'string', required: false, pass: true, reason: 'OK', ...overrides };
}

test('sanitizeTerminalText keeps a clean prefix untouched and strips CSI, OSC, ST, and BEL combinations', () => {
  // Inputs without any escape return the identical string.
  for (const clean of ['', 'plain text', 'PORT=3000', '日本語 é 😀', 'a:b', ' '.repeat(5)]) {
    assert.equal(sanitizeTerminalText(clean), clean);
  }

  const cases = [
    // Clean text before the first escape is preserved.
    ['plain\x1b[31mred\x1b[0m', 'plainred'],
    ['title\x1b]0;window\x07', 'title'],
    [`a${CSI_8BIT}31mb${CSI_8BIT}0m`, 'ab'],
    // OSC terminated by ST or BEL, with text between separate sequences preserved.
    [`${ESC}]0;title${ST}`, ''],
    [`${ESC}]0;title${BEL}`, ''],
    [`a${ESC}]0;a${ST}b${ESC}]1;u${BEL}c`, 'abc'],
    [`a${ESC}]0;a${BEL}b${ESC}]1;u${ST}c`, 'abc'],
    [`pre${ESC}]0;a${BEL}mid${ESC}[31mx${ESC}[0m${ESC}]0;b${ST}post`, 'premidxpost'],
    [`pre${ESC}]0;a${ST}KEEP${ESC}]0;b${BEL}post${ESC}[31mred${ESC}[0m`, 'preKEEPpostred'],
    // Hyperlink sequences (OSC 8) leave only the visible label behind.
    [`${ESC}]8;;https://evil.example${ST}click${ESC}]8;;${ST}here`, 'clickhere'],
    // An unterminated OSC swallows everything up to the next terminator.
    [`${ESC}]unclosed${ESC}]0;title${BEL}rest`, 'rest'],
    [`a${ESC}]0;a${BEL}KEEP${ESC}]unclosed`, 'aKEEPunclosed'],
    // CSI sequences with parameters and intermediate bytes.
    ['a\x1b[38;5;196mb\x1b[1;31;4mc\x1b[?25ld\x1b[0;0He\x1b[38;2;10;20;30mf\x1bMg', 'abcdefg'],
    [`${CSI_8BIT}38;5;196mx${CSI_8BIT}0m`, 'x'],
    [`a${CSI_8BIT}b`, 'a'],
    // Two-byte escapes (ESC + 0x40..0x5F) and a lone ST are removed.
    [`a${ST}b`, 'ab']
  ];
  for (const [input, expected] of cases) {
    const cleaned = sanitizeTerminalText(input);
    assert.equal(cleaned, expected, `input codes: ${charCodes(input)}`);
    assert.equal(rawControls(cleaned), 0, `input codes: ${charCodes(input)}`);
  }
});

test('sanitizeTerminalText renders unterminated escapes and control characters as visible text instead of passing them through', () => {
  const cases = [
    // A lone or unterminated ESC is not a complete escape sequence: it is escaped, not emitted.
    ['a\x1b', 'a\\x1b'],
    ['\x1b', '\\x1b'],
    ['a\x1b[', 'a\\x1b['],
    ['\x1b(B', '\\x1b(B'],
    ['\x1b\x07', '\\x1b\\x07'],
    // Less common escapes (ESC 7, ESC 8, ESC c, ESC =) are outside the recognized two-byte
    // range. They are not dropped; the ESC is rendered visible, which keeps them inert.
    ['a\x1b7b\x1b8c\x1bcd\x1b=e', 'a\\x1b7b\\x1b8c\\x1bcd\\x1b=e'],
    // An ESC ( is not a recognized two-byte escape, so nothing is dropped as a side effect.
    // C0, DEL, and C1 controls.
    ['a\rb', 'a\\rb'],
    ['a\nb', 'a\\nb'],
    ['a\tb', 'a\\tb'],
    ['a\x00b', 'a\\x00b'],
    ['a\x7fb', 'a\\x7fb'],
    ['x\x7fy\x85z', 'x\\x7fy\\x85z'],
    ['a\x9b\nb', 'a\\x9b\\nb'],
    // A stray BEL after a terminated OSC is text, not part of the sequence.
    [`${ESC}]0;a${ST}KEEP${BEL}`, 'KEEP\\x07'],
    // 8-bit OSC is not treated as a sequence; its bytes are escaped.
    ['a\x9d0;tb\x9c', 'a\\x9d0;tb\\x9c'],
    // Bi-directional overrides are neutralized.
    ['a\u202bcafé\u202eb', 'a\\u202bcafé\\u202eb'],
    ['a\u202ec\u202db', 'a\\u202ec\\u202db'],
    ['a\u2066b\u2069c', 'a\\u2066b\\u2069c'],
    // Non-control text is preserved byte for byte.
    ['日本語 é 😀', '日本語 é 😀'],
    // Plain text after the last control character is preserved.
    ['\x00tail', '\\x00tail'],
    ['head\x00', 'head\\x00'],
    ['\x00a\x00', '\\x00a\\x00']
  ];
  for (const [input, expected] of cases) {
    const cleaned = sanitizeTerminalText(input);
    assert.equal(cleaned, expected, `input codes: ${charCodes(input)}`);
    assert.equal(rawControls(cleaned), 0, `input codes: ${charCodes(input)}`);
  }

  // Non-string input never throws.
  assert.equal(sanitizeTerminalText(undefined), '');
  assert.equal(sanitizeTerminalText(null), '');
  assert.equal(sanitizeTerminalText(42), '42');
  assert.equal(sanitizeTerminalText({}), '[object Object]');
});

test('repeated unterminated OSC sequences are stripped without quadratic backtracking', () => {
  // The OSC match is bounded to the last terminator so this stays linear.
  const repeated = sanitizeTerminalText(`${ESC}]`.repeat(20000));
  assert.equal(repeated, '');
  const withTail = sanitizeTerminalText(`${ESC}]`.repeat(20000) + 'tail');
  assert.equal(withTail, 'tail');
  const longSequence = sanitizeTerminalText(`${ESC}]0;${'a'.repeat(20000)}${ST}tail`);
  assert.equal(longSequence, 'tail');

  const started = process.hrtime.bigint();
  sanitizeTerminalText(`${ESC}]`.repeat(50000) + 'x'.repeat(50));
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  // A backtracking implementation needs minutes for this input; the bound is deliberately loose.
  assert.equal(elapsedMs < 5000, true, `took ${elapsedMs.toFixed(0)}ms`);
});

test('summarize, sanitize, and JSON helpers tolerate non-array and malformed result input', () => {
  assert.deepEqual(summarizeResults(undefined), { valid: true, passed: 0, warnings: 0, failed: 0, total: 0 });
  assert.deepEqual(summarizeResults('not an array'), { valid: true, passed: 0, warnings: 0, failed: 0, total: 0 });
  assert.deepEqual(summarizeResults({ length: 2 }), { valid: true, passed: 0, warnings: 0, failed: 0, total: 0 });
  // Null or missing entries count as failures so they are never silently dropped.
  assert.deepEqual(summarizeResults([null, undefined, result('A')]), { valid: false, passed: 1, warnings: 0, failed: 2, total: 3 });
  assert.equal(summarizeResults([result('A', { severity: 'warning' })], { failOnWarnings: true }).valid, false);
  assert.equal(summarizeResults([result('A', { severity: 'warning' })], { failOnWarnings: false }).valid, true);
  // An entry that fails with "warning" severity is still a failure.
  assert.deepEqual(summarizeResults([result('A', { pass: false, severity: 'warning' })]), { valid: false, passed: 0, warnings: 0, failed: 1, total: 1 });

  assert.deepEqual(sanitizeResults(null), []);
  assert.deepEqual(sanitizeResults('nope'), []);
  assert.deepEqual(sanitizeResult(null), {
    key: '', type: '', required: false, pass: false, severity: 'error', reason: ''
  });
  const sanitized = sanitizeResult({ key: 'A', pass: true, severity: 'bogus', line: 1.5, lineNumber: '2', code: 7, ruleKind: 'x\x1b[31m' });
  assert.deepEqual(sanitized, { key: 'A', type: '', required: false, pass: true, severity: 'info', reason: '', code: '7', ruleKind: 'x' });
  assert.equal(sanitizeResult({ key: 'A', pass: true, line: 4, lineNumber: 9 }).line, 4);
  assert.equal(sanitizeResult({ key: 'A', pass: true, lineNumber: 9 }).lineNumber, 9);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitizeResult({ key: 'A', pass: true }), 'line'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitizeResult({ key: 'A', pass: true }), 'lineNumber'), false);

  for (const input of [undefined, null, 'text', 42]) {
    const payload = JSON.parse(formatJson(input));
    assert.deepEqual(payload, {
      valid: true,
      summary: { passed: 0, warnings: 0, failed: 0, total: 0 },
      results: []
    });
  }
  const failed = JSON.parse(formatJson([null, result('A', { pass: false })], { failOnWarnings: true }));
  assert.equal(failed.valid, false);
  assert.equal(failed.summary.failed, 2);

  const primitive = JSON.parse(formatJsonError('boom'));
  assert.deepEqual(primitive.error, { code: 'ENVGUARD_ERROR', message: 'boom' });
  assert.deepEqual(JSON.parse(formatJsonError({}, '')).error, { code: 'ENVGUARD_ERROR', message: '[object Object]' });
  assert.deepEqual(JSON.parse(formatJsonError({ message: 'm', lineNumber: 3 }, 'C\x1b[31mODE')).error, { code: 'CODE', message: 'm', line: 3 });
  assert.deepEqual(JSON.parse(formatJsonError(new Error('a\x07b'))).error, { code: 'ENVGUARD_ERROR', message: 'a\\x07b' });
  // An explicit line wins over lineNumber, and neither is emitted when absent.
  assert.equal(JSON.parse(formatJsonError({ message: 'm', line: 1, lineNumber: 2 }, 'X')).error.line, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(formatJsonError({ message: 'm' }, 'X')).error, 'line'), false);
});

test('formatResults onlyFailures and quiet keep failures and warnings, with or without color', () => {
  const results = [
    result('PASSING'),
    result('WARNED', { severity: 'warning', reason: 'Use NEW' }),
    result('FAILED', { pass: false, required: true, reason: 'Expected a port' })
  ];
  const bodyOf = (table) => table.split('\n').slice(2);

  for (const options of [{ onlyFailures: true }, { quiet: true }, { onlyFailures: true, quiet: false }, { quiet: true, onlyFailures: false }]) {
    const plain = formatResults(results, { ...options, color: false });
    const colored = formatResults(results, { ...options, color: true });
    const rows = bodyOf(plain);
    assert.equal(plain.includes('PASSING'), false, JSON.stringify(options));
    assert.equal(plain.includes('\x1b'), false, JSON.stringify(options));
    assert.equal(rows.length, 2, JSON.stringify(options));
    assert.equal(stripSgr(colored), plain, JSON.stringify(options));
  }

  const plain = formatResults(results, { quiet: true, color: false });
  assert.match(plain, /^WARN {3}\| WARNED/m);
  assert.match(plain, /^FAIL {3}\| FAILED/m);
  assert.match(plain, / \| no +\| Use NEW\s*$/m);
  assert.match(plain, / \| yes +\| Expected a port\s*$/m);

  const colored = formatResults(results, { quiet: true, color: true });
  assert.equal(colored.includes('\x1b[33mWARN\x1b[39m'), true);
  assert.equal(colored.includes('\x1b[31mFAIL\x1b[39m'), true);
  assert.equal(colored.includes('| \x1b[33mUse NEW\x1b[39m'), true);
  assert.equal(colored.includes('| \x1b[31mExpected a port\x1b[39m'), true);
  // Header cells are bold and the status column repeats its code on every row.
  assert.equal(colored.startsWith('\x1b[1mStatus\x1b[22m'), true);
  assert.equal(colored.split('\x1b[33mWARN\x1b[39m').length - 1, 1);
  assert.equal(colored.includes('\x1b[32m'), false, 'nothing passing is rendered, so no green is emitted');

  // The same table in full mode colors passing rows green.
  const full = formatResults(results, { color: true });
  assert.equal(full.split('\x1b[32mPASS\x1b[39m').length - 1, 1);
  assert.equal(full.includes('| \x1b[32mOK\x1b[39m'), true);
  assert.equal(bodyOf(full).length, 3);
});

test('formatResults derives column widths from the rendered rows only and applies maxColumnWidth safely', () => {
  // A passing row with a long key is hidden in quiet mode and must not widen the Key column.
  const quiet = formatResults([result('VERY_LONG_PASSING_KEY_NAME'), result('X', { pass: false, reason: 'bad' })], { quiet: true, color: false });
  assert.equal(quiet.split('\n')[0], 'Status | Key | Type   | Required | Reason');
  assert.equal(quiet.split('\n')[1], '-------+-----+--------+----------+-------');

  const full = formatResults([result('VERY_LONG_PASSING_KEY_NAME'), result('X', { pass: false, reason: 'bad' })], { color: false });
  // The header keeps its own label, padded to the width of the widest key.
  assert.equal(full.split('\n')[0], `Status | ${'Key'.padEnd('VERY_LONG_PASSING_KEY_NAME'.length)} | Type   | Required | Reason`);

  // Reason truncation limits and the fallbacks for unusable values.
  const longReason = 'x'.repeat(100);
  const reasonCell = (options) => formatResults([result('L', { pass: false, reason: longReason })], { ...options, color: false }).split('\n')[2].split('|')[4].trim();
  assert.equal(reasonCell({ maxColumnWidth: 20 }), `${'x'.repeat(19)}…`);
  assert.equal(reasonCell({ maxColumnWidth: 1 }), '…');
  assert.equal(reasonCell({ maxColumnWidth: 0 }), longReason.slice(0, 79) + '…', '0 is not a usable width and falls back to the default');
  assert.equal(reasonCell({ maxColumnWidth: -5 }), '…');
  assert.equal(reasonCell({ maxColumnWidth: NaN }), longReason.slice(0, 79) + '…');
  assert.equal(reasonCell({ maxColumnWidth: '20' }), `${'x'.repeat(19)}…`);
  assert.equal(reasonCell({ maxColumnWidth: Infinity }), longReason);
  // A reason that fits is never truncated.
  assert.equal(formatResults([result('A')], { color: false }).split('\n')[2].split('|')[4].trim(), 'OK');

  // A control character in a reason is escaped before the width is measured, so padding stays aligned.
  const escaped = formatResults([result('A', { reason: 'ab\tcd\nef\tgh' }), result('B', { reason: '012345678' })], { color: false, maxColumnWidth: 9 });
  const rows = escaped.split('\n').slice(2);
  assert.equal(rows[0].split('|')[4].trim(), 'ab\\tcd\\n…');
  assert.equal(rows[0].length, rows[1].length);

  // Null and non-string entries render as empty or stringified cells instead of throwing.
  assert.deepEqual(formatResults([null, result('A')], { color: false }).split('\n').slice(2), [
    'FAIL   |     |        | no       |       ',
    'PASS   | A   | string | no       | OK    '
  ]);
  assert.equal(formatResults([{ key: 42, type: undefined, required: 0, pass: 0, reason: 7 }], { color: false }).split('\n')[2],
    'FAIL   | 42  |      | no       | 7     ');
});

test('formatResults aligns columns by display width for wide, combining, emoji, and zero-width characters', () => {
  const table = formatResults([
    { key: '日本', type: '型', required: false, pass: true, reason: '日本語のテキストです' },
    { key: 'AB', type: 'x', required: true, pass: false, reason: 'ascii reason' },
    { key: 'e\u0301', type: 'string', required: false, pass: false, reason: 'combining' },
    { key: '🇯🇵', type: 'string', required: false, pass: true, reason: 'flag' },
    { key: '👍🏽', type: 'string', required: false, pass: true, reason: 'thumbs up' },
    { key: '1\u20e3', type: 'string', required: false, pass: true, reason: 'keycap' },
    { key: '✓\ufe0f', type: 'string', required: false, pass: true, reason: 'check' },
    { key: 'a\u200db', type: 'string', required: false, pass: true, reason: 'zwj' }
  ], { color: false });
  assert.deepEqual(table.split('\n'), [
    'Status | Key  | Type   | Required | Reason              ',
    '-------+------+--------+----------+---------------------',
    'PASS   | 日本 | 型     | no       | 日本語のテキストです',
    'FAIL   | AB   | x      | yes      | ascii reason        ',
    `FAIL   | ${'e\u0301'}    | string | no       | combining           `,
    'PASS   | 🇯🇵   | string | no       | flag                ',
    'PASS   | 👍🏽   | string | no       | thumbs up           ',
    'PASS   | 1⃣   | string | no       | keycap              ',
    'PASS   | ✓️   | string | no       | check               ',
    'PASS   | a‍b  | string | no       | zwj                 '
  ]);

  // Display widths: CJK and emoji count 2, combining marks and joiners count 0.
  function displayWidth(text) {
    let width = 0;
    for (const char of text) {
      const codePoint = char.codePointAt(0);
      const wide = (codePoint >= 0x2e80 && codePoint <= 0x9fff) || codePoint === 0x1f680;
      const zero = codePoint === 0x0301 || codePoint === 0x200d || codePoint === 0x20e3 || codePoint === 0xfe0f;
      width += zero ? 0 : (wide ? 2 : 1);
    }
    return width;
  }
  const widths = [
    { text: '日本語テスト', natural: 12 },
    { text: '123456', natural: 6 },
    { text: '🚀🚀🚀', natural: 6 },
    { text: 'ab🚀cd', natural: 6 }
  ];
  const expectedCells = {
    1: ['…', '…', '…', '…'],
    2: ['…', '1…', '…', 'a…'],
    3: ['日…', '12…', '🚀…', 'ab…'],
    5: ['日本…', '1234…', '🚀🚀…', 'ab🚀…'],
    6: ['日本…', '123456', '🚀🚀🚀', 'ab🚀cd'],
    7: ['日本語…', '123456', '🚀🚀🚀', 'ab🚀cd']
  };
  for (const [limit, cells] of Object.entries(expectedCells)) {
    const maxColumnWidth = Number(limit);
    const tableLines = formatResults(
      widths.map((item, index) => result(`U${index + 1}`, { reason: item.text })),
      { color: false, maxColumnWidth }
    ).split('\n');
    const headerWidth = displayWidth(tableLines[0]);
    const rows = tableLines.slice(2);
    assert.equal(rows.length, cells.length, `maxColumnWidth ${maxColumnWidth}`);
    rows.forEach((row, index) => {
      const cell = row.split('|')[4].trim();
      assert.equal(cell, cells[index], `maxColumnWidth ${maxColumnWidth}, row ${index}`);
      // Every row occupies the exact same number of display columns as the header.
      assert.equal(displayWidth(row), headerWidth, `maxColumnWidth ${maxColumnWidth}, row ${index}`);
      assert.equal(cell.includes('…'), cells[index].includes('…'));
    });
  }

  // An emoji modifier sequence is one grapheme: it is never split by truncation.
  const modifiers = formatResults([result('U', { reason: '👍🏽👍🏽👍🏽' })], { color: false, maxColumnWidth: 5 }).split('\n')[2];
  assert.equal(modifiers.split('|')[4].trim(), '👍🏽👍🏽…');
});

test('formatSummary, formatCompact, and formatGithubAnnotations handle empty, malformed, and colored input', () => {
  const green = (text) => `\x1b[32m${text}\x1b[39m`;
  const yellow = (text) => `\x1b[33m${text}\x1b[39m`;
  const red = (text) => `\x1b[31m${text}\x1b[39m`;

  assert.equal(formatSummary([result('A')], { color: true }), green('\n1/1 checks passed. Environment is valid.'));
  assert.equal(formatSummary([result('A', { severity: 'warning' })], { color: true }), yellow('\n0/1 checks passed with 1 warning. Environment is valid.'));
  assert.equal(
    formatSummary([result('A', { pass: false }), result('B', { severity: 'warning' }), result('C', { severity: 'warning' })], { color: true }),
    red('\n1/3 checks failed (2 warnings). Fix your env file before deploying.')
  );
  assert.equal(formatSummary([result('A')], { color: true, failOnWarnings: true }), green('\n1/1 checks passed. Environment is valid.'));
  assert.equal(formatSummary([result('A', { pass: false }), result('B', { pass: false }), result('C', { severity: 'warning' })], { color: false }),
    '\n2/3 checks failed (1 warning). Fix your env file before deploying.');
  assert.equal(stripSgr(formatSummary([result('A', { severity: 'warning' })], { color: true, failOnWarnings: true })),
    formatSummary([result('A', { severity: 'warning' })], { color: false, failOnWarnings: true }));
  for (const input of [undefined, null, 'text']) {
    assert.equal(formatSummary(input, { color: false }), '\nNo checks to report. Environment is valid.');
    assert.equal(formatCompact(input), 'No checks to report.');
    assert.equal(formatGithubAnnotations(input), '');
  }

  assert.equal(formatCompact([]), 'No checks to report.');
  assert.equal(formatCompact([result('A')], { quiet: true }), 'No failing checks or warnings to report.');
  assert.equal(formatCompact([result('A')], { onlyFailures: true }), 'No failing checks or warnings to report.');
  const compact = formatCompact([null, result('a\x1b[31mb', { pass: false, reason: 'x\ny' }), result('W', { severity: 'warning', reason: 'old' })], { quiet: true });
  assert.equal(compact, 'FAIL  (): \nFAIL ab (string): x\\ny\nWARN W (string): old');
  assert.equal(formatCompact([result('A')], { color: true }).includes('\x1b'), false, 'compact output is never colored');

  assert.equal(formatGithubAnnotations([]), '');
  assert.equal(formatGithubAnnotations([result('A'), result('B')]), '');
  assert.equal(formatGithubAnnotations([null]), '::error:: (): ');
  const annotations = formatGithubAnnotations([
    result('A', { pass: false, code: 'E\x1b[31m', reason: '100% broken\n::error::injected' }),
    result('B', { severity: 'warning', reason: 'old' }),
    result('C', { reason: 'fine' })
  ]);
  assert.deepEqual(annotations.split('\n'), [
    '::error::A (string) [E]: 100%25 broken\\n::error::injected',
    '::warning::B (string): old'
  ]);
});
