'use strict';
// The events log.

const fs = require('fs');
const path = require('path');
const { DATA_DIR, EVENTS_FILE, ERROR_FILE, PROGRESS_FILE, ensureDir, replaceFile, localDate } = require('./io');

const PRUNE_STAMP = path.join(DATA_DIR, 'events.pruned');
// From this pause of the day on, /mentor:off wants a longer reason.
const PAUSES_BEFORE_LONG_REASON = 2;
const LONG_REASON = 40;
// Events carry this version, so later readers can tell old shapes from new ones.
const EVENT_V = 2;
// What the skill trend is made of. These outlive keep_days, but only as topics, dates and numbers.
const RESULT_TYPES = ['task_done', 'checkpoint_done'];
const RESULT_TEXT = ['title', 'learned', 'scope'];
// Fields of events that may hold the user's text: prompts, commands and hypotheses (kept only with
// log_text), titles, reasons and notes the review shows, names of files.
const TEXT_FIELDS = ['prompt', 'text', 'arg', 'command', 'target', 'why', 'title', 'task', 'reason', 'learned', 'file', 'scope'];

// The user's text goes into the log only with log_text on; otherwise only its length, so the log
// never holds code or confidential prompts. The journal (written by the user and the assistant) is separate.
function logText(cfg, text, field = 'text', limit = 200) {
  const s = String(text || '');
  return cfg.logText ? { [field]: s.slice(0, limit) } : { [field + 'Chars']: s.length };
}

function logEvent(proj, type, data = {}) {
  ensureDir();
  const line = JSON.stringify({ v: EVENT_V, ts: new Date().toISOString(), type, project: proj.name, pid: proj.id, ...data });
  fs.appendFileSync(EVENTS_FILE, line + '\n');
}

// /mentor:forget: drops every event, events older than `days`, or only the user's text in them.
function forgetEvents(what, now = Date.now()) {
  if (what === 'all' || what === 'text') fs.rmSync(ERROR_FILE, { force: true }); // an error may quote the input
  fs.rmSync(PROGRESS_FILE, { force: true }); // made from the log, written again by /mentor:progress
  if (!fs.existsSync(EVENTS_FILE)) return 0;
  const lines = fs.readFileSync(EVENTS_FILE, 'utf8').split('\n').filter((l) => l.trim());
  let kept;
  let n = 0;
  if (what === 'all') {
    kept = [];
    n = lines.length;
  } else if (what === 'text') {
    kept = lines.map((l) => {
      try {
        const e = JSON.parse(l);
        let touched = false;
        for (const f of TEXT_FIELDS) {
          if (!e[f]) continue;
          delete e[f];
          touched = true;
        }
        if (touched) n++;
        return JSON.stringify(e);
      } catch {
        n++;
        return null; // a damaged line may hold anything
      }
    }).filter(Boolean);
  } else {
    const cutoff = now - Number(what) * 86400000;
    kept = lines.filter((l) => {
      try {
        return Date.parse(JSON.parse(l).ts) >= cutoff;
      } catch {
        return false;
      }
    });
    n = lines.length - kept.length;
  }
  replaceFile(EVENTS_FILE, kept.length ? kept.join('\n') + '\n' : '');
  return n;
}

// Drops events older than keep_days, at most once a day. Results stay, without their text.
function pruneEvents(cfg, now = Date.now()) {
  const today = localDate(now);
  try {
    if (fs.readFileSync(PRUNE_STAMP, 'utf8').trim() === today) return;
  } catch {
    // never pruned
  }
  ensureDir();
  if (fs.existsSync(EVENTS_FILE)) {
    const cutoff = now - cfg.keepDays * 86400000;
    const kept = fs.readFileSync(EVENTS_FILE, 'utf8').split('\n').map((line) => {
      try {
        const e = JSON.parse(line);
        if (Date.parse(e.ts) >= cutoff) return line;
        if (!RESULT_TYPES.includes(e.type)) return null;
        for (const f of RESULT_TEXT) delete e[f];
        return JSON.stringify(e);
      } catch {
        return null; // a blank or damaged line
      }
    }).filter(Boolean);
    replaceFile(EVENTS_FILE, kept.length ? kept.join('\n') + '\n' : '');
  }
  fs.writeFileSync(PRUNE_STAMP, today);
}

function readEvents(sinceMs) {
  let text;
  try {
    text = fs.readFileSync(EVENTS_FILE, 'utf8');
  } catch {
    return [];
  }
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (Date.parse(e.ts) >= sinceMs) events.push(e);
    } catch {
      // skip a damaged line
    }
  }
  return events;
}

function startOfToday(now = Date.now()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function pausesToday(now = Date.now()) {
  return readEvents(startOfToday(now)).filter((e) => e.type === 'pause').length;
}

module.exports = {
  PAUSES_BEFORE_LONG_REASON, LONG_REASON, EVENT_V, logText, logEvent, forgetEvents, pruneEvents, readEvents,
  pausesToday,
};
