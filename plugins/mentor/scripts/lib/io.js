'use strict';
// Files of the plugin, its input and its output.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.CLAUDE_PLUGIN_DATA || path.join(os.homedir(), '.claude', 'mentor-data');
const STATE_DIR = path.join(DATA_DIR, 'state');
const EVENTS_FILE = path.join(DATA_DIR, 'events.jsonl');
const LEARNING_FILE = path.join(DATA_DIR, 'LEARNING.md');
const PROGRESS_FILE = path.join(DATA_DIR, 'progress.md');
const ERROR_FILE = path.join(DATA_DIR, 'errors.log');
const MARKER = '.mentor';
const MAX_ERROR_BYTES = 256 * 1024;
const RENAME_TRIES = 5;

function readInput() {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

function ensureDir(dir = DATA_DIR) {
  fs.mkdirSync(dir, { recursive: true });
}

function sha1(data) {
  return crypto.createHash('sha1').update(data).digest('hex');
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Written to a temporary file and renamed, so nobody reads half a file. Windows refuses the rename
// while another program has the file open: after a few tries it is written in place, because a
// lost state is worse.
function replaceFile(file, text) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text);
  for (let left = RENAME_TRIES; ; left--) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(err.code) || !left) break;
      sleep(20);
    }
  }
  try {
    fs.writeFileSync(file, text);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function logError(where, err) {
  try {
    ensureDir();
    if (fs.existsSync(ERROR_FILE) && fs.statSync(ERROR_FILE).size > MAX_ERROR_BYTES) {
      fs.writeFileSync(ERROR_FILE, fs.readFileSync(ERROR_FILE, 'utf8').slice(-MAX_ERROR_BYTES / 2).replace(/^.*\n/, ''));
    }
    fs.appendFileSync(ERROR_FILE, `${new Date().toISOString()} ${where}: ${err && err.stack ? err.stack : err}\n`);
  } catch {
    // nothing left to report to
  }
}

// How many errors the log holds and the last ones, without their stack traces.
function lastErrors(n) {
  try {
    const heads = fs.readFileSync(ERROR_FILE, 'utf8').split('\n').filter((l) => /^\d{4}-\d\d-\d\dT\S+ /.test(l));
    return { count: heads.length, last: heads.slice(-n) };
  } catch {
    return { count: 0, last: [] };
  }
}

const pad = (n) => String(n).padStart(2, '0');

// Dates the user sees and Leitner due dates are local, not UTC: between midnight and 1–2 a.m. in
// Poland toISOString() still says yesterday.
function localDate(ms = Date.now()) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function localDateTime(ms) {
  const d = new Date(ms);
  return `${localDate(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Synchronous write that survives process.exit(). process.stdout.write is asynchronous
// for pipes on macOS, so a large result (a review with its diff) got cut off on exit.
function writeAll(fd, text) {
  const buf = Buffer.from(text);
  let off = 0;
  while (off < buf.length) {
    try {
      off += fs.writeSync(fd, buf, off);
    } catch (err) {
      if (err.code !== 'EAGAIN') throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); // pipe full, let the reader drain it
    }
  }
}

// Prints a hook JSON result and exits 0.
function respond(obj) {
  writeAll(1, JSON.stringify(obj));
  process.exit(0);
}

// Blocks the prompt; the message is shown to the user, not to the assistant.
function blockPrompt(message) {
  writeAll(2, message + '\n');
  process.exit(2);
}

module.exports = {
  DATA_DIR, STATE_DIR, EVENTS_FILE, LEARNING_FILE, PROGRESS_FILE, ERROR_FILE, MARKER, readInput, ensureDir, sha1, sleep, replaceFile,
  logError, lastErrors, localDate, localDateTime, respond, blockPrompt,
};
