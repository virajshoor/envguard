const { performance } = require('node:perf_hooks');
const { parseEnvContent, parseSchemaContent, schemaFromEnv, check } = require('../lib');

for (const size of [100, 1000, 10000]) {
  const text = Array.from({ length: size }, (_, i) => `KEY_${i}=${i}`).join('\n');
  const schemaText = schemaFromEnv(parseEnvContent(text));
  const samples = [];
  for (let i = 0; i < 11; i++) {
    const start = performance.now();
    const env = parseEnvContent(text);
    const schema = parseSchemaContent(schemaText);
    const result = check(env, schema, { strict: true });
    const elapsed = performance.now() - start;
    if (!result.valid || result.results.length !== size) throw new Error('Unexpected benchmark result');
    if (i > 0) samples.push(elapsed);
  }
  samples.sort((a, b) => a - b);
  console.log(`${size} keys: ${((samples[4] + samples[5]) / 2).toFixed(2)} ms median (parse + strict check)`);
}
