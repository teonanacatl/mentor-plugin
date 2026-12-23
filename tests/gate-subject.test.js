'use strict';
// Try-first gate: whose verb it is, and what was only pasted.

const test = require('node:test');
const assert = require('node:assert');
const { setup } = require('./helpers');

test("the gate leaves the user's own plans and pasted code alone", () => {
  const s = setup();
  for (const p of ['I want to build a parser. Where do I start?', 'Let me write the code myself first.',
    'I need to implement the cache and I am stuck on eviction.', "We'll add the missing check later, what should it test?",
    'Here is the log:\n```\n// TODO: add the missing null check\nTypeError: x is undefined\n```\nWhat does it mean?',
    '> write the function\nThat is what the ticket says. What does "idempotent" mean here?',
    'The comment says `fix it later`. Is that a smell?']) {
    assert.strictEqual(s.prompt(p).code, 0, `should pass: ${p}`);
  }
  for (const p of ['give me a function that parses IPs', 'rewrite this module', 'zmień to na async', 'make it work',
    'please do it for me', 'do the rest', 'potrzebuję gotowego kodu', 'I tried. Now write the rest of it.']) {
    assert.strictEqual(s.prompt(p).code, 2, `should block: ${p}`);
  }
});

test('the subject must stand right before the verb', () => {
  const s = setup();
  for (const p of ['I give up, write the code for me', 'I am tired, just write the function.', 'If I paste the error, can you fix it',
    '* write the parser for me', 'I tried; now fix it', 'I am tired and just write the function', 'wyślij mi kod', 'send me the code',
    'przeczytaj i napisz ten parser']) {
    assert.strictEqual(s.prompt(p).code, 2, `should block: ${p}`);
  }
  for (const p of ['I will write the tests myself', 'i want to build a parser', "I'm going to refactor this module myself",
    '/* fix it later */ what does this do?', 'Am I supposed to add the missing check here?']) {
    assert.strictEqual(s.prompt(p).code, 0, `should pass: ${p}`);
  }
});
