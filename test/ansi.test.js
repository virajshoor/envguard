const test = require('node:test');
const assert = require('node:assert/strict');
const { COLOR_PAINTER, NO_COLOR_PAINTER, createPainter, supportsColor } = require('../lib/ansi');

const SGR_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9]+m`, 'g');
const STYLE_NAMES = ['bold', 'red', 'green', 'yellow', 'gray'];
const tty = { isTTY: true };
const pipe = { isTTY: false };

function stripSgr(text) {
  return text.replace(SGR_PATTERN, '');
}

test('color and no-color painters are frozen, symmetrical, and coerce non-string input', () => {
  assert.equal(Object.isFrozen(COLOR_PAINTER), true);
  assert.equal(Object.isFrozen(NO_COLOR_PAINTER), true);
  assert.deepEqual(Object.keys(COLOR_PAINTER).sort(), [...STYLE_NAMES].sort());
  assert.deepEqual(Object.keys(NO_COLOR_PAINTER).sort(), [...STYLE_NAMES].sort());

  for (const name of STYLE_NAMES) {
    const colored = COLOR_PAINTER[name]('text');
    // Exactly one opening and one closing SGR code surrounding the untouched text.
    assert.equal(stripSgr(colored), 'text');
    assert.equal((colored.match(SGR_PATTERN) || []).length, 2);
    const [open, close] = colored.split('text');
    assert.notEqual(open, close, `${name} must close with a distinct reset code`);

    assert.equal(NO_COLOR_PAINTER[name]('text'), 'text');
    assert.equal(NO_COLOR_PAINTER[name](''), '');
    assert.equal(COLOR_PAINTER[name](''), `${open}${close}`);
  }

  // Non-string input is stringified instead of throwing.
  assert.equal(NO_COLOR_PAINTER.red(42), '42');
  assert.equal(NO_COLOR_PAINTER.bold(null), 'null');
  assert.equal(NO_COLOR_PAINTER.green(undefined), 'undefined');
  assert.equal(stripSgr(COLOR_PAINTER.red(42)), '42');
  assert.equal(COLOR_PAINTER.red(42), '\x1b[31m42\x1b[39m');
});

test('painter codes match the conventional SGR numbers', () => {
  assert.equal(COLOR_PAINTER.bold('a'), '\x1b[1ma\x1b[22m');
  assert.equal(COLOR_PAINTER.red('a'), '\x1b[31ma\x1b[39m');
  assert.equal(COLOR_PAINTER.green('a'), '\x1b[32ma\x1b[39m');
  assert.equal(COLOR_PAINTER.yellow('a'), '\x1b[33ma\x1b[39m');
  assert.equal(COLOR_PAINTER.gray('a'), '\x1b[90ma\x1b[39m');
});

test('supportsColor: NO_COLOR wins over FORCE_COLOR and TTY whenever the variable is present', () => {
  // Presence of NO_COLOR disables color regardless of value, including an empty string.
  assert.equal(supportsColor({ NO_COLOR: '' }, tty), false);
  assert.equal(supportsColor({ NO_COLOR: '' }, pipe), false);
  assert.equal(supportsColor({ NO_COLOR: '0' }, tty), false);
  assert.equal(supportsColor({ NO_COLOR: 'false', FORCE_COLOR: '1' }, tty), false);
  // An empty NO_COLOR still takes precedence over an explicit FORCE_COLOR=1.
  assert.equal(supportsColor({ NO_COLOR: '', FORCE_COLOR: '1' }, pipe), false);
  assert.equal(supportsColor({ NO_COLOR: '', FORCE_COLOR: '1', TERM: 'xterm-256color' }, tty), false);
});

test('supportsColor: FORCE_COLOR values are trimmed, case-insensitive, and beat TERM=dumb', () => {
  for (const forced of ['1', '2', '3', 'true', 'TRUE', 'True', ' 1 ', '\t1\n']) {
    assert.equal(supportsColor({ FORCE_COLOR: forced }, pipe), true, `FORCE_COLOR=${JSON.stringify(forced)} should force color`);
  }
  for (const unforced of ['', '0', 'false', 'FALSE', '  ', '0\r\n']) {
    assert.equal(supportsColor({ FORCE_COLOR: unforced }, pipe), false, `FORCE_COLOR=${JSON.stringify(unforced)} should not force color`);
  }

  // An explicit FORCE_COLOR=1 wins over TERM=dumb and over a non-TTY stream.
  assert.equal(supportsColor({ FORCE_COLOR: '1', TERM: 'dumb' }, pipe), true);
  assert.equal(supportsColor({ FORCE_COLOR: '1' }, { isTTY: false }), true);
  assert.equal(supportsColor({ FORCE_COLOR: '1' }, { isTTY: undefined }), true);
  // An explicit FORCE_COLOR=0 wins over a TTY.
  assert.equal(supportsColor({ FORCE_COLOR: '0' }, tty), false);
  assert.equal(supportsColor({ FORCE_COLOR: 'false' }, tty), false);
});

test('supportsColor: without NO_COLOR/FORCE_COLOR, TERM=dumb then stream TTY decide', () => {
  assert.equal(supportsColor({ TERM: 'dumb' }, tty), false);
  assert.equal(supportsColor({ TERM: 'DUMB' }, tty), true, 'TERM matching is exact and case-sensitive');
  assert.equal(supportsColor({ TERM: 'dumb-color' }, tty), true);
  assert.equal(supportsColor({ TERM: 'xterm-256color' }, tty), true);
  assert.equal(supportsColor({ TERM: 'xterm-256color' }, pipe), false);

  assert.equal(supportsColor({}, tty), true);
  assert.equal(supportsColor({}, pipe), false);
  assert.equal(supportsColor({}, {}), false);
  assert.equal(supportsColor({}, { isTTY: 1 }), true, 'truthy isTTY is accepted');
  // A null env skips every environment check and falls back to the stream.
  assert.equal(supportsColor(null, tty), true);
  assert.equal(supportsColor(null, pipe), false);
  // A missing stream can never be a TTY.
  assert.equal(supportsColor({}, null), false);
  assert.equal(supportsColor({}, undefined), false);
});

test('supportsColor: an omitted env reads the real process.env', (t) => {
  // This is the only code path that consults the ambient environment, so the
  // relevant variables are controlled explicitly and restored afterwards.
  const keys = ['NO_COLOR', 'FORCE_COLOR', 'TERM'];
  const saved = new Map();
  for (const key of keys) {
    saved.set(key, Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined);
    delete process.env[key];
  }
  t.after(() => {
    for (const [key, value] of saved.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  assert.equal(supportsColor(undefined, tty), true);
  assert.equal(supportsColor(undefined, pipe), false);

  process.env.TERM = 'dumb';
  assert.equal(supportsColor(undefined, tty), false);

  process.env.FORCE_COLOR = '1';
  assert.equal(supportsColor(undefined, pipe), true);

  process.env.NO_COLOR = '';
  assert.equal(supportsColor(undefined, tty), false);
});

test('createPainter honors an explicit color flag before consulting env and stream', () => {
  assert.equal(createPainter({ color: true }), COLOR_PAINTER);
  assert.equal(createPainter({ color: false }), NO_COLOR_PAINTER);
  // Explicit color beats NO_COLOR, TERM=dumb, and a non-TTY stream.
  assert.equal(createPainter({ color: true, env: { NO_COLOR: '1', TERM: 'dumb' }, stream: pipe }), COLOR_PAINTER);
  // Explicit no-color beats FORCE_COLOR and a TTY stream.
  assert.equal(createPainter({ color: false, env: { FORCE_COLOR: '1' }, stream: tty }), NO_COLOR_PAINTER);
  // Unknown/non-boolean color values fall through to detection.
  assert.equal(createPainter({ color: 'yes', env: { FORCE_COLOR: '1' }, stream: pipe }), COLOR_PAINTER);
  assert.equal(createPainter({ color: null, env: {}, stream: pipe }), NO_COLOR_PAINTER);

  assert.equal(createPainter({ env: { FORCE_COLOR: '1' }, stream: pipe }), COLOR_PAINTER);
  assert.equal(createPainter({ env: { NO_COLOR: '' , FORCE_COLOR: '1' }, stream: tty }), NO_COLOR_PAINTER);
  assert.equal(createPainter({ env: {}, stream: tty }), COLOR_PAINTER);
  assert.equal(createPainter({ env: {}, stream: pipe }), NO_COLOR_PAINTER);
  assert.equal(createPainter({ env: { TERM: 'dumb' }, stream: tty }), NO_COLOR_PAINTER);
  // Only the two painters are ever returned.
  assert.equal([COLOR_PAINTER, NO_COLOR_PAINTER].includes(createPainter({})), true);
  assert.equal([COLOR_PAINTER, NO_COLOR_PAINTER].includes(createPainter()), true);
  assert.equal([COLOR_PAINTER, NO_COLOR_PAINTER].includes(createPainter(undefined)), true);
});
