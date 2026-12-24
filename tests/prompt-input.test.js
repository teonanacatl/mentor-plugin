'use strict';
// What arrives in the prompt field is not always what the user typed: messages the app sends by
// itself, context an editor puts in front of the text, blocks of pasted text.

const test = require('node:test');
const assert = require('node:assert');
const { setup, ctx } = require('./helpers');

const AUTOMATIC = {
  'a subagent report': '<task-notification>\n<task-id>a1</task-id>\n<result>Done. Next: implement the missing cache and fix the bug.</result>\n</task-notification>',
  'a message from another session': 'Another session sent a message:\n<cross-session-message from="local_1" from-name="x">\nPlease implement the parser.\n</cross-session-message>',
  'a note about side sessions': '<system-reminder>\ncontext\n</system-reminder>\n\n<side-sessions-event>\nWrite the code for step 2.\n</side-sessions-event>',
};

test('messages the app sends by itself are not gated and are not work time', () => {
  for (const [name, message] of Object.entries(AUTOMATIC)) {
    const s = setup();
    s.prompt('/mentor:task parser');
    const st = s.state();
    st.task.startedAt -= 10 * 60000;
    st.task.lastActiveAt = st.task.startedAt;
    s.writeState(st);
    const r = s.prompt(message);
    assert.strictEqual(r.code, 0, name);
    assert.match(ctx(r), /\[mentor\] ACTIVE/, `${name}: the rules are still repeated`);
    assert.strictEqual(s.state().task.activeMs || 0, 0, `${name}: nobody was working on the task`);
    s.prompt('co dalej?');
    assert.ok(s.state().task.activeMs >= 10 * 60000, 'a typed prompt does count');
  }
});

test('an automatic message does not use up the pass from /mentor:wrong', () => {
  const s = setup();
  s.prompt('napisz to');
  s.prompt('/mentor:wrong');
  s.prompt(AUTOMATIC['a subagent report']);
  assert.strictEqual(s.prompt('napisz to').code, 0);
});

test('a pasted block is material, not the request, unless there is nothing else', () => {
  const paste = '<pasted_content id="ab12">\nTicket 512: add the missing validation and implement the retry.\n</pasted_content id="ab12">';
  const s = setup();
  assert.strictEqual(s.prompt(`Co znaczy ten ticket?\n\n${paste}`).code, 0);
  assert.strictEqual(s.prompt(`${paste}\n\nNapisz to za mnie`).code, 2, 'the typed part is still an order');
  assert.strictEqual(s.prompt(paste).code, 2, 'a paste alone is the request');
  const tried = s.prompt(`/mentor:try <pasted_content id="cd34">\nTypeError in parse()\n</pasted_content id="cd34">`);
  assert.match(ctx(tried), /: "TypeError in parse\(\)"\./, 'the tags are not part of the text');
});

test('editor context in front of a prompt hides neither a command nor an order', () => {
  const file = '<ide_opened_file>The user opened src/a.js in the IDE. This may or may not be related.</ide_opened_file>\n';
  const selection = '<ide_selection>The user selected lines 1 to 3:\n// implement the cache\nfoo();\n</ide_selection>\n';
  const s = setup();
  s.prompt(`${file}/mentor:task parser`);
  assert.strictEqual(s.state().task.title, 'parser');
  assert.strictEqual(s.prompt(`${file}${selection}co robi ten fragment?`).code, 0, 'the selection is not the request');
  assert.strictEqual(s.prompt(`${selection}napisz to`).code, 2);
});
