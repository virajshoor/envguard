const fs = require('node:fs');
const readline = require('node:readline');
const { parseEnvContent } = require('./parser');
const { validateSchema } = require('./validator');
const { exampleAssignment } = require('./generator');

async function confirm(keys, io) {
  io.printStderr(`Append defaults or placeholders for ${keys.join(', ')}? [y/N]`);
  const lines = readline.createInterface({ input: io.stdin, terminal: false });
  try {
    for await (const answer of lines) return /^(y|yes)$/i.test(answer.trim());
    return false;
  } finally {
    lines.close();
    io.stdin.pause();
  }
}

async function fixFile(file, schema, io, yes) {
  if (validateSchema(schema).length) throw new Error('Invalid schema. Run envguard validate-schema.');
  let original = null;
  try {
    original = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const env = parseEnvContent(original || '');
  const keys = Object.keys(schema).filter(key => !Object.hasOwn(env, key) &&
    (schema[key].required || schema[key].defaultValue !== undefined));
  if (!keys.length) {
    io.printStdout('No missing required or defaulted keys.');
    return 0;
  }
  if (!yes && !await confirm(keys, io)) {
    io.printStdout('No changes made.');
    return 0;
  }

  const newline = original?.includes('\r\n') ? '\r\n' : '\n';
  const separator = original && !original.endsWith('\n') ? newline : '';
  const additions = keys.map(key => exampleAssignment(key, schema[key]));
  const suffix = separator + additions.join(newline) + newline;
  const updated = parseEnvContent((original || '') + suffix);
  if (keys.some(key => !Object.hasOwn(updated, key))) throw new Error('Cannot safely append keys.');
  if (original === null) {
    fs.writeFileSync(file, suffix, { flag: 'wx', mode: 0o600 });
  } else {
    const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_APPEND);
    try {
      if (fs.readFileSync(fd, 'utf8') !== original) throw new Error('Env file changed. Run fix again.');
      fs.writeFileSync(fd, suffix);
    } finally {
      fs.closeSync(fd);
    }
  }
  io.printStdout(`Added ${keys.join(', ')}. Review placeholders and run envguard check.`);
  return 0;
}

module.exports = { fixFile };
