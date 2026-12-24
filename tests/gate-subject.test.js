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

test('orders for something that is not code pass: an explanation, a commit, a summary, a quiz', () => {
  const s = setup();
  for (const p of ['Napisz mi, co robi ta funkcja', 'Napisz krótko, czym się różni switchMap od mergeMap',
    'Napisz, dlaczego to nie działa', 'Napisz mi jak działa ten serwis', 'Dodaj do dziennika temat RxJS',
    'Dodaj proszę wyjaśnienie, skąd bierze się ten błąd', 'create a commit', 'create a PR for this branch',
    'Create a branch for this task', 'build the project and run the tests', 'make a list of files that use this service',
    'write a summary of what I learned', 'write a short summary of the component', 'generate a quiz on RxJS',
    'Popraw moje rozumowanie, jeśli się mylę', 'Uzupełnij moją wiedzę o signals', 'update the learning journal',
    'Wygeneruj mi pytania z tego tematu', 'Stwórz mi plan nauki', 'Utwórz nową gałąź', 'zrób commit', 'uruchom testy']) {
    assert.strictEqual(s.prompt(p).code, 0, `should pass: ${p}`);
  }
});

test('orders for code still stop when they mention such a word or come next to it', () => {
  const s = setup();
  for (const p of ['create a commit hook', 'create a quiz component', 'add a plan selector to the form', 'write a summary card',
    'Napisz jak najszybciej parser', 'Napisz co trzeba', 'Dopisz, co brakuje', 'Napisz podsumowanie i zaimplementuj parser',
    'create a commit and implement the parser', 'Popraw moją funkcję', 'Dodaj plan do formularza jako komponent',
    'Napisz to. Jak będzie gotowe, daj znać', 'generate a list of users', 'implement the quiz', 'zaimplementuj quiz',
    'popraw odpowiedź serwera', 'refactor the summary']) {
    assert.strictEqual(s.prompt(p).code, 2, `should stop: ${p}`);
  }
});

test('adding a summary, a quiz or questions to the app is an order for code', () => {
  const s = setup();
  for (const p of ['dodaj podsumowanie koszyka', 'add a quiz to the lesson page', 'build a summary of the cart',
    'dodaj pytania do formularza', 'możesz dodać podsumowanie zamówienia?', 'add an explanation under the field']) {
    assert.strictEqual(s.prompt(p).code, 2, `should stop: ${p}`);
  }
  for (const p of ['dodaj podsumowanie do dziennika', 'add a summary to the learning journal', 'add an explanation of why this fails',
    'Dodaj wyjaśnienie, dlaczego to działa', 'dodaj commit', 'add a commit for this']) {
    assert.strictEqual(s.prompt(p).code, 0, `should pass: ${p}`);
  }
});
