'use strict';
// Fitting text into the context a hook may add.

// Hook output is capped at 10,000 characters: a longer text reaches the model as a file path
// and a short preview, so everything the hooks say has to fit.
const CONTEXT_LIMIT = 9500;

// The last resort for a context that is still too long.
const clip = (text) => (text.length <= CONTEXT_LIMIT ? text : text.slice(0, CONTEXT_LIMIT - 60) + '\n[… cut here, over the hook output limit]');

// The first items that fit in `room` characters, with a line saying how many were left out.
function fitList(items, room, more = 'more', sep = '\n') {
  let used = 0;
  let n = 0;
  while (n < items.length && used + items[n].length + sep.length <= room) used += items[n++].length + sep.length;
  const left = items.length - n;
  return items.slice(0, n).concat(left ? [`… and ${left} ${more}`] : []).join(sep);
}

// The newest items of a list that grows with the log, with the number of the earlier ones.
const newest = (items, n, sep) =>
  (items.length > n ? [`(… ${items.length - n} earlier)`] : []).concat(items.slice(Math.max(0, items.length - n))).join(sep);

// The same for whole lines: as many of the newest as fit in `room` characters.
function newestThatFit(items, room) {
  let n = 0;
  for (let used = 0; n < items.length; n++) {
    used += items[items.length - 1 - n].length + 1;
    if (used > room) break;
  }
  return newest(items, n, '\n');
}
const shorten = (text, max = 160) => (String(text).length > max ? String(text).slice(0, max) + '…' : text);

module.exports = { CONTEXT_LIMIT, clip, fitList, newest, newestThatFit, shorten };
