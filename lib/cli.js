const { closestMatch, levenshteinDistance } = require('./match');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { COLOR_PAINTER, NO_COLOR_PAINTER, supportsColor, createPainter } = require('./ansi');
const { parseEnvFile, parseEnvFiles, parseSchemaFile, readProcessEnv } = require('./parser');
const validator = require('./validator');
const {
  summarizeResults,
  formatJson,
  formatJsonError,
  formatResults,
  formatSummary,
  formatCompact,
  formatGithubAnnotations,
  formatSarif,
  sanitizeTerminalText
} = require('./reporter');
const {
  starterSchema,
  schemaFromEnv,
  generateTypes,
  generateExample,
  generateDocs
} = require('./generator');
const { presetNames, describePresets, schemaFromPreset } = require('./presets');
const { secretWarnings } = require('./secrets');

const hasOwn = Object.prototype.hasOwnProperty;
const DEFAULT_ENV_FILE = '.env';
const DEFAULT_SCHEMA_FILE = '.env.schema';
const COMMANDS = ['check', 'fix', 'init', 'presets', 'validate-schema', 'diff', 'types', 'example', 'docs'];
const COMMAND_SET = new Set(COMMANDS);
const FORMATS = ['table', 'json', 'compact', 'github', 'sarif'];
const FORMAT_SET = new Set(FORMATS);
const STRING_OPTIONS = ['env', 'schema', 'against', 'from', 'preset', 'format', 'out', 'name', 'title'];

const GLOBAL_FLAGS = new Set(['help', 'version', 'debug', 'no-color']);
const COMMAND_FLAGS = {
  fix: new Set([...GLOBAL_FLAGS, 'env', 'schema', 'yes']),
  check: new Set([...GLOBAL_FLAGS, 'watch', 'env', 'schema', 'strict', 'secrets', 'json', 'format', 'quiet', 'fail-on-warnings', 'process-env']),
  init: new Set([...GLOBAL_FLAGS, 'schema', 'from', 'preset', 'force', 'json', 'optional']),
  presets: new Set([...GLOBAL_FLAGS, 'json']),
  'validate-schema': new Set([...GLOBAL_FLAGS, 'schema', 'json']),
  diff: new Set([...GLOBAL_FLAGS, 'against', 'env', 'schema', 'json', 'process-env']),
  types: new Set([...GLOBAL_FLAGS, 'schema', 'out', 'name', 'no-process-env', 'force', 'json']),
  example: new Set([...GLOBAL_FLAGS, 'schema', 'out', 'force', 'json']),
  docs: new Set([...GLOBAL_FLAGS, 'schema', 'out', 'title', 'force', 'json'])
};

function writeTo(target, text) {
  const output = typeof text === 'string' ? text : String(text);
  if (typeof target === 'function') {
    target(output);
    return;
  }
  if (Array.isArray(target)) {
    target.push(output);
    return;
  }
  target.write(output);
}

function normalizeIo(io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  return {
    stdin: io.stdin || process.stdin,
    stdout,
    stderr,
    cwd: io.cwd || process.cwd(),
    env: io.env || process.env,
    printStdout(text) {
      writeTo(stdout, text.endsWith('\n') ? text : `${text}\n`);
    },
    printStderr(text) {
      writeTo(stderr, text.endsWith('\n') ? text : `${text}\n`);
    }
  };
}

function packageVersion() {
  return require('../package.json').version;
}

function buildHelp(painter = createPainter()) {
  const names = presetNames().join(', ');
  return `
${painter.bold('envguard')} validates .env files against a typed .env.schema file.

${painter.bold('Usage')}
  envguard check [--env .env.production] [--schema .env.schema] [options]
  envguard check --process-env --strict --secrets --json
  envguard fix [--env .env] [--schema .env.schema] [--yes]
  envguard init [--schema .env.schema] [--from .env] [--force]
  envguard init --preset nextjs [--json]
  envguard presets [--json]
  envguard validate-schema [--schema .env.schema] [--json]
  envguard diff --env .env --against .env.example [--json]
  envguard diff [--env .env] [--schema .env.schema] [--json]
  envguard types [--schema .env.schema] [--out env.d.ts] [--force]
  envguard example [--schema .env.schema] [--out .env.example] [--force]
  envguard docs [--schema .env.schema] [--out ENV.md] [--force]

${painter.bold('Commands')}
  check           Validate an env file or process environment
  fix             Append missing required or defaulted keys
  init            Create a starter schema
  presets         List available schema presets
  validate-schema Validate schema syntax and rules without an env file
  diff            Compare env and schema keys without printing values
  types           Generate TypeScript declarations from a schema
  example         Generate a sanitized .env.example from a schema
  docs            Generate Markdown environment documentation from a schema

${painter.bold('Options')}
  --env               Env file to validate or inspect (repeatable; later files override earlier files, default: .env)
  --process-env       Validate process environment variables; with --env, process values override file values
  --schema            Schema file to use or create (default: .env.schema)
  --from              Generate a starter schema from an existing env file
  --preset            Generate a schema for a common stack (${names})
  --out               Write generated types/example/docs to a file instead of stdout
  --name              TypeScript interface name for the types command (default: EnvConfig)
  --title             Markdown title for the docs command
  --no-process-env    Omit NodeJS.ProcessEnv declarations from generated types
  --force             Overwrite an existing schema or generated output file
  --optional          Generate optional rules with init --from
  --watch             Recheck when env or schema files change
  --against <file>    Compare keys against another env file
  --yes               Append without prompting (fix)
  --strict            Fail when env contains keys missing from the schema
  --secrets           Run local secret hygiene checks and print warnings
  --json              Print machine-readable JSON (same as --format json)
  --format            Output format for check: table, json, compact, github, sarif
  --quiet, -q         Show only failures and warnings in human-readable output
  --fail-on-warnings  Exit non-zero when warnings are present
  --no-color          Disable ANSI color output
  --debug             Print redacted internal parse errors to stderr
  --version, -v       Print the envguard version
  --help, -h          Show this help
`;
}
function argumentError(message, exitCode) {
  const error = new Error(message);
  error.code = 'INVALID_ARGUMENTS';
  if (Number.isInteger(exitCode)) {
    error.exitCode = exitCode;
  }
  return error;
}

function wantsJsonOutput(argv, values = {}) {
  if (values.json === true || values.format === 'json') {
    return true;
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json' || arg === '--format=json') {
      return true;
    }
    if (arg === '--format' && argv[index + 1] === 'json') {
      return true;
    }
  }
  return false;
}

function wantsNoColor(argv, values = {}) {
  if (values['no-color'] === true) {
    return true;
  }
  return argv.includes('--no-color');
}

function stderrPainter(io, noColor = false) {
  if (noColor) {
    return NO_COLOR_PAINTER;
  }
  return supportsColor(io.env, io.stderr) ? COLOR_PAINTER : NO_COLOR_PAINTER;
}

function stdoutPainter(io, noColor = false) {
  if (noColor) {
    return NO_COLOR_PAINTER;
  }
  return supportsColor(io.env, io.stdout) ? COLOR_PAINTER : NO_COLOR_PAINTER;
}

function emitError(io, error, code, useJson, humanPrefix, noColor = false) {
  const err = error instanceof Error ? error : new Error(String(error));
  const errorCode = code || err.code || 'ENVGUARD_ERROR';

  if (useJson) {
    io.printStdout(formatJsonError(err, errorCode));
    return 1;
  }

  const rawMessage = humanPrefix ? `${humanPrefix}: ${err.message}` : err.message;
  io.printStderr(stderrPainter(io, noColor).red(sanitizeTerminalText(rawMessage)));
  return 1;
}

function resolveFile(cwd, filePath) {
  return path.resolve(cwd, filePath);
}

function assertNoEmptyOption(name, value) {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      if (value[index] === '') {
        throw argumentError(`Option --${name} cannot be empty.`);
      }
    }
    return;
  }

  if (value === '') {
    throw argumentError(`Option --${name} cannot be empty.`);
  }
}

function assertCommandFlags(command, values) {
  const allowed = COMMAND_FLAGS[command];
  Object.keys(values).forEach((name) => {
    if (values[name] !== undefined && !allowed.has(name)) {
      throw argumentError(`Option --${name} is not supported by the "${command}" command.`);
    }
  });
}

function assertNoExtraPositionals(command, positionals) {
  if (positionals.length <= 1) {
    return;
  }

  const extra = positionals[1];
  const hint = command === 'check' || command === 'diff'
    ? 'Use --env to specify an env file path.'
    : 'Pass options with explicit --flags.';
  throw argumentError(`Unexpected positional argument "${extra}". ${hint}`);
}

function validateFormat(value) {
  if (value !== undefined && !FORMAT_SET.has(value)) {
    throw argumentError(`Invalid --format "${value}". Expected one of: ${FORMATS.join(', ')}.`);
  }
}

function validateStringOptions(values, names) {
  names.forEach((name) => assertNoEmptyOption(name, values[name]));
}

function booleanValue(value) {
  return value === true;
}

function outputJsonSuccess(payload) {
  return JSON.stringify(payload, null, 2);
}

function reporterColor(args) {
  return booleanValue(args['no-color']) ? false : undefined;
}

function withDebugEnvironment(io, args, callback) {
  const customEnv = io.env !== process.env;
  if (!customEnv && args.debug !== true) {
    return callback();
  }
  const hadDebug = hasOwn.call(process.env, 'DEBUG');
  const origDebug = process.env.DEBUG;
  const hadEnvguardDebug = hasOwn.call(process.env, 'ENVGUARD_DEBUG');
  const origEnvguardDebug = process.env.ENVGUARD_DEBUG;

  if (customEnv) {
    if (hasOwn.call(io.env, 'DEBUG')) {
      process.env.DEBUG = io.env.DEBUG;
    } else {
      delete process.env.DEBUG;
    }
    if (hasOwn.call(io.env, 'ENVGUARD_DEBUG')) {
      process.env.ENVGUARD_DEBUG = io.env.ENVGUARD_DEBUG;
    } else {
      delete process.env.ENVGUARD_DEBUG;
    }
  }

  if (args.debug === true) {
    process.env.ENVGUARD_DEBUG = '1';
  }

  try {
    return callback();
  } finally {
    if (hadDebug) {
      process.env.DEBUG = origDebug;
    } else {
      delete process.env.DEBUG;
    }
    if (hadEnvguardDebug) {
      process.env.ENVGUARD_DEBUG = origEnvguardDebug;
    } else {
      delete process.env.ENVGUARD_DEBUG;
    }
  }
}

function missingFileError(label, filePath) {
  const error = new Error(`${label} not found: ${filePath}`);
  error.code = label === 'Env file' ? 'ENV_FILE_NOT_FOUND' : 'SCHEMA_FILE_NOT_FOUND';
  return error;
}

function appendSecretWarnings(results, env, schema) {
  for (const warning of secretWarnings(env, { schema })) {
    results.push(warning);
  }
}

function parseEnvWithContext(envPaths) {
  const filePaths = (Array.isArray(envPaths) ? envPaths : [envPaths]).map((filePath) => String(filePath));
  try {
    if (typeof parseEnvFiles === 'function') {
      return parseEnvFiles(filePaths);
    }

    let merged = Object.create(null);
    for (let index = 0; index < filePaths.length; index += 1) {
      const parsed = parseEnvFile(filePaths[index]);
      merged = Object.assign(merged, parsed);
    }
    return merged;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw missingFileError('Env file', error.filePath || filePaths[0]);
    }
    if (!error.code) {
      error.code = 'ENV_PARSE_ERROR';
    }
    throw error;
  }
}

function processEnvMap(sourceEnv) {
  if (typeof readProcessEnv === 'function') {
    return readProcessEnv(sourceEnv);
  }

  const env = Object.create(null);
  const source = sourceEnv && typeof sourceEnv === 'object' ? sourceEnv : {};
  for (const key of Object.keys(source)) {
    if (typeof source[key] === 'string') {
      env[key] = source[key];
    }
  }
  return env;
}

function envInputPaths(args, io) {
  const explicit = args.env !== undefined;
  const useProcessEnv = booleanValue(args['process-env']);
  const rawPaths = explicit
    ? (Array.isArray(args.env) ? args.env : [args.env])
    : [DEFAULT_ENV_FILE];
  const filePaths = rawPaths.map((filePath) => resolveFile(io.cwd, filePath));
  return {
    explicit,
    filePaths,
    primaryPath: !explicit && useProcessEnv ? 'process.env' : filePaths[filePaths.length - 1]
  };
}

function loadEnvInput(args, io, input) {
  const useProcessEnv = booleanValue(args['process-env']);
  let fileEnv = null;
  if (input.explicit || !useProcessEnv) {
    fileEnv = parseEnvWithContext(input.filePaths);
  }

  if (!useProcessEnv) {
    return fileEnv;
  }

  const processEnv = processEnvMap(io.env);
  if (!fileEnv) {
    return processEnv;
  }
  return Object.assign(fileEnv, processEnv);
}
function parseSchemaWithContext(schemaPath, options) {
  try {
    return parseSchemaFile(schemaPath, options);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw missingFileError('Schema file', schemaPath);
    }
    if (!error.code) {
      error.code = 'SCHEMA_PARSE_ERROR';
    }
    throw error;
  }
}

function runCheck(args, io, onInclude) {
  const envInput = envInputPaths(args, io);
  const envPath = envInput.primaryPath;
  const schemaPath = resolveFile(io.cwd, args.schema || DEFAULT_SCHEMA_FILE);
  const useJson = wantsJsonOutput([], args);
  const noColor = booleanValue(args['no-color']);

  let env;
  try {
    env = loadEnvInput(args, io, envInput);
  } catch (error) {
    if (error && error.code === 'ENV_FILE_NOT_FOUND') {
      return emitError(io, error, error.code, useJson, undefined, noColor);
    }
    return emitError(io, error, error.code || 'VALIDATION_FAILED', useJson, useJson ? undefined : 'Validation failed', noColor);
  }

  let schema;
  try {
    schema = parseSchemaWithContext(schemaPath, { onInclude });
  } catch (error) {
    if (error && error.code === 'SCHEMA_FILE_NOT_FOUND') {
      const exitCode = emitError(io, error, error.code, useJson, undefined, noColor);
      if (!useJson) {
        io.printStderr(stderrPainter(io, noColor).gray('Run `envguard init` to create a starter schema.'));
      }
      return exitCode;
    }
    return emitError(io, error, error.code || 'VALIDATION_FAILED', useJson, useJson ? undefined : 'Validation failed', noColor);
  }

  try {
    const validateOptions = {
      strict: booleanValue(args.strict),
      warnEmptySchema: true,
      includeValues: false
    };
    const results = validator.validate(env, schema, validateOptions);

    if (booleanValue(args.secrets)) {
      appendSecretWarnings(results, env, schema);
    }

    const failOnWarnings = booleanValue(args['fail-on-warnings']);
    const summary = summarizeResults(results, { failOnWarnings });
    const format = args.format || (booleanValue(args.json) ? 'json' : 'table');

    if (format === 'sarif') {
      io.printStdout(formatSarif(results, { envPath, schemaPath, failOnWarnings }));
    } else if (format === 'json') {
      io.printStdout(formatJson(results, { failOnWarnings }));
    } else {
      const color = reporterColor(args);
      const summaryOptions = { color, env: io.env, stream: io.stdout, failOnWarnings };
      if (format === 'compact') {
        io.printStdout(formatCompact(results, { quiet: booleanValue(args.quiet), env: io.env }));
      } else if (format === 'github') {
        const annotations = formatGithubAnnotations(results, { env: io.env });
        if (annotations) {
          io.printStdout(annotations);
        }
      } else {
        io.printStdout(formatResults(results, {
          quiet: booleanValue(args.quiet),
          color,
          env: io.env,
          stream: io.stdout
        }));
      }
      io.printStdout(formatSummary(results, summaryOptions));
    }

    return summary.valid ? 0 : 1;
  } catch (error) {
    return emitError(io, error, error.code || 'VALIDATION_FAILED', useJson, useJson ? undefined : 'Validation failed', noColor);
  }
}

function runInit(args, io) {
  const schemaPath = resolveFile(io.cwd, args.schema || DEFAULT_SCHEMA_FILE);
  const useJson = wantsJsonOutput([], args);
  const noColor = booleanValue(args['no-color']);

  if (args.from && args.preset) {
    return emitError(io, argumentError('Choose either --from or --preset, not both.'), 'INVALID_ARGUMENTS', useJson, undefined, noColor);
  }

  if (args.optional && !args.from) {
    return emitError(io, argumentError('Option --optional requires --from.'), 'INVALID_ARGUMENTS', useJson, undefined, noColor);
  }

  let content;
  let presetName;
  let fromPath;

  try {
    if (args.preset) {
      presetName = String(args.preset).trim().toLowerCase();
      content = schemaFromPreset(presetName);

      if (!content) {
        const error = new Error(`Unknown preset: ${args.preset}`);
        error.code = 'UNKNOWN_PRESET';
        if (useJson) {
          return emitError(io, error, error.code, true, undefined, noColor);
        }

        const painter = stderrPainter(io, noColor);
        io.printStderr(painter.red(`Unknown preset: ${sanitizeTerminalText(args.preset)}`));
        const suggestion = closestMatch(args.preset, presetNames());
        if (suggestion) {
          io.printStderr(painter.gray(`Did you mean "${suggestion}"?`));
        }
        io.printStderr(painter.gray(`Available presets: ${presetNames().join(', ')}`));
        return 1;
      }
    } else if (args.from) {
      fromPath = resolveFile(io.cwd, args.from);
      const env = parseEnvWithContext(fromPath);
      content = schemaFromEnv(env, { defaultRequired: !args.optional });
    } else {
      content = starterSchema();
    }
  } catch (error) {
    return emitError(io, error, error.code || 'INIT_FAILED', useJson, undefined, noColor);
  }

  try {
    fs.writeFileSync(schemaPath, content, {
      encoding: 'utf8',
      flag: args.force ? 'w' : 'wx'
    });
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      const existsError = new Error(`Schema already exists: ${schemaPath}`);
      existsError.code = 'SCHEMA_ALREADY_EXISTS';
      return emitError(io, existsError, existsError.code, useJson, undefined, noColor);
    }

    const writeError = new Error(`Could not create schema: ${error.message}`);
    writeError.code = 'SCHEMA_WRITE_FAILED';
    return emitError(io, writeError, writeError.code, useJson, undefined, noColor);
  }

  if (useJson) {
    const payload = {
      created: true,
      path: schemaPath
    };
    if (presetName) {
      payload.preset = presetName;
    }
    if (fromPath) {
      payload.from = fromPath;
    }
    io.printStdout(outputJsonSuccess(payload));
  } else {
    io.printStdout(`${stdoutPainter(io, noColor).green('Created')} ${sanitizeTerminalText(schemaPath)}`);
  }

  return 0;
}

function runPresets(args, io) {
  const items = describePresets();
  if (wantsJsonOutput([], args)) {
    io.printStdout(outputJsonSuccess({ presets: items }));
    return 0;
  }

  const lines = ['Available presets:'];
  items.forEach((preset) => {
    const keys = Array.isArray(preset.keys) && preset.keys.length > 0 ? ` (${preset.keys.length} keys)` : '';
    lines.push(`  ${preset.name} - ${preset.description || 'Starter schema preset'}${keys}`);
  });
  io.printStdout(lines.join('\n'));
  return 0;
}

function runValidateSchema(args, io) {
  const schemaPath = resolveFile(io.cwd, args.schema || DEFAULT_SCHEMA_FILE);
  const useJson = wantsJsonOutput([], args);
  const noColor = booleanValue(args['no-color']);

  try {
    const schema = parseSchemaWithContext(schemaPath);
    const issues = validator.validateSchema(schema);
    const valid = issues.length === 0;

    if (useJson) {
      io.printStdout(formatJson(issues));
      return valid ? 0 : 1;
    }

    if (!valid) {
      io.printStdout(formatResults(issues, { color: reporterColor(args), env: io.env, stream: io.stdout }));
      return 1;
    }

    io.printStdout(stdoutPainter(io, noColor).green('Schema is valid.'));
    return 0;
  } catch (error) {
    return emitError(io, error, error.code || 'SCHEMA_INVALID', useJson, useJson ? undefined : 'Schema validation failed', noColor);
  }
}

function generatedArtifact(command, args, schema) {
  if (command === 'types') {
    return generateTypes(schema, {
      interfaceName: args.name,
      includeProcessEnv: args['no-process-env'] !== true
    });
  }
  if (command === 'example') {
    return generateExample(schema);
  }
  return generateDocs(schema, { title: args.title });
}

function generationFailurePrefix(command) {
  if (command === 'types') {
    return 'Type generation failed';
  }
  if (command === 'example') {
    return 'Example generation failed';
  }
  return 'Docs generation failed';
}

function runGenerate(command, args, io) {
  const schemaPath = resolveFile(io.cwd, args.schema || DEFAULT_SCHEMA_FILE);
  const useJson = wantsJsonOutput([], args);
  const noColor = booleanValue(args['no-color']);
  const humanPrefix = generationFailurePrefix(command);

  let schema;
  try {
    schema = parseSchemaWithContext(schemaPath);
  } catch (error) {
    return emitError(io, error, error.code || 'SCHEMA_INVALID', useJson, useJson ? undefined : humanPrefix, noColor);
  }

  let content;
  try {
    content = generatedArtifact(command, args, schema);
  } catch (error) {
    return emitError(io, error, error.code || 'GENERATION_FAILED', useJson, useJson ? undefined : humanPrefix, noColor);
  }

  if (!args.out) {
    if (useJson) {
      io.printStdout(outputJsonSuccess({ ok: true, command, content }));
    } else {
      io.printStdout(content);
    }
    return 0;
  }

  const outPath = resolveFile(io.cwd, args.out);
  try {
    fs.writeFileSync(outPath, content, {
      encoding: 'utf8',
      flag: args.force ? 'w' : 'wx'
    });
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      const existsError = new Error(`Output already exists: ${outPath}`);
      existsError.code = 'OUTPUT_ALREADY_EXISTS';
      return emitError(io, existsError, existsError.code, useJson, useJson ? undefined : humanPrefix, noColor);
    }

    const writeError = new Error(`Could not write output: ${error.message}`);
    writeError.code = 'OUTPUT_WRITE_FAILED';
    return emitError(io, writeError, writeError.code, useJson, useJson ? undefined : humanPrefix, noColor);
  }

  if (useJson) {
    io.printStdout(outputJsonSuccess({ ok: true, command, path: outPath }));
  } else {
    io.printStdout(`${stdoutPainter(io, noColor).green('Created')} ${sanitizeTerminalText(outPath)}`);
  }
  return 0;
}

function runDiff(args, io) {
  const envInput = envInputPaths(args, io);
  const schemaPath = resolveFile(io.cwd, args.schema || DEFAULT_SCHEMA_FILE);
  const useJson = wantsJsonOutput([], args);
  const noColor = booleanValue(args['no-color']);

  try {
    const env = loadEnvInput(args, io, envInput);
    const schema = args.against
      ? parseEnvWithContext(resolveFile(io.cwd, args.against))
      : parseSchemaWithContext(schemaPath);
    const envKeys = Object.keys(env);
    const schemaKeys = Object.keys(schema);
    const missing = [];
    const extra = [];
    const matched = [];
    for (let index = 0; index < schemaKeys.length; index += 1) {
      const key = schemaKeys[index];
      if (!hasOwn.call(env, key)) {
        missing.push(key);
      }
    }
    for (let index = 0; index < envKeys.length; index += 1) {
      const key = envKeys[index];
      if (hasOwn.call(schema, key)) {
        matched.push(key);
      } else {
        extra.push(key);
      }
    }
    missing.sort();
    extra.sort();
    matched.sort();
    const valid = missing.length === 0 && extra.length === 0;

    if (useJson) {
      io.printStdout(outputJsonSuccess({
        valid,
        missing,
        extra,
        matched,
        summary: {
          missing: missing.length,
          extra: extra.length,
          matched: matched.length,
          envTotal: envKeys.length,
          ...(args.against ? { againstTotal: schemaKeys.length } : { schemaTotal: schemaKeys.length })
        }
      }));
    } else if (valid) {
      io.printStdout(stdoutPainter(io, noColor).green(`No differences. ${matched.length} keys matched.`));
    } else {
      const lines = new Array(missing.length + extra.length + matched.length);
      let cursor = 0;
      for (let index = 0; index < missing.length; index += 1) {
        lines[cursor] = `MISSING ${missing[index]}`;
        cursor += 1;
      }
      for (let index = 0; index < extra.length; index += 1) {
        lines[cursor] = `EXTRA ${extra[index]}`;
        cursor += 1;
      }
      for (let index = 0; index < matched.length; index += 1) {
        lines[cursor] = `MATCHED ${matched[index]}`;
        cursor += 1;
      }
      io.printStdout(lines.join('\n'));
      io.printStdout(`${missing.length} missing, ${extra.length} extra, ${matched.length} matched.`);
    }

    return valid ? 0 : 1;
  } catch (error) {
    return emitError(io, error, error.code || 'DIFF_FAILED', useJson, useJson ? undefined : 'Diff failed', noColor);
  }
}

function parseCliArgs(argv) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      env: { type: 'string', multiple: true },
      schema: { type: 'string' },
      against: { type: 'string' },
      watch: { type: 'boolean' },
      yes: { type: 'boolean' },
      from: { type: 'string' },
      preset: { type: 'string' },
      format: { type: 'string' },
      out: { type: 'string' },
      name: { type: 'string' },
      title: { type: 'string' },
      strict: { type: 'boolean' },
      secrets: { type: 'boolean' },
      json: { type: 'boolean' },
      force: { type: 'boolean' },
      optional: { type: 'boolean' },
      quiet: { type: 'boolean', short: 'q' },
      'fail-on-warnings': { type: 'boolean' },
      'process-env': { type: 'boolean' },
      'no-process-env': { type: 'boolean' },
      'no-color': { type: 'boolean' },
      debug: { type: 'boolean' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' }
    }
  });
}

function runCli(argv = process.argv.slice(2), ioOptions = {}) {
  const io = normalizeIo(ioOptions);
  let parsed;

  try {
    parsed = parseCliArgs(argv);
  } catch (error) {
    const parseUseJson = wantsJsonOutput(argv);
    const parseNoColor = wantsNoColor(argv);
    const invalid = argumentError(`Invalid arguments: ${error.message}`);
    const exitCode = emitError(io, invalid, invalid.code, parseUseJson, undefined, parseNoColor);
    if (!parseUseJson) {
      io.printStderr(buildHelp(stderrPainter(io, parseNoColor)));
    }
    return exitCode;
  }

  const args = parsed.values;
  const command = parsed.positionals[0];
  const useJson = wantsJsonOutput(argv, args);
  const noColor = wantsNoColor(argv, args);

  try {
    if (booleanValue(args.version)) {
      io.printStdout(packageVersion());
      return 0;
    }

    if (booleanValue(args.help) || !command) {
      io.printStdout(buildHelp(stdoutPainter(io, noColor)));
      return 0;
    }

    if (!COMMAND_SET.has(command)) {
      const error = new Error(`Unknown command: ${command}`);
      error.code = 'UNKNOWN_COMMAND';
      const exitCode = emitError(io, error, error.code, useJson, undefined, noColor);
      if (!useJson) {
        const painter = stderrPainter(io, noColor);
        const suggestion = closestMatch(command, COMMANDS);
        if (suggestion) {
          io.printStderr(painter.gray(`Did you mean "${suggestion}"?`));
        }
        io.printStderr(buildHelp(painter));
      }
      return exitCode;
    }

    assertCommandFlags(command, args);
    assertNoExtraPositionals(command, parsed.positionals);
    validateStringOptions(args, STRING_OPTIONS);
    validateFormat(args.format);

    if (args.format === 'json') {
      args.json = true;
    } else if (args.format && booleanValue(args.json)) {
      throw argumentError('Use either --json or --format, not both.');
    }

    if (args.against && args.schema) throw argumentError('Use either --against or --schema.');
    if (command === 'fix') {
      if (args.env?.length > 1) throw argumentError('fix requires a single env file.');
      const schema = parseSchemaWithContext(resolveFile(io.cwd, args.schema || DEFAULT_SCHEMA_FILE));
      return require('./fix').fixFile(envInputPaths(args, io).primaryPath, schema, io, args.yes)
        .catch(error => emitError(io, error, 'FIX_FAILED', false, 'Fix failed', noColor));
    }
    if (args.watch) {
      if (args['process-env'] && !args.env) throw argumentError('--watch requires a file input.');
      const files = [...envInputPaths(args, io).filePaths, resolveFile(io.cwd, args.schema || DEFAULT_SCHEMA_FILE)];
      return require('./watch').watchChecks(files, onInclude =>
        withDebugEnvironment(io, args, () => runCheck(args, io, onInclude)));
    }
    return withDebugEnvironment(io, args, () => {
      if (command === 'check') {
        return runCheck(args, io);
      }
      if (command === 'init') {
        return runInit(args, io);
      }
      if (command === 'presets') {
        return runPresets(args, io);
      }
      if (command === 'validate-schema') {
        return runValidateSchema(args, io);
      }
      if (command === 'types' || command === 'example' || command === 'docs') {
        return runGenerate(command, args, io);
      }
      return runDiff(args, io);
    });
  } catch (error) {
    const emitted = emitError(io, error, error.code || 'INVALID_ARGUMENTS', useJson, undefined, noColor);
    return Number.isInteger(error && error.exitCode) ? error.exitCode : emitted;
  }
}

module.exports = {
  runCli,
  buildHelp,
  levenshteinDistance,
  closestMatch
};
