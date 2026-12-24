const SENSITIVE_KEY_PATTERN = /(secret|token|password|passwd|pwd|private_key|api_key|access_key|jwt)/i;
const JWT_SECRET_PATTERN = /JWT_SECRET/i;
const EXACT_PLACEHOLDER_PATTERN = /^(?:change[-_ ]?me|replace[-_ ]?me|placeholder|dummy|example(?:[-_ ]?value)?|sample(?:[-_ ]?value)?|todo|x{4,}|password|secret|test[-_ ]?key)$/i;
const PLACEHOLDER_PREFIX_PATTERN = /^(?:your[-_ ]?[a-z0-9_-]*)$/i;
const PLACEHOLDER_WORD_PATTERN = /(?:^|[-_\s])(?:change[-_ ]?me|replace[-_ ]?me|placeholder|dummy|example|sample|todo)(?:[-_\s]|$)/i;
const LOOPBACK_IPV4_PATTERN = /^127(?:\.\d{1,3}){3}$/;
const LOCALHOST_LITERAL_PATTERN = /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?|\[?::\]?)(?::\d+)?(?:\/|$)/i;
const TEST_PREFIX_PATTERN = /(?:sk|pk|rk|whsec|xox[baprs])_test_/i;
const TEST_WORD_PATTERN = /(?:^|[-_/:@])test(?:[-_.:@]|$)/i;
const PEM_KEY_PATTERN = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/;
const INSECURE_KEY_PATTERN = /(secret|token|password|passwd|pwd|private_key|api_key|access_key|jwt|auth|webhook|api)/i;
const URL_SCHEME_PREFIX_PATTERN = /^(?:https?|wss?|ftp):/i;
const AUTH_SEPARATOR_PATTERN = /:|@/;
const LIVE_CREDENTIAL_PREFIX_PATTERN = /(?:[sr]k_live_|A[KS]IA|gh[pousr]_|github_pat_|xox[bapr]-|AIza|SG\.)/;
const STRIPE_LIVE_CREDENTIAL_PATTERN = /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/;
const AWS_ACCESS_KEY_ID_PATTERN = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/;
const GITHUB_TOKEN_PATTERN = /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|gh[ousr]_[A-Za-z0-9]{36})\b/;
const SLACK_TOKEN_PATTERN = /\bxox[bapr]-[A-Za-z0-9-]{10,}\b/;
const GOOGLE_API_KEY_PATTERN = /\bAIza[0-9A-Za-z_-]{35}\b/;
const SENDGRID_API_KEY_PATTERN = /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/;
const DEVELOPMENT_ENV_NAMES = new Set(['development', 'dev', 'local', 'test']);

function objectOrEmpty(env) {
  return env && typeof env === 'object' && !Array.isArray(env) ? env : Object.create(null);
}

function schemaRule(schema, key) {
  if (!schema || typeof schema !== 'object' || !Object.prototype.hasOwnProperty.call(schema, key)) {
    return undefined;
  }
  const rule = schema[key];
  return rule && typeof rule === 'object' ? rule : undefined;
}

function effectiveNodeEnv(env, schema) {
  if (Object.prototype.hasOwnProperty.call(env, 'NODE_ENV') && env.NODE_ENV !== undefined) {
    return env.NODE_ENV;
  }
  const rule = schemaRule(schema, 'NODE_ENV');
  return rule && rule.defaultValue !== undefined ? rule.defaultValue : '';
}

function isProductionEnv(env, schema) {
  const object = objectOrEmpty(env);
  return String(effectiveNodeEnv(object, schema) || '').trim().toLowerCase() === 'production';
}

function envIndicatorText(value) {
  return value === undefined || value === null ? '' : String(value).trim().toLowerCase();
}

function isDevelopmentEnv(env, schema) {
  const object = objectOrEmpty(env);
  let indicator = envIndicatorText(effectiveNodeEnv(object, schema));
  if (!indicator && Object.prototype.hasOwnProperty.call(object, 'APP_ENV')) {
    indicator = envIndicatorText(object.APP_ENV);
  }
  if (!indicator && Object.prototype.hasOwnProperty.call(object, 'ENV')) {
    indicator = envIndicatorText(object.ENV);
  }
  return DEVELOPMENT_ENV_NAMES.has(indicator);
}

function looksSensitiveKey(key, schema) {
  const rule = schemaRule(schema, key);
  return Boolean(rule && rule.sensitive) || SENSITIVE_KEY_PATTERN.test(key);
}

const ASCII_COUNTS = new Uint32Array(128);
const ASCII_TOUCHED = new Uint8Array(128);
const LOG2_COUNT_TABLE_SIZE = 256;
const N_LOG2_N = new Float64Array(LOG2_COUNT_TABLE_SIZE + 1);
for (let count = 1; count <= LOG2_COUNT_TABLE_SIZE; count += 1) {
  N_LOG2_N[count] = count * Math.log2(count);
}

function shannonEntropy(value) {
  const text = String(value);
  const length = text.length;
  if (length === 0) {
    return 0;
  }

  // Invariant: ASCII_COUNTS is always all-zero on entry and zeroed back for
  // every index recorded in ASCII_TOUCHED before returning (or promoting to Map).
  let counts = null;
  let touched = 0;

  for (let index = 0; index < length; index += 1) {
    const codeUnit = text.charCodeAt(index);
    if (counts === null && codeUnit < 128) {
      if (ASCII_COUNTS[codeUnit] === 0) {
        ASCII_TOUCHED[touched] = codeUnit;
        touched += 1;
      }
      ASCII_COUNTS[codeUnit] += 1;
      continue;
    }

    if (counts === null) {
      counts = new Map();
      for (let slot = 0; slot < touched; slot += 1) {
        const code = ASCII_TOUCHED[slot];
        counts.set(code, ASCII_COUNTS[code]);
        ASCII_COUNTS[code] = 0;
      }
      touched = 0;
    }

    const codePoint = text.codePointAt(index);
    counts.set(codePoint, (counts.get(codePoint) || 0) + 1);
    if (codePoint > 0xffff) {
      index += 1;
    }
  }

  if (counts === null) {
    if (touched === 1) {
      ASCII_COUNTS[ASCII_TOUCHED[0]] = 0;
      return 0;
    }
    let sum = 0;
    for (let slot = 0; slot < touched; slot += 1) {
      const code = ASCII_TOUCHED[slot];
      const count = ASCII_COUNTS[code];
      ASCII_COUNTS[code] = 0;
      sum += count <= LOG2_COUNT_TABLE_SIZE ? N_LOG2_N[count] : count * Math.log2(count);
    }
    return Math.log2(length) - sum / length;
  }

  let sum = 0;
  let total = 0;
  for (const count of counts.values()) {
    total += count;
    sum += count <= LOG2_COUNT_TABLE_SIZE ? N_LOG2_N[count] : count * Math.log2(count);
  }
  return (total * Math.log2(length) - sum) / length;
}

function looksPlaceholder(text, entropy) {
  if (text.length >= 24 && entropy >= 4) {
    return false;
  }

  if (EXACT_PLACEHOLDER_PATTERN.test(text)) {
    return true;
  }

  return PLACEHOLDER_PREFIX_PATTERN.test(text) || PLACEHOLDER_WORD_PATTERN.test(text);
}

function isUrlCandidate(text) {
  if (text.indexOf(':') === -1) {
    return false;
  }
  return text.indexOf('://') !== -1 || URL_SCHEME_PREFIX_PATTERN.test(text);
}

function parseUri(value) {
  try {
    return new URL(value);
  } catch (_error) {
    return null;
  }
}

function isLoopbackHostname(hostname) {
  const raw = String(hostname || '').toLowerCase();
  const normalized = raw.length >= 2 && raw.charCodeAt(0) === 91 && raw.charCodeAt(raw.length - 1) === 93
    ? raw.slice(1, -1)
    : raw;
  return normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === '0.0.0.0' ||
    normalized === '::1' ||
    normalized === '::' ||
    (normalized.charCodeAt(0) === 49 && LOOPBACK_IPV4_PATTERN.test(normalized));
}

function looksLocalhost(text, parsedUrl) {
  if (parsedUrl && parsedUrl.hostname) {
    return isLoopbackHostname(parsedUrl.hostname);
  }

  const first = text.charCodeAt(0);
  if (first !== 108 && first !== 76 && first !== 49 && first !== 48 && first !== 91 && first !== 58) {
    return false;
  }

  return LOCALHOST_LITERAL_PATTERN.test(text);
}

function isTestCredential(text, key) {
  if (!TEST_WORD_PATTERN.test(text)) {
    return false;
  }

  return TEST_PREFIX_PATTERN.test(text) || looksSensitiveKey(key) || AUTH_SEPARATOR_PATTERN.test(text);
}

function isPemPrivateKey(text) {
  return text.length >= 27 && text.indexOf('-----BEGIN ') !== -1 && PEM_KEY_PATTERN.test(text);
}

function liveCredentialReason(text) {
  if (text.length < 15) {
    return null;
  }

  if (text.length < 20) {
    return text.indexOf('xox') !== -1 && SLACK_TOKEN_PATTERN.test(text)
      ? 'Live Slack token detected in non-production environment'
      : null;
  }

  if (!LIVE_CREDENTIAL_PREFIX_PATTERN.test(text)) {
    return null;
  }

  if (text.length >= 24 &&
    (text.indexOf('sk_live_') !== -1 || text.indexOf('rk_live_') !== -1) &&
    STRIPE_LIVE_CREDENTIAL_PATTERN.test(text)) {
    return 'Live Stripe credential detected in non-production environment';
  }

  if (text.length >= 20 &&
    (text.indexOf('AKIA') !== -1 || text.indexOf('ASIA') !== -1) &&
    AWS_ACCESS_KEY_ID_PATTERN.test(text)) {
    return 'Live AWS access key ID detected in non-production environment';
  }

  if (text.length >= 33 &&
    (text.indexOf('ghp_') !== -1 ||
      text.indexOf('github_pat_') !== -1 ||
      text.indexOf('gho_') !== -1 ||
      text.indexOf('ghu_') !== -1 ||
      text.indexOf('ghs_') !== -1 ||
      text.indexOf('ghr_') !== -1) &&
    GITHUB_TOKEN_PATTERN.test(text)) {
    return 'Live GitHub token detected in non-production environment';
  }

  if (text.indexOf('xox') !== -1 && SLACK_TOKEN_PATTERN.test(text)) {
    return 'Live Slack token detected in non-production environment';
  }

  if (text.length >= 39 && text.indexOf('AIza') !== -1 && GOOGLE_API_KEY_PATTERN.test(text)) {
    return 'Live Google API key detected in non-production environment';
  }

  if (text.length >= 36 && text.indexOf('SG.') !== -1 && SENDGRID_API_KEY_PATTERN.test(text)) {
    return 'Live SendGrid API key detected in non-production environment';
  }

  return null;
}

function isInsecureHttpEndpoint(key, parsedUrl, sensitive) {
  if (!parsedUrl || parsedUrl.protocol !== 'http:') {
    return false;
  }

  return Boolean(sensitive) ||
    INSECURE_KEY_PATTERN.test(key) ||
    Boolean(parsedUrl.username || parsedUrl.password);
}

function warning(key, reason, code) {
  return {
    key,
    type: 'secret-safety',
    required: false,
    value: undefined,
    pass: true,
    severity: 'warning',
    code,
    ruleKind: 'secret',
    reason
  };
}

function secretWarnings(env, options = {}) {
  const object = objectOrEmpty(env);
  const schema = options.schema;
  const warnings = [];
  const production = isProductionEnv(object, schema);
  const development = !production && isDevelopmentEnv(object, schema);
  const keys = Object.keys(object);

  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    const rawValue = object[key];
    const text = String(rawValue || '').trim();
    const sensitive = looksSensitiveKey(key, schema);

    if (!text) {
      if (sensitive && options.warnEmptySensitive) {
        warnings.push(warning(key, 'Sensitive key is empty', 'SECRET_EMPTY'));
      }
      continue;
    }

    if (isPemPrivateKey(text)) {
      warnings.push(warning(key, 'Private key material is stored directly in an environment value', 'SECRET_PEM_KEY'));
    }

    if (development) {
      const liveReason = liveCredentialReason(text);
      if (liveReason) {
        warnings.push(warning(key, liveReason, 'SECRET_LIVE_IN_DEV'));
      }
    }

    if (sensitive) {
      const entropy = text.length >= 16 ? shannonEntropy(text) : 0;

      if (looksPlaceholder(text, entropy)) {
        warnings.push(warning(key, 'Sensitive key looks like a placeholder', 'SECRET_PLACEHOLDER'));
      }

      // JWT_SECRET_PATTERN implies "secret", which is always matched by SENSITIVE_KEY_PATTERN.
      const jwtShort = text.length < 32 && JWT_SECRET_PATTERN.test(key);
      if (jwtShort) {
        warnings.push(warning(key, 'JWT secret should be at least 32 characters', 'SECRET_JWT_SHORT'));
      }

      if (text.length < 12 && !jwtShort) {
        warnings.push(warning(key, 'Sensitive value looks unusually short', 'SECRET_SHORT'));
      }

      if (text.length >= 16 && entropy < 1.5) {
        warnings.push(warning(key, 'Sensitive value has very low entropy', 'SECRET_LOW_ENTROPY'));
      }
    }

    if (production) {
      const parsedUrl = isUrlCandidate(text) ? parseUri(text) : null;

      if (looksLocalhost(text, parsedUrl)) {
        warnings.push(warning(key, 'Production value points at localhost', 'SECRET_PROD_LOCALHOST'));
      }

      if (isTestCredential(text, key)) {
        warnings.push(warning(key, 'Production value looks like a test credential', 'SECRET_PROD_TEST_CREDENTIAL'));
      }

      if (isInsecureHttpEndpoint(key, parsedUrl, sensitive)) {
        warnings.push(warning(key, 'Production sensitive endpoint uses insecure HTTP', 'SECRET_PROD_INSECURE_HTTP'));
      }
    }
  }

  return warnings;
}

module.exports = {
  secretWarnings,
  shannonEntropy,
  isDevelopmentEnv
};
