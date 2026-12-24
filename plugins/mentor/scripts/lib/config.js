'use strict';
// The options of the plugin.

// Kinds of work, each with its own rules. "normal" is not a mode in the state: it is a pause
// without an end (/mentor:mode normal <reason>), so it is logged and counted like one.
const MODES = ['practice', 'guided', 'debug', 'read', 'explain'];
const DEFAULT_MODES = MODES.filter((m) => m !== 'explain'); // explain is per task only, never a default

function option(key, fallback) {
  const v = process.env['CLAUDE_PLUGIN_OPTION_' + key.toUpperCase()];
  return v === undefined || v === '' ? fallback : v;
}

// Default, lowest and highest value.
const NUMBERS = {
  off_minutes: [30, 5, 240],
  attempt_min_lines: [3, 1, 100],
  keep_days: [90, 7, 3650],
  chat_code_lines: [15, 3, 500],
};

function intOption(key) {
  const [fallback, min, max] = NUMBERS[key];
  const n = Number(option(key, fallback));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

// Explicit pl/en, otherwise the system locale.
function language() {
  const v = String(option('language', '')).toLowerCase();
  if (v === 'pl' || v === 'en') return v;
  let locale = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '';
  if (!locale) {
    try {
      locale = Intl.DateTimeFormat().resolvedOptions().locale;
    } catch {
      locale = '';
    }
  }
  return /^pl/i.test(locale) ? 'pl' : 'en';
}

const isOff = (v) => /^(false|0|no|off)$/i.test(String(v));

// ask (default), deny or off, from the bash_guard and bash_guard_deny switches.
function guardMode() {
  if (isOff(option('bash_guard', 'true'))) return 'off';
  return isOff(option('bash_guard_deny', 'false')) ? 'ask' : 'deny';
}

function config() {
  return {
    lang: language(),
    offMinutes: intOption('off_minutes'),
    focusTopics: option('focus_topics', ''),
    bashGuard: guardMode(),
    gateRegex: option('gate_regex', ''),
    activation: option('activation', 'always') === 'marker' ? 'marker' : 'always',
    minLines: intOption('attempt_min_lines'),
    ignore: String(option('attempt_ignore', '')).split(',').map((s) => s.trim()).filter(Boolean),
    keepDays: intOption('keep_days'),
    chatCodeLines: intOption('chat_code_lines'),
    logText: !isOff(option('log_text', 'false')),
    defaultMode: DEFAULT_MODES.includes(option('default_mode', 'practice')) ? option('default_mode', 'practice') : 'practice',
  };
}

// Options that are not used as typed, for /mentor:status.
function optionProblems(cfg = config()) {
  const found = [];
  const check = (key, used, accepted) => {
    const typed = option(key, '');
    if (typed !== '' && !accepted(typed)) found.push(`${key}: "${typed}" is not a valid value, ${used} is used`);
  };
  check('language', `${cfg.lang} (from the system)`, (v) => /^(pl|en)$/i.test(v));
  check('default_mode', cfg.defaultMode, (v) => DEFAULT_MODES.includes(v));
  check('activation', cfg.activation, (v) => ['always', 'marker'].includes(v));
  for (const key of Object.keys(NUMBERS)) check(key, intOption(key), (v) => Number(v) === intOption(key));
  try {
    new RegExp(cfg.gateRegex, 'i');
  } catch (err) {
    found.push(`gate_regex: ${err.message}; the built-in pattern is used`);
  }
  return found;
}

module.exports = { MODES, config, optionProblems };
