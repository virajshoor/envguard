const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runCli } = require('../lib/cli');

const SGR_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

function stripSgr(text) {
  return text.replace(SGR_PATTERN, '');
}

// A minimal writable stream whose TTY status is injected by the test.
function makeSink(isTTY) {
  const chunks = [];
  return {
    isTTY,
    write(text) {
      chunks.push(text);
    },
    text() {
      return chunks.join('');
    }
  };
}

function exec(argv, options = {}) {
  const stdout = options.stdout === undefined ? makeSink(false) : options.stdout;
  const stderr = options.stderr === undefined ? makeSink(false) : options.stderr;
  // Every call injects an explicit env so assertions never depend on the
  // ambient NO_COLOR / FORCE_COLOR / TERM of the machine running the tests.
  const code = runCli(argv, {
    stdout,
    stderr,
    cwd: options.cwd || process.cwd(),
    env: options.env === undefined ? {} : options.env
  });
  return { code, stdout: stdout.text(), stderr: stderr.text() };
}

function createProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envguard-cli-color-'));
  const write = (name, content) => {
    const filePath = path.join(dir, name);
    fs.writeFileSync(filePath, content, 'utf8');
    return filePath;
  };
  return {
    dir,
    envPath: write('.env', 'PORT=3000\nOLD_KEY=legacy\n'),
    badEnvPath: write('.env.bad', 'PORT=banana\n'),
    brokenEnvPath: write('.env.broken', 'NOT_AN_ASSIGNMENT\n'),
    schemaPath: write('.env.schema', 'PORT:port:required:Port\nOLD_KEY:string:optional:Old::deprecated=Remove me\n'),
    badSchemaPath: write('.env.bad.schema', 'PORT:port:optional:Port:default=banana\n'),
    missingEnv: path.join(dir, 'missing.env'),
    missingSchema: path.join(dir, 'missing.schema')
  };
}

function disposeProject(project) {
  fs.rmSync(project.dir, { recursive: true, force: true });
}

test('injected stream isTTY enables color per stream, and pipes stay plain without FORCE_COLOR', (t) => {
  const project = createProject();
  t.after(() => disposeProject(project));
  const argv = ['check', '--env', project.envPath, '--schema', project.schemaPath];

  const pipe = exec(argv, { stdout: makeSink(false) });
  const tty = exec(argv, { stdout: makeSink(true) });
  assert.equal(pipe.code, 0);
  assert.equal(tty.code, 0);
  assert.equal(pipe.stdout.includes('\x1b'), false, 'non-TTY stdout must stay plain');
  assert.equal(SGR_PATTERN.test(tty.stdout), true, 'TTY stdout must be colored');
  assert.equal(stripSgr(tty.stdout), pipe.stdout, 'color must not change the rendered text');

  // Color detection is per stream: errors on a TTY stderr are colored while the same
  // message on a piped stderr is plain, regardless of what stdout looks like.
  const unknown = ['chekc'];
  const pipedError = exec(unknown, { stdout: makeSink(true), stderr: makeSink(false) });
  const ttyError = exec(unknown, { stdout: makeSink(false), stderr: makeSink(true) });
  assert.equal(pipedError.stderr.includes('\x1b'), false);
  assert.equal(SGR_PATTERN.test(ttyError.stderr), true);
  assert.equal(stripSgr(ttyError.stderr), pipedError.stderr);
  assert.equal(ttyError.stdout, '');

  // The reporter receives the injected stdout stream for table and summary rendering.
  const failing = ['check', '--env', project.badEnvPath, '--schema', project.schemaPath, '--quiet'];
  const quietPipe = exec(failing, { stdout: makeSink(false) });
  const quietTty = exec(failing, { stdout: makeSink(true) });
  assert.equal(quietPipe.stdout.includes('\x1b'), false);
  assert.equal(SGR_PATTERN.test(quietTty.stdout), true);
  assert.equal(stripSgr(quietTty.stdout), quietPipe.stdout);
});

test('FORCE_COLOR=1 colors non-TTY pipes, while NO_COLOR, TERM=dumb, and falsy FORCE_COLOR suppress it', (t) => {
  const project = createProject();
  t.after(() => disposeProject(project));
  const argv = ['check', '--env', project.envPath, '--schema', project.schemaPath];
  const colored = (result) => SGR_PATTERN.test(result.stdout) || SGR_PATTERN.test(result.stderr);

  const forced = exec(argv, { env: { FORCE_COLOR: '1' } });
  assert.equal(colored(forced), true);
  assert.equal(stripSgr(forced.stdout), exec(argv).stdout);

  assert.equal(colored(exec(argv, { env: { FORCE_COLOR: '0' } })), false);
  assert.equal(colored(exec(argv, { env: { FORCE_COLOR: 'false' } })), false);
  assert.equal(colored(exec(argv, { env: { FORCE_COLOR: ' TRUE ' } })), true);

  // NO_COLOR is honored even when set to an empty string, and it outranks FORCE_COLOR.
  assert.equal(colored(exec(argv, { env: { NO_COLOR: '', FORCE_COLOR: '1' } })), false);
  assert.equal(colored(exec(argv, { env: { NO_COLOR: '1', FORCE_COLOR: '1' } })), false);
  assert.equal(colored(exec(argv, { env: { NO_COLOR: '' }, stdout: makeSink(true) })), false);

  // TERM=dumb disables color on a TTY, but FORCE_COLOR still wins over it.
  assert.equal(colored(exec(argv, { env: { TERM: 'dumb' }, stdout: makeSink(true) })), false);
  assert.equal(colored(exec(argv, { env: { TERM: 'dumb', FORCE_COLOR: '1' } })), true);

  // A real terminal without any overrides is colored; a pipe without overrides is not.
  assert.equal(colored(exec(argv, { env: {}, stdout: makeSink(true) })), true);
  assert.equal(colored(exec(argv, { env: { TERM: 'xterm-256color' } })), false);
});

test('global --no-color strips ANSI from every command, error path, and help text even under FORCE_COLOR=1 with TTY streams', (t) => {
  const project = createProject();
  t.after(() => disposeProject(project));
  const env = { FORCE_COLOR: '1', TERM: 'xterm-256color' };
  // Each init case gets one fixed target so both runs print the same path; anything the
  // colored run creates is removed before the --no-color run.
  const initTarget = (index) => path.join(project.dir, `init-${index}.schema`);

  const check = (...extra) => ['check', '--env', project.envPath, '--schema', project.schemaPath, ...extra];
  const cases = [
    { name: 'check (table)', argv: check(), status: 0, colored: true },
    { name: 'check (failure)', argv: ['check', '--env', project.badEnvPath, '--schema', project.schemaPath], status: 1, colored: true },
    { name: 'check --quiet', argv: check('--quiet'), status: 0, colored: true },
    { name: 'check --fail-on-warnings', argv: check('--fail-on-warnings'), status: 1, colored: true },
    { name: 'check (missing env)', argv: ['check', '--env', project.missingEnv, '--schema', project.schemaPath], status: 1, colored: true },
    { name: 'check (missing schema)', argv: ['check', '--env', project.envPath, '--schema', project.missingSchema], status: 1, colored: true },
    { name: 'init', argv: ['init', '--schema', initTarget(1)], status: 0, colored: true, creates: initTarget(1) },
    { name: 'init (unknown preset)', argv: ['init', '--preset', 'nope', '--schema', initTarget(2)], status: 1, colored: true },
    { name: 'init (conflicting flags)', argv: ['init', '--preset', 'redis', '--from', project.envPath, '--schema', initTarget(3)], status: 1, colored: true },
    { name: 'init (already exists)', argv: ['init', '--schema', project.schemaPath], status: 1, colored: true },
    { name: 'diff (clean)', argv: ['diff', '--env', project.envPath, '--schema', project.schemaPath], status: 0, colored: true },
    { name: 'diff (missing env)', argv: ['diff', '--env', project.missingEnv, '--schema', project.schemaPath], status: 1, colored: true },
    { name: 'validate-schema (valid)', argv: ['validate-schema', '--schema', project.schemaPath], status: 0, colored: true },
    { name: 'validate-schema (invalid)', argv: ['validate-schema', '--schema', project.badSchemaPath], status: 1, colored: true },
    { name: 'validate-schema (missing)', argv: ['validate-schema', '--schema', project.missingSchema], status: 1, colored: true },
    { name: '--help', argv: ['--help'], status: 0, colored: true },
    { name: 'no command', argv: [], status: 0, colored: true },
    { name: 'unknown command', argv: ['chekc'], status: 1, colored: true },
    { name: 'parse failure (missing value)', argv: ['check', '--env'], noColorArgv: ['check', '--no-color', '--env'], status: 1, colored: true },
    { name: 'parse failure (unknown option)', argv: ['--bogus'], status: 1, colored: true },
    { name: 'parse failure (bad boolean value)', argv: ['check', '--strict=true'], status: 1, colored: true },
    { name: 'argument error (invalid format)', argv: ['check', '--format', 'xml'], status: 1, colored: true },
    { name: 'argument error (empty option)', argv: ['check', '--env', ''], status: 1, colored: true },
    { name: 'presets', argv: ['presets'], status: 0, colored: false }
  ];

  for (const testCase of cases) {
    const coloredRun = exec(testCase.argv, { env, stdout: makeSink(true), stderr: makeSink(true) });
    if (testCase.creates) {
      assert.equal(fs.existsSync(testCase.creates), true, `${testCase.name}: colored run creates the schema`);
      fs.rmSync(testCase.creates, { force: true });
    }
    // Appending --no-color after a dangling string option would turn the flag into that
    // option's would-be value, so cases may specify where the flag belongs.
    const plainRun = exec(testCase.noColorArgv || [...testCase.argv, '--no-color'], { env, stdout: makeSink(true), stderr: makeSink(true) });

    assert.equal(coloredRun.code, testCase.status, `${testCase.name}: exit status`);
    assert.equal(SGR_PATTERN.test(coloredRun.stdout) || SGR_PATTERN.test(coloredRun.stderr), testCase.colored,
      `${testCase.name}: expected color without --no-color`);
    // --no-color is accepted everywhere and never changes the outcome.
    assert.equal(plainRun.code, testCase.status, `${testCase.name}: exit status with --no-color`);
    assert.equal(plainRun.stdout.includes('\x1b'), false, `${testCase.name}: stdout must be free of escape codes`);
    assert.equal(plainRun.stderr.includes('\x1b'), false, `${testCase.name}: stderr must be free of escape codes`);
    // Disabling color must only remove SGR codes, never alter a single rendered character.
    assert.equal(stripSgr(coloredRun.stdout), plainRun.stdout, `${testCase.name}: stdout text`);
    assert.equal(stripSgr(coloredRun.stderr), plainRun.stderr, `${testCase.name}: stderr text`);
  }
});

test('--no-color may appear anywhere on the command line and also quiets JSON-first parse failures', (t) => {
  const project = createProject();
  t.after(() => disposeProject(project));
  const env = { FORCE_COLOR: '1' };
  const base = ['check', '--env', project.envPath, '--schema', project.schemaPath];

  for (const [argv, status] of [
    [['--no-color', ...base], 0],
    [['check', '--no-color', '--env', project.envPath, '--schema', project.schemaPath], 0],
    [['check', '--env', project.envPath, '--no-color', '--schema', project.schemaPath], 0],
    [[...base, '--no-color'], 0],
    [['--no-color', 'chekc'], 1],
    [['chekc', '--no-color'], 1],
    [['check', '--no-color', '--env'], 1],
    [['--bogus', '--no-color'], 1]
  ]) {
    const result = exec(argv, { env, stdout: makeSink(true), stderr: makeSink(true) });
    assert.equal(result.code, status, JSON.stringify(argv));
    assert.equal(result.stdout.includes('\x1b'), false, JSON.stringify(argv));
    assert.equal(result.stderr.includes('\x1b'), false, JSON.stringify(argv));
  }
  // The same placement still works when the flag is a value-less boolean elsewhere in argv.
  assert.equal(exec(['--no-color', 'init', '--schema', path.join(project.dir, 'flag.schema')]).code, 0);

  // The same invocations are colored when the flag is absent, proving the flag is what matters.
  assert.equal(exec(['chekc'], { env, stderr: makeSink(true) }).stderr.includes('\x1b'), true);
  assert.equal(exec(['check', '--env'], { env, stderr: makeSink(true) }).stderr.includes('\x1b'), true);

  // Help prints the flag, and a colored help text differs from the plain one only by SGR codes.
  const plainHelp = exec(['--help', '--no-color'], { env, stdout: makeSink(true) }).stdout;
  const coloredHelp = exec(['--help'], { env, stdout: makeSink(true) }).stdout;
  assert.match(plainHelp, /--no-color +Disable ANSI color output/);
  assert.equal(plainHelp.includes('\x1b'), false);
  assert.equal(SGR_PATTERN.test(coloredHelp), true);
  assert.equal(stripSgr(coloredHelp), plainHelp);

  // A parse failure requested as JSON emits a single JSON envelope on stdout and no help text.
  const jsonFailure = exec(['check', '--format', 'json', '--no-color', '--bogus'], { env, stdout: makeSink(true), stderr: makeSink(true) });
  assert.equal(jsonFailure.code, 1);
  assert.equal(jsonFailure.stderr, '');
  assert.equal(JSON.parse(jsonFailure.stdout).error.code, 'INVALID_ARGUMENTS');
  assert.match(JSON.parse(jsonFailure.stdout).error.message, /^Invalid arguments: .*'--bogus'/);

  // The JSON request is detected from raw argv even though parsing itself failed.
  for (const argv of [
    ['check', '--format=json', '--no-color', '--env'],
    ['check', '--json', '--no-color', '--env'],
    ['check', '--no-color', '--format', 'json', '--env']
  ]) {
    const shorthandFailure = exec(argv, { env, stdout: makeSink(true), stderr: makeSink(true) });
    assert.equal(shorthandFailure.code, 1);
    assert.equal(JSON.parse(shorthandFailure.stdout).error.code, 'INVALID_ARGUMENTS', JSON.stringify(argv));
    assert.equal(shorthandFailure.stderr, '', JSON.stringify(argv));
  }
});

test('JSON output never contains escape codes when color is forced, and CI formats keep their machine lines plain', (t) => {
  const project = createProject();
  t.after(() => disposeProject(project));
  const env = { FORCE_COLOR: '1' };
  const check = (...extra) => ['check', '--env', project.badEnvPath, '--schema', project.schemaPath, ...extra];
  const initSchema = path.join(project.dir, 'init.schema');

  const jsonRuns = [
    exec(check('--json'), { env, stdout: makeSink(true) }),
    exec(check('--format=json'), { env, stdout: makeSink(true) }),
    exec(check('--format', 'json'), { env, stdout: makeSink(true) }),
    exec(['presets', '--json'], { env, stdout: makeSink(true) }),
    exec(['diff', '--env', project.envPath, '--schema', project.schemaPath, '--json'], { env, stdout: makeSink(true) }),
    exec(['init', '--schema', initSchema, '--json'], { env, stdout: makeSink(true) }),
    exec(['validate-schema', '--schema', project.badSchemaPath, '--json'], { env, stdout: makeSink(true) }),
    exec(['check', '--env', project.missingEnv, '--schema', project.schemaPath, '--json'], { env, stdout: makeSink(true) })
  ];
  for (const run of jsonRuns) {
    assert.equal(run.stdout.includes('\x1b'), false);
    assert.equal(typeof JSON.parse(run.stdout), 'object');
    assert.equal(run.stderr, '');
  }
  assert.equal(JSON.parse(jsonRuns[0].stdout).summary.failed, 1);
  assert.equal(JSON.parse(jsonRuns[6].stdout).valid, false);
  assert.equal(JSON.parse(jsonRuns[7].stdout).error.code, 'ENV_FILE_NOT_FOUND');

  for (const argv of [['presets'], ['--version']]) {
    const run = exec(argv, { env, stdout: makeSink(true), stderr: makeSink(true) });
    assert.equal(run.stdout.includes('\x1b'), false, JSON.stringify(argv));
    assert.equal(run.stderr.includes('\x1b'), false, JSON.stringify(argv));
  }

  // The compact lines and the workflow-command lines are machine-oriented and never colored.
  // Only the trailing human summary follows the stdout color policy, and --no-color removes it.
  for (const [format, expectedLine] of [
    ['compact', 'FAIL PORT (port): Expected a port between 1 and 65535'],
    ['github', '::error::PORT (port) [INVALID_TYPE]: Expected a port between 1 and 65535']
  ]) {
    const colored = exec(check('--format', format), { env, stdout: makeSink(true) }).stdout;
    const plain = exec(check('--format', format, '--no-color'), { env, stdout: makeSink(true) }).stdout;
    // formatSummary starts with its own line break, so the summary is the final text line.
    const summaryText = plain.split('\n').filter((line) => line.length > 0).pop();
    const machineLines = plain.slice(0, plain.indexOf(summaryText)).split('\n').filter((line) => line.length > 0);
    assert.equal(machineLines[0], expectedLine);
    assert.match(plain.slice(plain.indexOf(summaryText)), /1\/2 checks failed\. Fix your env file before deploying\./);

    // Disabling color removes SGR codes only: the visible text is byte-for-byte identical.
    const stripped = stripSgr(colored);
    assert.equal(stripped, plain);

    // In color mode the SGR "open" code precedes the summary's leading newline, which yields
    // one line made solely of escape codes. Every other line before the summary must be plain.
    const coloredLines = colored.split('\n');
    const summaryIndex = coloredLines.findIndex((line) => line.includes(summaryText));
    assert.equal(summaryIndex >= 1, true);
    for (const line of coloredLines.slice(0, summaryIndex)) {
      const isEscapeOnly = stripSgr(line).length === 0 && SGR_PATTERN.test(line);
      assert.equal(line.includes('\x1b') && !isEscapeOnly, false, `${format}: machine lines must not be colored`);
    }
    // The human-readable summary itself follows the stdout color policy.
    assert.equal(SGR_PATTERN.test(coloredLines[summaryIndex]), true, `${format}: summary is colored on a forced-color stream`);
    assert.equal(plain.includes('\x1b'), false);
  }
});

test('stdout accepts a function target, an array target, or a writable stream', (t) => {
  const project = createProject();
  t.after(() => disposeProject(project));
  const lines = [];
  const errors = [];

  const viaFunction = runCli(['--version'], {
    stdout: (text) => lines.push(text),
    stderr: (text) => errors.push(text),
    cwd: project.dir,
    env: {}
  });
  assert.equal(viaFunction, 0);
  assert.deepEqual(lines, [`${require('../package.json').version}\n`]);
  assert.deepEqual(errors, []);

  const arrayOut = [];
  const arrayErr = [];
  const viaArray = runCli(['chekc'], { stdout: arrayOut, stderr: arrayErr, cwd: project.dir, env: {} });
  assert.equal(viaArray, 1);
  assert.equal(arrayOut.length, 0);
  assert.match(arrayErr.join(''), /Unknown command: chekc/);

  // A stream that does not end lines with a newline still receives exactly one trailing newline.
  const noNewline = [];
  runCli(['--version'], { stdout: noNewline, cwd: project.dir, env: {} });
  assert.equal(noNewline.length, 1);
});

test('init human output sanitizes control characters in the created schema path', (t) => {
  const project = createProject();
  t.after(() => disposeProject(project));
  const dir = project.dir;
  const env = { FORCE_COLOR: '1' };

  // A path that cannot be written surfaces through the error path on every platform.
  const unwritable = path.join(dir, 'missing-dir', 'evil\x1b[2J\r.schema');
  const failed = exec(['init', '--schema', unwritable], { env, stdout: makeSink(true), stderr: makeSink(true) });
  assert.equal(failed.code, 1);
  assert.equal(failed.stdout, '');
  // The message itself is still colored; only the path is sanitized: the CSI
  // sequence is removed outright and the carriage return is rendered as visible text.
  assert.equal(SGR_PATTERN.test(failed.stderr), true);
  assert.equal(failed.stderr.replace(SGR_PATTERN, '').includes('\x1b'), false, 'no raw escape code may reach the terminal');
  assert.equal(failed.stderr.includes('\r'), false);
  assert.match(stripSgr(failed.stderr), /^Could not create schema: .*missing-dir[\\/]evil\\r\.schema'\n$/);

  // The unknown-preset message is sanitized the same way, without breaking the suggestion.
  const preset = exec(['init', '--preset', 'red\x07is', '--schema', path.join(dir, 'preset.schema')], { env, stderr: makeSink(true) });
  assert.equal(preset.code, 1);
  assert.equal(SGR_PATTERN.test(preset.stderr), true);
  assert.equal(preset.stderr.includes('\x07'), false);
  assert.match(stripSgr(preset.stderr), /^Unknown preset: red\\x07is\nDid you mean "redis"\?\nAvailable presets: /);
  assert.equal(fs.existsSync(path.join(dir, 'preset.schema')), false);

  if (process.platform === 'win32') {
    return; // Windows file names cannot contain control characters.
  }

  const createdPath = path.join(dir, 'evil\x1b[2J\r.schema');
  const created = exec(['init', '--schema', createdPath], { env, stdout: makeSink(true), stderr: makeSink(true) });
  assert.equal(created.code, 0);
  assert.equal(created.stderr, '');
  assert.equal(SGR_PATTERN.test(created.stdout), true, 'the "Created" label is still colored');
  assert.equal(stripSgr(created.stdout), `Created ${path.join(dir, 'evil\\r.schema')}\n`);
  assert.equal(created.stdout.includes('\x1b[2J'), false);
  assert.equal(created.stdout.includes('\r'), false);
  assert.equal(fs.readFileSync(createdPath, 'utf8').includes('NODE_ENV:enum('), true);

  // JSON output keeps the real path, with control characters escaped by JSON.stringify.
  const jsonPath = path.join(dir, 'json\x1b[0m.schema');
  const jsonRun = exec(['init', '--schema', jsonPath, '--json'], { env, stdout: makeSink(true) });
  assert.equal(jsonRun.code, 0);
  assert.equal(jsonRun.stdout.includes('\x1b'), false);
  assert.equal(JSON.parse(jsonRun.stdout).path, jsonPath);
  assert.equal(fs.existsSync(jsonPath), true);
});

test('--debug with an injected env mirrors DEBUG variables onto process.env and restores them afterwards', (t) => {
  const project = createProject();
  const savedDebug = process.env.DEBUG;
  const savedEnvguardDebug = process.env.ENVGUARD_DEBUG;
  const logged = [];
  const originalError = console.error;
  t.after(() => {
    console.error = originalError;
    if (savedDebug === undefined) {
      delete process.env.DEBUG;
    } else {
      process.env.DEBUG = savedDebug;
    }
    if (savedEnvguardDebug === undefined) {
      delete process.env.ENVGUARD_DEBUG;
    } else {
      process.env.ENVGUARD_DEBUG = savedEnvguardDebug;
    }
    disposeProject(project);
  });
  console.error = (value) => logged.push(String(value));

  fs.writeFileSync(project.envPath, 'DATABASE_URL=not-a-url\n', 'utf8');
  fs.writeFileSync(project.schemaPath, 'DATABASE_URL:url:required:Database URL\n', 'utf8');
  const argv = ['check', '--env', project.envPath, '--schema', project.schemaPath];
  const urlErrorLogged = () => logged.some((line) => /\[envguard:debug\] url: TypeError: Invalid URL/.test(line));

  // An injected env without debug variables silences diagnostics even if the real
  // process.env would otherwise enable them...
  process.env.ENVGUARD_DEBUG = '1';
  process.env.DEBUG = '1';
  const silent = exec(argv);
  assert.equal(silent.code, 1);
  assert.equal(logged.length, 0);

  // ...and injected debug variables are copied onto process.env only for the duration of the run.
  const debugViaDebug = exec(argv, { env: { DEBUG: '1' } });
  assert.equal(debugViaDebug.code, 1);
  assert.equal(urlErrorLogged(), true);
  assert.equal(process.env.ENVGUARD_DEBUG, '1');
  assert.equal(process.env.DEBUG, '1');

  logged.length = 0;
  process.env.ENVGUARD_DEBUG = '0';
  process.env.DEBUG = '';
  const debugViaEnvguard = exec(argv, { env: { ENVGUARD_DEBUG: 'yes', DEBUG: '' } });
  assert.equal(debugViaEnvguard.code, 1);
  assert.equal(urlErrorLogged(), true);
  assert.equal(process.env.ENVGUARD_DEBUG, '0');
  assert.equal(process.env.DEBUG, '');

  // --debug forces diagnostics on and the previous value is restored afterwards.
  logged.length = 0;
  const forced = exec([...argv, '--debug'], { env: { ENVGUARD_DEBUG: '0' } });
  assert.equal(forced.code, 1);
  assert.equal(urlErrorLogged(), true);
  assert.equal(process.env.ENVGUARD_DEBUG, '0');
});
