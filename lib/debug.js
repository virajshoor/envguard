const FALSY_DEBUG_VALUES = new Set(['', '0', 'false', 'off', 'no']);
const JSON_SYNTAX_PATTERN = /json/i;
const WHITESPACE_RUN_PATTERN = /\s+/g;
const UNSAFE_CONTEXT_PATTERN = /[^\w.-]/g;

function debugValue(name) {
  const value = process.env[name];
  if (value === undefined) {
    return undefined;
  }
  return !FALSY_DEBUG_VALUES.has(String(value).trim().toLowerCase());
}

function isDebugEnabled() {
  const envguardDebug = debugValue('ENVGUARD_DEBUG');
  if (envguardDebug !== undefined) {
    return envguardDebug;
  }
  return debugValue('DEBUG') === true;
}

const SAFE_CONTEXT_MESSAGES = Object.freeze({
  json: 'SyntaxError: Invalid JSON syntax',
  url: 'TypeError: Invalid URL',
  uri: 'TypeError: Invalid URI'
});

function replaceControlCharsWithSpace(message) {
  let output = '';
  let sliceStart = 0;

  for (let index = 0; index < message.length; index += 1) {
    const code = message.charCodeAt(index);
    if (code < 32 || code === 127) {
      if (index > sliceStart) {
        output += message.slice(sliceStart, index);
      }
      output += ' ';
      sliceStart = index + 1;
    }
  }

  if (sliceStart === 0) {
    return message;
  }
  return sliceStart < message.length ? output + message.slice(sliceStart) : output;
}

function redactError(error, context) {
  const normalizedContext = context === undefined ? '' : String(context).trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SAFE_CONTEXT_MESSAGES, normalizedContext)) {
    return SAFE_CONTEXT_MESSAGES[normalizedContext];
  }

  if (!error || typeof error !== 'object') {
    return String(error);
  }

  const name = typeof error.name === 'string' && error.name ? error.name : 'Error';
  let message = typeof error.message === 'string' && error.message ? error.message : String(error);

  if (name === 'SyntaxError' && JSON_SYNTAX_PATTERN.test(message)) {
    return SAFE_CONTEXT_MESSAGES.json;
  }

  if (typeof error.input === 'string' && error.input) {
    message = message.split(error.input).join('[redacted]');
  }

  message = replaceControlCharsWithSpace(message)
    .replace(WHITESPACE_RUN_PATTERN, ' ')
    .trim();

  if (message.length > 500) {
    message = `${message.slice(0, 497)}...`;
  }

  return `${name}: ${message}`;
}

function debugCaught(error, context) {
  if (!isDebugEnabled()) {
    return;
  }

  const safeContext = context === undefined ? '' : ` ${String(context).replace(UNSAFE_CONTEXT_PATTERN, '').slice(0, 64)}:`;
  console.error(`[envguard:debug]${safeContext} ${redactError(error, context)}`);
}

module.exports = {
  debugCaught,
  isDebugEnabled,
  redactError
};
