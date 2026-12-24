const ESC_PREFIX = '\x1b[';

function wrap(open, close) {
  const prefix = `${ESC_PREFIX}${open}m`;
  const suffix = `${ESC_PREFIX}${close}m`;
  return (text) => `${prefix}${text}${suffix}`;
}

function identity(text) {
  return typeof text === 'string' ? text : String(text);
}

const COLOR_PAINTER = Object.freeze({
  bold: wrap(1, 22),
  red: wrap(31, 39),
  green: wrap(32, 39),
  yellow: wrap(33, 39),
  gray: wrap(90, 39)
});

const NO_COLOR_PAINTER = Object.freeze({
  bold: identity,
  red: identity,
  green: identity,
  yellow: identity,
  gray: identity
});

function supportsColor(env = process.env, stream = process.stdout) {
  if (env) {
    if (env.NO_COLOR !== undefined) {
      return false;
    }
    if (env.FORCE_COLOR !== undefined) {
      const forced = String(env.FORCE_COLOR).trim().toLowerCase();
      return forced !== '' && forced !== '0' && forced !== 'false';
    }
    if (env.TERM === 'dumb') {
      return false;
    }
  }
  return Boolean(stream && stream.isTTY);
}

function createPainter(options = {}) {
  if (typeof options.color === 'boolean') {
    return options.color ? COLOR_PAINTER : NO_COLOR_PAINTER;
  }
  return supportsColor(options.env || process.env, options.stream) ? COLOR_PAINTER : NO_COLOR_PAINTER;
}

module.exports = {
  COLOR_PAINTER,
  NO_COLOR_PAINTER,
  supportsColor,
  createPainter
};
