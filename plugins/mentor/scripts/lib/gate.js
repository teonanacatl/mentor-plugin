'use strict';
// Whether a prompt asks for ready-made code. Pure functions on text.

const { logError } = require('./io');

// Word boundaries that know Polish letters: JS `\b` treats ę, ż… as non-word characters,
// so `\bnapisz\b` would also match the first-person "napiszę".
const B = '(?<![\\p{L}\\p{N}_])';
const E = '(?![\\p{L}\\p{N}_])';
// "Write splitLine for me": without an article after it, an English verb is an order only at the
// start of a clause and not where it reads as a noun: "write access", "add button does nothing",
// "update RxJS first?". Four words may lead to it; without a limit a long prompt costs seconds.
const LEAD = '^[\\s\\/"\'„“(*_-]*((ok|okay|now|then|just|please|so|and|also|next)\\s+){0,4}';
const ASKED = `(?<=${LEAD}(can|could|would|will)\\s+you\\s+((please|just|also)\\s+)?)`;
const ORDER_START = `(${ASKED}|(?<=${LEAD})(?![^?]*\\?\\s*$))`;
const PREDICATE = '(is|are|was|were|has|have|had|does|do|did|will|would|can|could|should|may|might|must|works?|worked|fails?|failed|' +
  'takes?|took|went|nie|si[eę]|jest)';
const NO_OBJECT = '(and|or|vs|but|on|in|at|from|to|for|with|by|of|about|down|access|permissions?|operations?|what|why|how|when|where|which|' +
  'notes?|questions?|issues?|tickets?)';
const OBJECT = `(?=\\s+[\\p{L}\\p{N}_$])(?!\\s+${NO_OBJECT}${E})(?!(\\s+(?!(that|which|if)\\s)\\S+){0,2}\\s+${PREDICATE}${E})` +
  '(?!.{0,80}\\sjournal(?![\\p{L}]))';
// Built-in pattern for "do it for me" prompts, Polish (with and without diacritics) and English.
// Imperatives only; questions are filtered out separately (see isQuestion).
// The names go into the log, so the review can show which rule stops too much.
const GATE_RULES = [
  ['pl-order', `${B}(napisz|zaimplementuj|zakoduj|wygeneruj|dopisz|przepisz|napraw|stw[oó]rz|utw[oó]rz|doko[nń]cz|uzupe[lł]nij|` +
    `rozwi[aą][zż]|dodaj|zrefaktoryzuj|zrefaktoruj|przer[oó]b)${E}`],
  ['pl-popraw', `${B}popraw${E}(?!\\s+mnie)`],
  ['pl-give', `${B}(daj|poka[zż])\\s+(mi\\s+)?(ca[lł]y\\s+kod|gotowy\\s+kod|gotowca|gotowe|rozwi[aą]zanie)${E}`],
  ['pl-do-it', `${B}zr[oó]b\\s+(to|mi\\s+to|za\\s+mnie)${E}`], // "zrób mi review" is not a request for code
  ['pl-can-you', `${B}(mo[zż]esz|m[oó]g[lł]by[sś]|mog[lł]aby[sś])\\s+(mi\\s+)?(to\\s+)?(napisa[cć]|zaimplementowa[cć]|naprawi[cć]|poprawi[cć]|` +
    `dopisa[cć]|stworzy[cć]|doko[nń]czy[cć]|zrobi[cć]|rozwi[aą]za[cć]|doda[cć]|przerobi[cć]|zrefaktoryzowa[cć])${E}`],
  ['pl-will-you', `${B}(napiszesz|naprawisz|poprawisz|zrobisz|dopiszesz)\\s+(mi|to)${E}`],
  ['pl-change', `${B}zmie[nń]\\s+(mi\\s+)?(to|ten|t[eę]|tego|go|j[aą])${E}`],
  ['pl-rest', `${B}zr[oó]b\\s+reszt[eę]${E}`],
  ['pl-need', `${B}potrzebuj[eę]\\s+(gotowego|gotowy|ca[lł]ego|ca[lł]y)\\s+(kodu|kod|rozwi[aą]zania|rozwi[aą]zanie)${E}`],
  ['pl-send', `${B}(wy[sś]lij|pode[sś]lij|przy[sś]lij|wklej)\\s+(mi\\s+)?(ca[lł]y\\s+|gotowy\\s+|gotowe\\s+)?` +
    `(kod|rozwi[aą]zanie|gotowca|implementacj[eę]|funkcj[eę]|klas[eę])${E}`],
  ['en-order', `${B}(write|create|build|add|implement|refactor|rewrite|complete|generate|code|convert|change|update|make)\\s+(me\\s+)?` +
    `(it|this|that|the|a|an|my|some|missing|new|up|these|those)${E}`],
  ['en-code-up', `${B}code\\s+(it|this|that)\\s+up${E}`],
  ['en-give', `${B}(give|send)\\s+me\\s+(the\\s+|a\\s+|an\\s+)?(\\w+\\s+)?(code|solution|implementation|fix|function|class|component|method|script|snippet|test)${E}`],
  ['en-show', `${B}show\\s+me\\s+(the\\s+)?(solution|implementation|fixed\\s+code|full\\s+code|complete\\s+code)${E}`],
  ['en-fix', `${B}(fix|solve|finish)\\s+(it|this|that)${E}`],
  ['en-rest', `${B}(do|finish|write)\\s+the\\s+rest${E}`],
  ['en-work', `${B}make\\s+it\\s+work${E}`],
  ['en-do-it', `${B}(just|please)\\s+do\\s+it${E}`],
  ['en-for-me', `${B}do\\s+it\\s+for\\s+me${E}`],
  ['en-bare', `${ORDER_START}(write|create|add|implement|rewrite|generate|convert|finish|solve)${OBJECT}`],
  ['en-name', `${ORDER_START}(fix|refactor|update|complete)${OBJECT}`], // only before a name, see NAME
];
const DEFAULT_GATE = GATE_RULES.map(([, pattern]) => pattern).join('|');

// Which rule matches at this place of a sentence.
const ruleAt = (text, index) => (GATE_RULES.find(([, pattern]) => {
  const re = new RegExp(pattern, 'iuy'); // sticky: the rules may look at what stands before the verb
  re.lastIndex = index;
  return re.test(text);
}) || ['unknown'])[0];

// What may be asked for although the verb is on the list: things that are not the user's code. Read
// right after the verb. A closed list on purpose: whatever is not on it still stops.
const FILL = '(mi|nam|me|us|prosz[eę]|please|jeszcze|teraz|now|do|w|na|the|a|an|my|our|new|short|brief|quick|small|' +
  'm[oó]j|moj[aąeę]|moje|now[aąeęy]|kr[oó]tk\\p{L}+|kr[oó]tko|zwi[eę][zź]\\p{L}+|szybk\\p{L}+|ma[lł][aąeęy])';
const TEXT_NOUN = '(summary|podsumowani\\p{L}+|streszczeni\\p{L}+|explanation|wyja[sś]nieni\\p{L}+|quiz\\p{L}*|pyta(nie|nia|[nń]))';
const NOT_CODE_NOUN = '(commit\\p{L}*|prs?|pull\\s+requests?|branch\\p{L}*|ga[lł][aą][zź]|ga[lł][eę]zi\\p{L}*|' +
  `${TEXT_NOUN}|` +
  '(learning\\s+)?journal|dziennik\\p{L}*|rozumowani\\p{L}+|wiedz[eęyaą]|' +
  'list\\s+of\\s+(the\\s+)?(files|questions|topics|steps|places)|list[eę]\\s+(plik|pyta|temat|krok|miejsc)\\p{L}*|' +
  `plan(?=\\s*([.,;:!?]|$)|\\s+(nauki|pracy|dzia[lł]ania|na|for|of)${E}))`;
// "commit hook", "quiz component": the noun only describes a piece of code.
const CODE_NOUN = '(hook|component|komponent|function|funkcj|class|klas|service|serwis|handler|parser|script|skrypt|card|view|' +
  'widok|table|tabel|page|stron|form|button|przycisk|selector|generator|api|endpoint|test|module|modu[lł]|code|kod)';
const NOT_CODE = new RegExp(`^([\\s,:]+${FILL}${E})*[\\s,:]+${NOT_CODE_NOUN}${E}(?!\\s+${CODE_NOUN})`, 'iu');
// "Napisz mi, co robi ta funkcja" asks for an explanation; "napisz, co trzeba" and "napisz jak
// najszybciej" do not.
const EXPLAIN_VERB = /^(napisz|(mo[zż]esz|m[oó]g[lł]by[sś]|mog[lł]aby[sś])\s.*napisa[cć])$/iu;
const EXPLAIN = new RegExp(`^([\\s,:]+${FILL}${E})*[\\s,:]+(co(?!\\s+(trzeba|potrzeba|brakuje|nale[zż]y))|jak(?!\\s+naj)|dlaczego|czemu|` +
  `czym|czy|kiedy|gdzie|sk[aą]d|po\\s+co|ile|kt[oó]r\\p{L}+)${E}`, 'iu');
const BUILD_IT = /^build\s+(the|this|my)$/i; // compiling, not writing
const PROJECT = new RegExp(`^\\s+(project|solution|repo|image|docs)${E}(?!\\s+${CODE_NOUN})`, 'iu');
// "Implement the quiz" is about code whatever the noun is.
const CODE_VERB = /^(implement|refactor|rewrite|code|convert|zaimplementuj|zakoduj|zrefaktor)/iu;
// "Add a quiz to the lesson page" is a feature; "add a summary to the journal" and "dodaj
// wyjaśnienie, skąd…" are texts.
const ADD_VERB = /^(add|build)(?!\p{L})|(dodaj|dopisz|doda[cć]|dopisa[cć])$/iu;
const FEATURE = new RegExp(`^([\\s,:]+${FILL}${E})*[\\s,:]+${TEXT_NOUN}${E}(?!\\s*([.,;:!?]|$)|` +
  `\\s+((of|about|o)\\s+)?(what|why|how|where|co|jak|dlaczego|czemu|sk[aą]d)${E}|` +
  '\\s+(to|do)\\s+((the|my|our|learning|mojego)\\s+)*(journal|dziennik))', 'iu');
// The verbs of "en-name" are nouns as often ("fix works", "update zrobiony"), so they need a name from
// the code right after them: splitLine, parse_line, src/csv.js, run().
const NAME = /^\s+([\w$]*[a-z0-9][A-Z]|\w+_\w|[\w$./\\-]+\.[a-z]{1,4}(?![\w.])|[\w$.]+\(\))/;
const isNotCode = (verb, after) =>
  (NOT_CODE.test(after) && !CODE_VERB.test(verb) && !(ADD_VERB.test(verb) && FEATURE.test(after))) || (EXPLAIN_VERB.test(verb) && EXPLAIN.test(after)) ||
  (BUILD_IT.test(verb) && PROJECT.test(after));

// Messages that arrive as prompts although nobody typed them: subagent reports, notes from other
// sessions and from the app. One line may introduce them ("… sent a message:").
const AUTOMATIC = /^(?:[^\n<]{1,80}:\s*\n)?\s*<(task-notification|cross-session-message|side-sessions-event|ci-monitor-event|teammate-message)\b/i;
// Context that an editor or the app puts in front of the typed text.
const ADDED_CONTEXT = /^\s*<(ide_\w+|system-reminder)\b[^>]*>[\s\S]*?<\/\1>\s*/i;
const PASTED_BLOCK = /<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content\b[^>]*>/gi;
const PASTED_TAG = /[ \t]*<\/?pasted_content\b[^>]*>[ \t]*\n?/gi;

// The prompt as the user wrote it, and whether the user wrote it at all.
function readPrompt(raw) {
  let text = String(raw || '');
  while (ADDED_CONTEXT.test(text)) text = text.replace(ADDED_CONTEXT, '');
  return { text: text.trim(), automatic: AUTOMATIC.test(text) };
}
const withoutPasteTags = (text) => text.replace(PASTED_TAG, '').trim();

// What the user pasted is not what they ask for: pasted blocks, fenced and indented code, quotes,
// comment lines and the text of inline code are removed before the gate looks at the prompt. A
// paste with nothing typed around it is the request itself.
function stripPasted(prompt) {
  const typed = prompt.replace(PASTED_BLOCK, ' ');
  return (typed.trim() ? typed : withoutPasteTags(prompt))
    .replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[^\n]*$/gm, ' ')
    .replace(/^[ \t]*(```|~~~)[\s\S]*$/m, ' ') // an unclosed fence runs to the end
    .replace(/`[^`\n]*`/g, ' inlineCode ') // its place stays: "fix `splitLine`" is an order
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .filter((line) => !/^(\s{4,}|\t)\S/.test(line) && !/^\s*(>|\/\/|#|--\s)/.test(line)) // "* item" is a list, not a comment
    .join('\n');
}

// "I want to build a parser", "let me write the code myself": the verb is the user's own only
// when "I" or "we" is its subject, right before it. "I give up, write it" is still an order.
const ADVERB = '(\\s+(really|first|still|just|also|probably|then|actually))?';
const AUX = '(\\s+(want|wanted|need|needed|have|plan|try|tried|would\\s+like|am\\s+going|are\\s+going|will|would|can|could|' +
  'should|must|might|shall)(\\s+to)?|\'ll|\'d(\\s+like\\s+to)?|\'m\\s+going\\s+to|\'re\\s+going\\s+to)';
// Uppercase "I" may stand right before the verb; a lowercase "i" needs a helper verb, because
// in Polish "i" means "and" ("przeczytaj i napisz").
const SUBJECT_I = new RegExp(`(^|[^\\p{L}'])I${ADVERB}${AUX}?${ADVERB}\\s+$`, 'u');
const SUBJECT_i = new RegExp(`(^|[^\\p{L}'])i${ADVERB}${AUX}${ADVERB}\\s+$`, 'iu');
const SUBJECT_WE = new RegExp(`(^|[^\\p{L}'])(we${ADVERB}${AUX}?${ADVERB}|let\\s+me|let's|lemme)\\s+$`, 'iu');
const SUBJECT_ROOM = 80; // the subject stands right before the verb; a longer prefix only costs time
const firstPerson = (prefix) => {
  const near = prefix.slice(-SUBJECT_ROOM);
  return SUBJECT_I.test(near) || SUBJECT_i.test(near) || SUBJECT_WE.test(near);
};

// A sentence that asks for information, not for work. "Can you…/czy możesz…" stays a request.
const QUESTION_START = new RegExp(
  `^(how|what|why|when|where|which|who|whose|is|are|was|should|shall|am)${E}(?!\\s+you${E})|` +
  `^(do|does|did)\\s+(i|we|they|it|this|that|these|those|people|my)${E}|` +
  `^(jak|jaki|jaka|jakie|co|czemu|dlaczego|gdzie|kiedy|kt[oó]ry|kt[oó]ra|kt[oó]re|ile|po\\s+co)${E}|` +
  `^czy${E}(?!\\s+(mo[zż]esz|m[oó]g[lł]by[sś]|mog[lł]aby[sś]|dasz\\s+rad[eę]|zrobisz|napiszesz|poprawisz|naprawisz))`,
  'iu');

// The user's own pattern is compiled without the `u` flag, so plain regexes keep working.
function gate(cfg, flags = '') {
  if (cfg.gateRegex) {
    try {
      return new RegExp(cfg.gateRegex, 'i' + flags);
    } catch (err) {
      logError('gate_regex', err);
    }
  }
  return new RegExp(DEFAULT_GATE, 'iu' + flags);
}

const POLITE_REQUEST = /^(can|could|would|will)\s+you\b|^(czy\s+)?(mo[zż]esz|m[oó]g[lł]by[sś]|mog[lł]aby[sś]|zrobisz|napiszesz|poprawisz|naprawisz)/iu;
// Leading fillers. The Polish "i" (and) only in lowercase: "I am tired…" is not "i" + "am…?".
const FILLER = /^([\s"'„“(*_-]+|(a|no|ok|okej|dobra|so|and|but|ok so)[,\s]+)+/iu;
const stripFiller = (s) => s.replace(FILLER, '').replace(/^i[,\s]+/u, '').replace(FILLER, '');

// An information question ("how do I fix this?", "czy powinienem dopisać test?"), as opposed to
// a request phrased as a question ("can you write it?") or an order with a question mark.
function isQuestion(sentence, re) {
  const s = stripFiller(sentence.trim());
  if (POLITE_REQUEST.test(s)) return false;
  if (QUESTION_START.test(s)) return true;
  if (!/\?\s*$/.test(s)) return false;
  const m = s.match(re);
  return Boolean(m && m.index > 0); // "napisz to?" starts with the order itself
}

// The rule by which some sentence of the prompt asks for ready-made code, or null. A match counts unless the
// sentence is an information question, the verb belongs to the user ("I need to implement…") or
// what is asked for is not code ("create a commit").
function gateRule(cfg, prompt) {
  const re = gate(cfg);
  const all = gate(cfg, 'g');
  // Clauses, not just sentences: "I give up, write it" and "I tried; now fix it" hold two.
  const sentences = stripPasted(prompt)
    .replace(/[^\S\n]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n') // long runs of blanks make the patterns below slow
    .split(/(?<=[.!?…;,:])\s+|\n+|\s+(?=(but|so|ale|wi[eę]c|tylko)\s)/iu)
    .filter((s) => s && s.trim() && !/^(but|so|ale|wi[eę]c|tylko)$/iu.test(s.trim()));
  for (const [i, s] of sentences.entries()) {
    if (!re.test(s) || isQuestion(s, re)) continue;
    for (const m of s.matchAll(all)) {
      if (firstPerson(s.slice(0, m.index))) continue;
      if (cfg.gateRegex) return 'custom';
      // The object may stand in the next clause: "Napisz mi, co robi ta funkcja".
      const after = `${s.slice(m.index + m[0].length)} ${sentences[i + 1] || ''}`;
      if (isNotCode(m[0], after)) continue;
      const rule = ruleAt(s, m.index);
      if (rule !== 'en-name' || NAME.test(after)) return rule;
    }
  }
  return null;
}

module.exports = { DEFAULT_GATE, readPrompt, withoutPasteTags, stripPasted, gate, isQuestion, gateRule };
