'use strict';
// Shared state, config, git and message helpers for the mentor hooks.
// Hooks run as `node <script>` with the hook input as JSON on stdin.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const DATA_DIR = process.env.CLAUDE_PLUGIN_DATA || path.join(os.homedir(), '.claude', 'mentor-data');
const STATE_DIR = path.join(DATA_DIR, 'state');
const LEGACY_STATE_FILE = path.join(DATA_DIR, 'state.json');
const EVENTS_FILE = path.join(DATA_DIR, 'events.jsonl');
const PRUNE_STAMP = path.join(DATA_DIR, 'events.pruned');
const LEARNING_FILE = path.join(DATA_DIR, 'LEARNING.md');
const ERROR_FILE = path.join(DATA_DIR, 'errors.log');
const MARKER = '.mentor';

const MAX_HINT = 4;
// A gap between interactions longer than this counts only up to this much as work time.
const IDLE_MS = 60 * 60000;
// Hook output is capped at 10,000 characters: a longer text reaches the model as a file path
// and a short preview, so everything the hooks say has to fit.
const CONTEXT_LIMIT = 9500;
const MAX_UNTRACKED_BYTES = 512 * 1024;
const SESSIONS_KEPT = 5;
const TREES_KEPT = 4;
const MAX_ERROR_BYTES = 256 * 1024;
// From this pause of the day on, /mentor:off wants a longer reason.
const PAUSES_BEFORE_LONG_REASON = 2;
const LONG_REASON = 40;
// git's well-known empty tree, the diff base for a repository without commits.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
// Bumped when the way snapshots are hashed changes; older baselines are taken again.
const SNAPSHOT_V = 3;
// Beyond this many changed lines, in one file or in the whole tree, files are compared by the
// number of lines only: the state file is read on every tool call and has to stay small.
const MAX_LINE_HASHES = 2000;
const MAX_TREE_HASHES = 20000;
const LINE_HASH = 8; // characters
const RENAME_TRIES = 5;
const LOCK_WAIT_MS = 2000;
const LOCK_STALE_MS = 25000; // longer than the slowest hook (timeout 20 s), so a live lock is never taken over

const LEVELS = {
  en: ['none', 'direction', 'concept', 'API', 'sketch'],
  pl: ['brak', 'kierunek', 'koncept', 'API', 'szkic'],
};
// What Claude may reveal at each level (model-facing, English).
const LEVEL_SCOPE = [
  'no hints yet: questions about the plan only',
  'direction: where in the repo to look and which question to ask, no names of APIs or patterns',
  'concept: the idea or pattern that solves it and why, plus a link to official docs, no task-specific code',
  'API: the concrete functions, types or signatures to use and how they fit, no assembled solution',
  'sketch: a skeleton or pseudocode with the key lines left as TODO for the user, never a complete working solution',
];

// Kinds of work, each with its own rules. "normal" is not a mode in the state: it is a pause
// without an end (/mentor:mode normal <reason>), so it is logged and counted like one.
const MODES = ['practice', 'guided', 'debug', 'read', 'explain'];
const MODE_SCOPE = {
  // Generation-then-comprehension and hybrid code-explanation scored well in Anthropic's study
  // (https://www.anthropic.com/research/AI-assistance-coding-skills): code is fine when understanding follows.
  explain: 'explain: you may write code and edit files. With every piece of code explain why it is written this ' +
    'way, then ask one question that checks the user understands it (what it returns for a given input, why a ' +
    'condition is where it is, where it could break) and wait for the answer before the next piece. No gate',
  practice: 'practice: the user solves it; answer questions and give hints on the ladder, never the solution',
  guided: 'guided: lead step by step. Break the task into small steps and give one at a time as a question or a ' +
    'small goal; check the user\'s answer before the next step. Still no code for the user\'s task',
  debug: 'debug: teach the debugging loop. Ask for the symptom and the user\'s hypothesis, propose one experiment ' +
    '(a log, a breakpoint, a test) the user runs, analyse the result together, repeat. The fix comes from the user. ' +
    'The try-first gate opens with a hypothesis (/mentor:try) or with the user\'s own experiment in the code',
  read: 'read: understanding existing code. Explain freely and in depth, trace the flow with the user, then ask them ' +
    'to predict what a change would do or to explain a part back in their own words. No gate; edits stay blocked',
};
// Events carry this version, so later readers can tell old shapes from new ones.
const EVENT_V = 2;
// What the skill trend is made of. These outlive keep_days, but only as topics, dates and numbers.
const RESULT_TYPES = ['task_done', 'checkpoint_done'];
const RESULT_TEXT = ['title', 'learned', 'scope'];
// Fields of events that may hold the user's text: prompts, commands and hypotheses (kept only with
// log_text), titles, reasons and notes the review shows, names of files.
const TEXT_FIELDS = ['prompt', 'text', 'arg', 'command', 'target', 'why', 'title', 'task', 'reason', 'learned', 'file', 'scope'];

// Generated files, lock files and build output do not count as the user's attempt and stay out of
// the review diff. gitignore-like: a leading "/" (or a slash inside) anchors at the repo root, so
// /build/ skips the build output but not scripts/build/. Ignored files are left out by git anyway.
const DEFAULT_IGNORE = [
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'Cargo.lock',
  'poetry.lock', 'Pipfile.lock', 'composer.lock', 'Gemfile.lock', 'go.sum',
  '/dist/', '/build/', '/out/', '/coverage/', '/target/',
  'node_modules/', '.next/', '.nuxt/', '.angular/', '.cache/', '__pycache__/', '.nyc_output/', '.pytest_cache/', '.turbo/',
  '*.log', '*.map', '*.min.js', '*.pyc', '.DS_Store', MARKER,
];

// Word boundaries that know Polish letters: JS `\b` treats ę, ż… as non-word characters,
// so `\bnapisz\b` would also match the first-person "napiszę".
const B = '(?<![\\p{L}\\p{N}_])';
const E = '(?![\\p{L}\\p{N}_])';
// Built-in pattern for "do it for me" prompts, Polish (with and without diacritics) and English.
// Imperatives only; questions are filtered out separately (see isQuestion).
const DEFAULT_GATE = [
  `${B}(napisz|zaimplementuj|zakoduj|wygeneruj|dopisz|przepisz|napraw|stw[oó]rz|utw[oó]rz|doko[nń]cz|uzupe[lł]nij|` +
    `rozwi[aą][zż]|dodaj|zrefaktoryzuj|zrefaktoruj|przer[oó]b)${E}`,
  `${B}popraw${E}(?!\\s+mnie)`,
  `${B}(daj|poka[zż])\\s+(mi\\s+)?(ca[lł]y\\s+kod|gotowy\\s+kod|gotowca|gotowe|rozwi[aą]zanie)${E}`,
  `${B}zr[oó]b\\s+(to|mi\\s+to|za\\s+mnie)${E}`, // "zrób mi review" is not a request for code
  `${B}(mo[zż]esz|m[oó]g[lł]by[sś]|mog[lł]aby[sś])\\s+(mi\\s+)?(to\\s+)?(napisa[cć]|zaimplementowa[cć]|naprawi[cć]|poprawi[cć]|` +
    `dopisa[cć]|stworzy[cć]|doko[nń]czy[cć]|zrobi[cć]|rozwi[aą]za[cć]|doda[cć]|przerobi[cć]|zrefaktoryzowa[cć])${E}`,
  `${B}(napiszesz|naprawisz|poprawisz|zrobisz|dopiszesz)\\s+(mi|to)${E}`,
  `${B}zmie[nń]\\s+(mi\\s+)?(to|ten|t[eę]|tego|go|j[aą])${E}`,
  `${B}zr[oó]b\\s+reszt[eę]${E}`,
  `${B}potrzebuj[eę]\\s+(gotowego|gotowy|ca[lł]ego|ca[lł]y)\\s+(kodu|kod|rozwi[aą]zania|rozwi[aą]zanie)${E}`,
  `${B}(wy[sś]lij|pode[sś]lij|przy[sś]lij|wklej)\\s+(mi\\s+)?(ca[lł]y\\s+|gotowy\\s+|gotowe\\s+)?` +
    `(kod|rozwi[aą]zanie|gotowca|implementacj[eę]|funkcj[eę]|klas[eę])${E}`,
  `${B}(write|create|build|add|implement|refactor|rewrite|complete|generate|code|convert|change|update|make)\\s+(me\\s+)?` +
    `(it|this|that|the|a|an|my|some|missing|new|up|these|those)${E}`,
  `${B}code\\s+(it|this|that)\\s+up${E}`,
  `${B}(give|send)\\s+me\\s+(the\\s+|a\\s+|an\\s+)?(\\w+\\s+)?(code|solution|implementation|fix|function|class|component|method|script|snippet|test)${E}`,
  `${B}show\\s+me\\s+(the\\s+)?(solution|implementation|fixed\\s+code|full\\s+code|complete\\s+code)${E}`,
  `${B}(fix|solve|finish)\\s+(it|this|that)${E}`,
  `${B}(do|finish|write)\\s+the\\s+rest${E}`,
  `${B}make\\s+it\\s+work${E}`,
  `${B}(just|please)\\s+do\\s+it${E}`,
  `${B}do\\s+it\\s+for\\s+me${E}`,
].join('|');

// What may be asked for although the verb is on the list: things that are not the user's code. Read
// right after the verb. A closed list on purpose: whatever is not on it still stops.
const FILL = '(mi|nam|me|us|prosz[eę]|please|jeszcze|teraz|now|do|w|na|the|a|an|my|our|new|short|brief|quick|small|' +
  'm[oó]j|moj[aąeę]|moje|now[aąeęy]|kr[oó]tk\\p{L}+|kr[oó]tko|zwi[eę][zź]\\p{L}+|szybk\\p{L}+|ma[lł][aąeęy])';
const NOT_CODE_NOUN = '(commit\\p{L}*|prs?|pull\\s+requests?|branch\\p{L}*|ga[lł][aą][zź]|ga[lł][eę]zi\\p{L}*|' +
  'summary|podsumowani\\p{L}+|streszczeni\\p{L}+|explanation|wyja[sś]nieni\\p{L}+|quiz\\p{L}*|pyta(nie|nia|[nń])|' +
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
const isNotCode = (verb, after) => (NOT_CODE.test(after) && !CODE_VERB.test(verb)) || (EXPLAIN_VERB.test(verb) && EXPLAIN.test(after)) ||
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
// comment lines and inline code are removed before the gate looks at the prompt. A paste with
// nothing typed around it is the request itself.
function stripPasted(prompt) {
  const typed = prompt.replace(PASTED_BLOCK, ' ');
  return (typed.trim() ? typed : withoutPasteTags(prompt))
    .replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[^\n]*$/gm, ' ')
    .replace(/^[ \t]*(```|~~~)[\s\S]*$/m, ' ') // an unclosed fence runs to the end
    .replace(/`[^`\n]*`/g, ' ')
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

const MESSAGES = {
  pl: {
    gateBlocked:
      '🧭 Mentor: najpierw Twoja próba. {why}\n' +
      "Prośba o gotowy kod nie poszła do Claude'a. Możesz:\n" +
      '  • /mentor:hint — wziąć kolejny poziom podpowiedzi\n' +
      '  • /mentor:try <hipoteza> — opisać własną diagnozę albo to, co już zrobiłeś (bez edycji plików)\n' +
      '  • zapisać w kodzie choćby szkic, a potem poprosić o review\n' +
      '  • /mentor:wrong — jeśli to nie była prośba o kod (zapiszę fałszywą blokadę i przepuszczę następny prompt)\n' +
      '  • /mentor:off <powód> — zrobić przerwę na {min} min (trafia do przeglądu tygodnia)',
    whyTask: 'Od startu zadania „{task}” w kodzie zmieniło się {n} z wymaganych {need} linii.',
    whyDebug: 'Debugowanie: zacznij od hipotezy, /mentor:try <co podejrzewasz i jak to sprawdzisz>, albo od własnego eksperymentu w kodzie ({n} z {need} linii).',
    wrongNoted: '🧭 Zapisane jako fałszywa blokada. Następny prompt przejdzie bez bramki — wyślij go jeszcze raz.',
    wrongNothing: '🧭 W tym repo nie było ostatnio blokady do odwołania.',
    modeSet: '🧭 Tryb: {mode}.',
    modeUnknown: '🧭 Tryby: practice, guided, debug, read, explain, normal <powód>. Teraz: {mode}.',
    taskMode: 'tryb {mode}',
    taskBadMode: '⚠️ nieznany tryb „{mode}” (do wyboru: {modes})',
    taskModeInferred: 'tryb {mode} (z tytułu; zmiana: /mentor:mode)',
    taskScope: 'Twoja część: {scope} — resztę może pisać Claude',
    taskTopics: 'tematy: {topics}',
    taskScopeNoMatch: '⚠ {scope} nie pasuje do żadnego pliku w repo (literówka?) — poza zakresem Claude może edytować',
    taskSuggest: 'pełniej: /mentor:task {title} #<temat> --mine <twoja część>',
    taskDoneExplain: ' · {lines} linii z trybu explain (kod Claude\'a)',
    taskDoneScope: ' · w Twojej części {mine} z {all} linii',
    explainNeedsTask: '🧭 Tryb explain dotyczy jednego zadania: /mentor:task <tytuł> --mode explain albo najpierw /mentor:task.',
    explainEnded: ' Explain zakończony: {lines} linii Claude\'a, nie liczę ich jako Twoje.',
    checkpointExpired: '🧭 Sprawdzian „{topic}” wygasł po {hours} h bez wyniku; zapisany jako niedokończony.',
    checkpointUsage: '🧭 /mentor:checkpoint <temat> zaczyna sprawdzian bez AI, /mentor:checkpoint done <rozwiązane>/<wszystkie> go kończy.',
    checkpointStarted: '🧭 Sprawdzian bez AI: {topic}. Claude da zadania i nie będzie podpowiadał. Koniec: /mentor:checkpoint done N/M [minuty] — czas liczę do wklejenia odpowiedzi, chyba że podasz własny.',
    checkpointDone: '🧭 Sprawdzian {topic}: {solved}/{total} w {min} min, zapisany. Inny czas? /mentor:checkpoint done {solved}/{total} <minuty> przy następnym.',
    checkpointNone: '🧭 Nie trwa żaden sprawdzian. Zacznij: /mentor:checkpoint <temat>.',
    modeNormal: '🧭 Tryb normalny w tym repo, bez limitu czasu. Powód: {reason}. Powrót: /mentor:on albo /mentor:mode practice.',
    modeNeedsReason: '🧭 Mentor: tryb normalny też wymaga powodu, np. /mentor:mode normal rutynowa migracja.',
    hintSet: '🧭 Podpowiedź ustawiona na {n}/{max} · {name}',
    hintReset: '🧭 Drabina od zera.',
    forgotten: '🧭 Log: usunięto {n} zdarzeń.',
    forgottenText: '🧭 Log: usunięto treść z {n} zdarzeń (zostały typy, czasy, liczby, tematy i nazwy repo).',
    forgetUsage: '🧭 /mentor:forget all | /mentor:forget <dni> (starsze niż N dni) | /mentor:forget text (sama treść).',
    whySession: 'Od początku tej sesji w kodzie zmieniło się {n} z wymaganych {need} linii (pliki generowane i lockfile się nie liczą).',
    offNeedsReason: '🧭 Mentor: podaj powód przerwy, np. /mentor:off pilny hotfix. Powód trafia do przeglądu tygodnia.',
    offNeedsLonger: '🧭 Mentor: to {n}. przerwa dzisiaj. Opisz powód pełniej, co najmniej {need} znaków: co jest pilne i czemu teraz.',
    taskNeedsTitle: '🧭 Mentor: podaj nazwę zadania, np. /mentor:task walidacja formularza.',
    tryNeedsText: '🧭 Mentor: opisz swoją próbę albo hipotezę choć jednym pełnym zdaniem, np. /mentor:try podejrzewam, że subskrypcja nie jest odnawiana po zmianie trasy.',
    tryAccepted: '🧭 Próba zapisana. Bramka dla „{task}” otwarta.',
    paused: '🧭 Mentor wstrzymany w tym repo do {time}. Powód: {reason}',
    resumed: '🧭 Mentor znów aktywny.',
    alreadyActive: '🧭 Mentor był aktywny.',
    taskStarted: '🧭 Zadanie: {task}. Podpowiedzi od zera.',
    taskUpdated: '🧭 Zadanie uzupełnione: {task}. Podpowiedzi zostają: {n}/{max}.',
    taskAbandoned: 'Poprzednie zadanie „{task}” porzucone (podpowiedzi {n}/{max}); do trendu wchodzą tylko zamknięte przez /mentor:done',
    hintLevel: '🧭 Podpowiedź {n}/{max} · {name}',
    hintMax: '🧭 Podpowiedź {max}/{max} · szkic (wyżej drabina nie sięga)',
    taskDone: '🧭 Zamknięte: {task} · podpowiedzi {n}/{max} · {min} min pracy',
    taskDonePaused: ' · {lines} linii z pauzy (nie liczę jako Twoje)',
    noTask: '🧭 Brak otwartego zadania w tym repo.',
    bashAsk: 'Mentor: ta komenda wygląda na zapis do plików. Zgódź się tylko, jeśli to Twoja decyzja.',
    enabled: '🧭 Mentor włączony w tym repo.',
    disabled: '🧭 Mentor wyłączony w tym repo.',
    disabledMarker: '🧭 Mentor zostaje włączony: w repo jest plik .mentor. Usuń go sam, jeśli chcesz wyłączyć.',
    activationAlways: '🧭 Mentor działa w każdym repo (activation = always). Przerwa: /mentor:off <powód>; tryb per repo: ustaw activation = marker w /config.',
    inactive: '🧭 Mentor nie jest włączony w tym repo (activation = marker). Włącz: /mentor:enable albo plik .mentor w korzeniu repo.',
  },
  en: {
    gateBlocked:
      '🧭 Mentor: your attempt first. {why}\n' +
      'The request for ready-made code was not sent to Claude. You can:\n' +
      '  • /mentor:hint — take the next hint level\n' +
      '  • /mentor:try <hypothesis> — describe your own diagnosis or what you already did (no file edits needed)\n' +
      '  • write even a rough draft in the code, then ask for a review\n' +
      '  • /mentor:wrong — if it was not a request for code (logged as a false block; your next prompt goes through)\n' +
      '  • /mentor:off <reason> — pause for {min} min (shows up in the weekly review)',
    whyTask: 'Since task "{task}" started, {n} of the required {need} lines of code have changed.',
    whyDebug: 'Debugging: start with a hypothesis, /mentor:try <what you suspect and how you will check it>, or with your own experiment in the code ({n} of {need} lines).',
    wrongNoted: '🧭 Logged as a false block. Your next prompt skips the gate — send it again.',
    wrongNothing: '🧭 No recent block in this repo to take back.',
    modeSet: '🧭 Mode: {mode}.',
    modeUnknown: '🧭 Modes: practice, guided, debug, read, explain, normal <reason>. Now: {mode}.',
    taskMode: 'mode {mode}',
    taskBadMode: '⚠️ unknown mode "{mode}" (choose from: {modes})',
    taskModeInferred: 'mode {mode} (from the title; change with /mentor:mode)',
    taskScope: 'your part: {scope} — Claude may write the rest',
    taskTopics: 'topics: {topics}',
    taskScopeNoMatch: '⚠ {scope} matches no file in the repo (a typo?) — Claude may edit everything outside the scope',
    taskSuggest: 'fuller: /mentor:task {title} #<topic> --mine <your part>',
    taskDoneExplain: ' · {lines} lines from explain mode (Claude\'s code)',
    taskDoneScope: ' · {mine} of {all} lines in your part',
    explainNeedsTask: '🧭 Explain mode is for one task: /mentor:task <title> --mode explain, or start a task first.',
    explainEnded: ' Explain ended: {lines} lines by Claude, not counted as yours.',
    checkpointExpired: '🧭 Checkpoint "{topic}" expired after {hours} h without a result; recorded as unfinished.',
    checkpointUsage: '🧭 /mentor:checkpoint <topic> starts a test without AI, /mentor:checkpoint done <solved>/<total> ends it.',
    checkpointStarted: '🧭 Checkpoint without AI: {topic}. Claude gives the exercises and no hints. End: /mentor:checkpoint done N/M [minutes] — timed until you paste the answers, unless you give your own time.',
    checkpointDone: '🧭 Checkpoint {topic}: {solved}/{total} in {min} min, recorded. Different time? Give it next time: /mentor:checkpoint done {solved}/{total} <minutes>.',
    checkpointNone: '🧭 No checkpoint in progress. Start one: /mentor:checkpoint <topic>.',
    modeNormal: '🧭 Normal mode in this repo, no time limit. Reason: {reason}. Back: /mentor:on or /mentor:mode practice.',
    modeNeedsReason: '🧭 Mentor: normal mode needs a reason too, e.g. /mentor:mode normal routine migration.',
    hintSet: '🧭 Hint set to {n}/{max} · {name}',
    hintReset: '🧭 The ladder starts from zero.',
    forgotten: '🧭 Log: {n} events removed.',
    forgottenText: '🧭 Log: text removed from {n} events (types, times, numbers, topics and repo names stay).',
    forgetUsage: '🧭 /mentor:forget all | /mentor:forget <days> (older than N days) | /mentor:forget text (only the text).',
    whySession: 'Since this session started, {n} of the required {need} lines of code have changed (generated files and lock files do not count).',
    offNeedsReason: '🧭 Mentor: give a reason for the pause, e.g. /mentor:off urgent hotfix. It shows up in the weekly review.',
    offNeedsLonger: '🧭 Mentor: this is pause no. {n} today. Describe the reason more fully, at least {need} characters: what is urgent and why now.',
    taskNeedsTitle: '🧭 Mentor: name the task, e.g. /mentor:task form validation.',
    tryNeedsText: '🧭 Mentor: describe your attempt or hypothesis in at least one full sentence, e.g. /mentor:try I suspect the subscription is not renewed after the route changes.',
    tryAccepted: '🧭 Attempt recorded. The gate for "{task}" is open.',
    paused: '🧭 Mentor paused in this repo until {time}. Reason: {reason}',
    resumed: '🧭 Mentor is active again.',
    alreadyActive: '🧭 Mentor was already active.',
    taskStarted: '🧭 Task: {task}. Hints start from zero.',
    taskUpdated: '🧭 Task updated: {task}. Hints stay at {n}/{max}.',
    taskAbandoned: 'Previous task "{task}" abandoned (hints {n}/{max}); only tasks closed with /mentor:done enter the trend',
    hintLevel: '🧭 Hint {n}/{max} · {name}',
    hintMax: '🧭 Hint {max}/{max} · sketch (the ladder ends here)',
    taskDone: '🧭 Closed: {task} · hints {n}/{max} · {min} min of work',
    taskDonePaused: ' · {lines} lines from a pause (not counted as yours)',
    noTask: '🧭 No open task in this repo.',
    bashAsk: 'Mentor: this command looks like it writes files. Allow it only if it is your call.',
    enabled: '🧭 Mentor enabled in this repo.',
    disabled: '🧭 Mentor disabled in this repo.',
    disabledMarker: '🧭 Mentor stays on: the repo has a .mentor file. Remove it yourself to turn mentor mode off here.',
    activationAlways: '🧭 Mentor runs in every repo (activation = always). Pause: /mentor:off <reason>; per-repo mode: set activation = marker in /config.',
    inactive: '🧭 Mentor is not enabled in this repo (activation = marker). Turn it on: /mentor:enable or a .mentor file at the repo root.',
  },
};

function option(key, fallback) {
  const v = process.env['CLAUDE_PLUGIN_OPTION_' + key.toUpperCase()];
  return v === undefined || v === '' ? fallback : v;
}

function intOption(key, fallback, min, max) {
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
    offMinutes: intOption('off_minutes', 30, 5, 240),
    focusTopics: option('focus_topics', ''),
    bashGuard: guardMode(),
    gateRegex: option('gate_regex', ''),
    activation: option('activation', 'always') === 'marker' ? 'marker' : 'always',
    minLines: intOption('attempt_min_lines', 3, 1, 100),
    ignore: String(option('attempt_ignore', '')).split(',').map((s) => s.trim()).filter(Boolean),
    keepDays: intOption('keep_days', 90, 7, 3650),
    chatCodeLines: intOption('chat_code_lines', 15, 3, 500),
    logText: !isOff(option('log_text', 'false')),
    // explain is per task only, never a default
    defaultMode: MODES.includes(option('default_mode', 'practice')) && option('default_mode', 'practice') !== 'explain'
      ? option('default_mode', 'practice') : 'practice',
  };
}

// The user's text goes into the log only with log_text on; otherwise only its length, so the log
// never holds code or confidential prompts. The journal (written by the user and Claude) is separate.
function logText(cfg, text, field = 'text', limit = 200) {
  const s = String(text || '');
  return cfg.logText ? { [field]: s.slice(0, limit) } : { [field + 'Chars']: s.length };
}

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

// True when some sentence of the prompt asks Claude to do the work. A match counts unless the
// sentence is an information question, the verb belongs to the user ("I need to implement…") or
// what is asked for is not code ("create a commit").
function asksForCode(cfg, prompt) {
  const re = gate(cfg);
  const all = gate(cfg, 'g');
  // Clauses, not just sentences: "I give up, write it" and "I tried; now fix it" hold two.
  const sentences = stripPasted(prompt)
    .replace(/[^\S\n]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n') // long runs of blanks make the patterns below slow
    .split(/(?<=[.!?…;,:])\s+|\n+|\s+(?=(but|so|ale|wi[eę]c|tylko)\s)/iu)
    .filter((s) => s && s.trim() && !/^(but|so|ale|wi[eę]c|tylko)$/iu.test(s.trim()));
  return sentences.some((s, i) => {
    if (!re.test(s) || isQuestion(s, re)) return false;
    return [...s.matchAll(all)].some((m) => {
      if (firstPerson(s.slice(0, m.index))) return false;
      // The object may stand in the next clause: "Napisz mi, co robi ta funkcja".
      const after = `${s.slice(m.index + m[0].length)} ${sentences[i + 1] || ''}`;
      return Boolean(cfg.gateRegex) || !isNotCode(m[0], after);
    });
  });
}

function t(cfg, key, vars = {}) {
  return MESSAGES[cfg.lang][key].replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : k === 'max' ? String(MAX_HINT) : ''));
}

function levelName(cfg, n) {
  return LEVELS[cfg.lang][n];
}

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

// quotePath=false keeps non-ASCII file names readable instead of octal escapes.
function git(dir, args, input) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
  });
}

const pathKey = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

// The working tree a directory is in and the git dir its worktrees share; null outside git.
function repoOf(dir) {
  try {
    const [top, common] = git(dir, ['rev-parse', '--show-toplevel', '--git-common-dir']).split('\n');
    return top ? { top: path.resolve(top), common: pathKey(fs.realpathSync.native(path.resolve(dir, common))) } : null;
  } catch {
    return null;
  }
}

// Whether `dir` is in the working tree `top`. Runs before every tool call, so no git process.
function isInTree(dir, top) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (pathKey(d) === pathKey(top)) return true;
    if (path.dirname(d) === d || fs.existsSync(path.join(d, '.git'))) return false;
  }
}

// The project is the repository root, so a session opened in repo/src shares the task and the
// pause with one opened in repo/. Outside git it is the project directory itself.
// `home` is where the session started and names the project; `dir` is the working tree the
// session is in now, another one after it has moved to a worktree of the same repository.
function project(input) {
  const start = path.resolve(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  const repo = repoOf(start);
  const home = repo ? repo.top : start;
  let dir = home;
  if (repo && input.cwd && !isInTree(input.cwd, home)) {
    const here = repoOf(input.cwd);
    if (here && here.common === repo.common && pathKey(here.top) !== pathKey(home)) dir = here.top;
  }
  const key = pathKey(home);
  return { home, dir, key, id: sha1(key).slice(0, 10), name: path.basename(home), git: Boolean(repo) };
}

// One state file per project: two sessions in different repos never overwrite each other.
function stateFile(proj) {
  return path.join(STATE_DIR, proj.id + '.json');
}

// The single state.json of 0.2 is read once per project as a migration.
function legacyState(proj) {
  try {
    const s = JSON.parse(fs.readFileSync(LEGACY_STATE_FILE, 'utf8'));
    const pick = (map) => (map ? map[proj.key] || null : null);
    return { pause: pick(s.pauses), task: pick(s.tasks) };
  } catch {
    return {};
  }
}

function loadState(proj) {
  let s;
  try {
    s = JSON.parse(fs.readFileSync(stateFile(proj), 'utf8'));
  } catch {
    s = fs.existsSync(stateFile(proj)) ? {} : legacyState(proj);
  }
  return {
    key: proj.key, pause: s.pause || null, task: s.task || null,
    sessions: s.sessions || {}, enabled: Boolean(s.enabled),
    // Explain is per task only (0.7.1): an old repo-wide explain becomes the default again.
    mode: MODES.includes(s.mode) && s.mode !== 'explain' ? s.mode : null,
    passOnce: Boolean(s.passOnce), checkpoint: s.checkpoint || null,
    tree: s.tree || '', trees: s.trees || {},
  };
}

// The open task's own kind of work wins over the repo's.
const modeOf = (cfg, state) => (state.task && state.task.mode) || state.mode || cfg.defaultMode;

// A task title that says what kind of work it is, from strong signals only: "Add error handling"
// or "Exception middleware" is feature work, not debugging.
function inferMode(title) {
  const t = String(title || '').trim();
  const W = '(?![\\p{L}])';
  // "Regression tests for the parser" is writing tests, not chasing a regression.
  if (/^(regression\s+tests?|testy?\s+regresj\p{L}*)(?![\p{L}])/iu.test(t)) return null;
  if (new RegExp(`^(bug|bugfix|b[lł][aą]d|fix)${W}\\s*[:#-]|(^|[^\\p{L}])(bug|bugfix|nie dzia[lł]a|regresj\\p{L}*|regression|` +
    `(zawiesza|wysypuje|sypie|crashuje) si[eę]|si[eę] (zawiesza|wysypuje|sypie|crashuje)|` +
    `b[lł][aą]d (przy|w|podczas|po)|fix the crash|crash(es|ing)? (on|when|after|in))${W}`, 'iu').test(t)) return 'debug';
  if (/(^|[^\p{L}])(zrozumie[cć]|zrozum|understand|jak dzia[lł]a|how does|przeczytaj|poznaj|explore|onboarding)(?![\p{L}])/iu.test(t)) return 'read';
  return null;
}

// Globs typed as one word: commas separate them, `{a,b}` stands for one glob per alternative, and
// the root of the repo (`.`, `./`, `/`) is everything in it.
function splitGlobs(word) {
  const expand = (g) => {
    const m = g.match(/^(.*?)\{([^{}]*)\}(.*)$/);
    return m ? m[2].split(',').flatMap((alt) => expand(m[1] + alt + m[3])) : [g];
  };
  return word.split(/,(?![^{]*\})/).filter(Boolean).flatMap(expand)
    .map((g) => g.replace(/\\/g, '/').replace(/^(\.\/+)+/, ''))
    .map((g) => (/^[./]?$/.test(g) ? '**' : g));
}

// Task options typed after the title: `--mine <glob…>` (the part the user writes; Claude may write
// the rest), `--mode <kind>`, and #tags as topics (`#transfer` marks a transfer exercise).
function parseTaskArgs(cfg, args) {
  const out = { title: [], scope: [], topics: [], mode: null, transfer: false };
  let into = 'title';
  for (const tok of String(args).split(/\s+/).filter(Boolean)) {
    if (tok === '--mine') { into = 'mine'; continue; }
    if (tok.startsWith('--mine=')) { out.scope.push(...splitGlobs(tok.slice(7))); continue; }
    if (tok === '--mode') { into = 'mode'; continue; }
    // #123 is an issue number, not a topic: it stays in the title.
    const tag = tok.match(/^#([\p{L}\p{N}_.+-]+)$/u);
    if (tag && !/^\d+$/.test(tag[1])) {
      const t = tag[1].toLowerCase();
      if (t === 'transfer') out.transfer = true;
      else out.topics.push(t);
      continue;
    }
    if (into === 'mine') { out.scope.push(...splitGlobs(tok)); continue; }
    if (into === 'mode') {
      if (MODES.includes(tok.toLowerCase())) out.mode = tok.toLowerCase();
      else out.badMode = tok;
      into = 'title';
      continue;
    }
    out.title.push(tok);
  }
  const title = out.title.join(' ');
  // A focus topic named in the title as a whole word counts as the task's topic too ("Go" is not in "Algorithm").
  for (const f of String(cfg.focusTopics || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    const word = new RegExp(`(^|[^\\p{L}\\p{N}])${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');
    if (word.test(title) && !out.topics.includes(f)) out.topics.push(f);
  }
  return { ...out, title };
}

function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // A directory name alone covers everything below it.
  return new RegExp(`^${re}(/.*)?$`, process.platform === 'win32' ? 'i' : '');
}

// Whether a repo-relative path is inside the task's scope (the part the user writes). The same
// rules as .gitignore and attempt_ignore: a pattern without a slash (`*.ts`, `parser`) matches at
// any depth, one with a slash (`src/parser/**`, `/build`) is anchored at the repo root.
function inScope(scope, rel) {
  const p = String(rel).replace(/\\/g, '/').replace(/^\.\//, '');
  return (scope || []).some((g) => {
    const pat = g.replace(/\/$/, '');
    const anchored = pat.startsWith('/') || pat.includes('/');
    return globToRegex(anchored ? pat.replace(/^\//, '') : `**/${pat}`).test(p);
  });
}

// Scope patterns that match no file in the repo: most likely a typo, which would silently hand
// the real code to Claude.
function unmatchedScope(proj, scope) {
  if (!proj.git || !scope || !scope.length) return [];
  const files = gitTry(proj.dir, ['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  return scope.filter((g) => !files.some((f) => inScope([g], f)));
}

// The fixed beginning of each glob (`src/parser/**` → `src/parser`), for spotting it in a command.
const scopePrefixes = (scope) => (scope || []).map((g) => g.split(/[*?[]/)[0].replace(/\/$/, '')).filter(Boolean);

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

function saveState(proj, state) {
  ensureDir(STATE_DIR);
  replaceFile(stateFile(proj), JSON.stringify(state, null, 2));
}

function logEvent(proj, type, data = {}) {
  ensureDir();
  const line = JSON.stringify({ v: EVENT_V, ts: new Date().toISOString(), type, project: proj.name, pid: proj.id, ...data });
  fs.appendFileSync(EVENTS_FILE, line + '\n');
}

// /mentor:forget: drops every event, events older than `days`, or only the user's text in them.
function forgetEvents(what, now = Date.now()) {
  if (what === 'all' || what === 'text') fs.rmSync(ERROR_FILE, { force: true }); // an error may quote the input
  if (!fs.existsSync(EVENTS_FILE)) return 0;
  const lines = fs.readFileSync(EVENTS_FILE, 'utf8').split('\n').filter((l) => l.trim());
  let kept = lines;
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

// Serialises read-modify-write of one project's state between sessions in the same repo.
// Never blocks for long: after LOCK_WAIT_MS it goes on without the lock rather than hang a prompt.
function lockState(proj) {
  const file = stateFile(proj) + '.lock';
  const deadline = Date.now() + LOCK_WAIT_MS;
  try {
    ensureDir(STATE_DIR);
  } catch {
    return () => {};
  }
  for (;;) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') return () => {};
      try {
        if (Date.now() - fs.statSync(file).mtimeMs > LOCK_STALE_MS) {
          fs.unlinkSync(file);
          continue;
        }
      } catch {
        // released in the meantime, or it cannot be removed: both end at the deadline
      }
      if (Date.now() > deadline) return () => {};
      sleep(20);
    }
  }
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    try {
      fs.unlinkSync(file);
    } catch {
      // already gone
    }
  };
  process.on('exit', release); // respond() and blockPrompt() end the process directly
  return release;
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

// Mentor mode applies here: always, or with activation = marker only after /mentor:enable or a .mentor file.
function isEnabled(cfg, proj, state) {
  return cfg.activation === 'always' || state.enabled || fs.existsSync(path.join(proj.home, MARKER));
}

function isPaused(state) {
  return Boolean(state.pause && Date.now() < state.pause.until);
}

// Mentor rules are in force: enabled for the project and not paused.
function isActive(cfg, proj, state) {
  return isEnabled(cfg, proj, state) && !isPaused(state);
}

// Remembers that the task has the user's attempt, before the lines it is counted from move.
function noteAttempt(proj, cfg, task) {
  if (task && proj.git && !task.attempted && attemptLines(proj, cfg, task.attemptBaseline || task.baseline) >= cfg.minLines) {
    task.attempted = true;
  }
}

// Starts a pause. The user's work so far stays theirs (it opens the gate if it is enough), and a
// snapshot marks where the pause began, so what appears during it is told apart later.
function startPause(proj, cfg, state, reason, until, indefinite = false) {
  const task = state.task;
  // Explain stops at the pause, or the same lines would count as explainWork and pausedWork.
  if (task) endExplain(proj, cfg, task);
  noteAttempt(proj, cfg, task);
  const { baseline, lines, since } = state.pause || {};
  state.pause = {
    since: since || Date.now(), until, reason, baseline: baseline || (proj.git ? compact(snapshot(proj, cfg)) : null),
    ...(lines ? { lines } : {}), ...(indefinite ? { indefinite: true } : {}),
  };
}

// Books the code that appeared during the pause so far and moves the start of the count to now.
// It may not be the user's: it does not count as their attempt, and the open task records it as
// pausedWork so the review and the weekly stats do not credit it to the user. Called when the
// pause ends, and when a task is closed or opened inside it.
function settlePause(proj, cfg, state) {
  const pause = state.pause;
  if (!pause || !proj.git) return;
  const fresh = compact(snapshot(proj, cfg));
  let lines = 0;
  let files = [];
  if (isCurrent(pause.baseline)) {
    const d = diffSnapshots(pause.baseline, snapshot(proj, cfg, effectiveBase(proj, pause.baseline.base, pause.baseline.at).base));
    lines = d.n;
    files = d.files;
  }
  pause.baseline = fresh;
  for (const s of Object.values(state.sessions)) s.baseline = fresh;
  const task = state.task;
  if (task) task.attemptBaseline = fresh;
  if (!lines) return;
  pause.lines = (pause.lines || 0) + lines;
  if (task) {
    task.pausedWork = (task.pausedWork || 0) + lines;
    task.pausedFiles = [...new Set([...(task.pausedFiles || []), ...files])];
  }
}

// Ends a pause (`/mentor:on`, or on its own when the time is up).
function endPause(proj, cfg, state, auto, now = Date.now()) {
  const pause = state.pause;
  settlePause(proj, cfg, state);
  state.pause = null;
  const task = state.task;
  if (task) {
    task.lastActiveAt = auto ? Math.max(task.lastActiveAt || task.startedAt, pause.until) : now;
    if (task.mode === 'explain') startExplain(proj, cfg, task);
  }
  logEvent(proj, 'resume', { auto, pausedWork: pause.lines || 0, task: task ? task.title : null });
}

// Explain mode is a stretch of one task in which Claude writes code on purpose. Like a pause, the
// code that appears during it is not the user's attempt: it is counted apart as explainWork, and
// such a task is left out of the hint levels and the skill trend.
function startExplain(proj, cfg, task) {
  if ('explainBaseline' in task) return;
  task.explainBaseline = proj.git ? compact(snapshot(proj, cfg)) : null;
}

function endExplain(proj, cfg, task) {
  if (!('explainBaseline' in task)) return 0;
  const b = task.explainBaseline;
  let lines = 0;
  let files = [];
  if (proj.git && isCurrent(b)) {
    const d = diffSnapshots(b, snapshot(proj, cfg, effectiveBase(proj, b.base, b.at).base));
    lines = d.n;
    files = d.files;
    task.attemptBaseline = compact(snapshot(proj, cfg));
  }
  delete task.explainBaseline;
  task.explainUsed = true;
  if (lines) {
    task.explainWork = (task.explainWork || 0) + lines;
    task.explainFiles = [...new Set([...(task.explainFiles || []), ...files])];
  }
  return lines;
}

// The points the user's work is measured from belong to one working tree. When the session moves
// to another worktree the task, the hints and the pause go along; the points are put away with
// the tree and taken out again when the session comes back.
const treeName = (proj) => (proj.dir === proj.home ? '' : proj.dir);
const hasMoved = (proj, state) => proj.git && treeName(proj) !== state.tree;

function followTree(proj, cfg, state, sessionId, now = Date.now()) {
  if (!hasMoved(proj, state)) return false;
  const { task, pause } = state;
  const explaining = Boolean(task && 'explainBaseline' in task);
  const left = { ...proj, dir: state.tree || proj.home };
  if (fs.existsSync(left.dir)) {
    if (explaining) endExplain(left, cfg, task);
    settlePause(left, cfg, state);
    if (!pause) noteAttempt(left, cfg, task);
    state.trees[state.tree] = {
      at: now, sessions: state.sessions, pause: pause && { since: pause.since, baseline: pause.baseline },
      task: task && { startedAt: task.startedAt, baseline: task.baseline, attemptBaseline: task.attemptBaseline },
    };
  }
  state.tree = treeName(proj);
  const saved = state.trees[state.tree] || {};
  delete state.trees[state.tree];
  const kept = Object.entries(state.trees).filter(([dir]) => !dir || fs.existsSync(dir)).sort((a, b) => b[1].at - a[1].at);
  state.trees = Object.fromEntries(kept.slice(0, TREES_KEPT));

  const fresh = compact(snapshot(proj, cfg));
  state.sessions = saved.sessions || {};
  if (task) {
    const known = saved.task && saved.task.startedAt === task.startedAt ? saved.task : { baseline: fresh };
    task.baseline = known.baseline;
    if (known.attemptBaseline) task.attemptBaseline = known.attemptBaseline;
    else delete task.attemptBaseline;
    if (explaining) startExplain(proj, cfg, task);
  }
  if (pause) pause.baseline = saved.pause && saved.pause.since === pause.since ? saved.pause.baseline : fresh;
  if (!hasSessionBaseline(state, sessionId)) state.sessions[sessionId || 'default'] = { at: now, baseline: fresh };
  return true;
}

// Ends an expired pause. Returns true when the state changed.
function expirePause(proj, state, cfg) {
  const pause = state.pause;
  if (!pause || Date.now() < pause.until) return false;
  endPause(proj, cfg || config(), state, true);
  return true;
}

// Adds the time since the last interaction to the task's work time, capped at IDLE_MS
// so a task left open overnight does not count the night. Paused time is not counted.
function touchTask(task, paused, now = Date.now()) {
  const last = task.lastActiveAt || task.startedAt;
  if (!paused) task.activeMs = (task.activeMs || 0) + Math.min(Math.max(0, now - last), IDLE_MS);
  task.lastActiveAt = now;
}

function fmtTime(cfg, ms) {
  return new Date(ms).toLocaleTimeString(cfg.lang === 'pl' ? 'pl-PL' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
}

function headCommit(dir) {
  try {
    return git(dir, ['rev-parse', '--verify', '-q', 'HEAD']).trim() || null;
  } catch {
    return null; // no commits yet
  }
}

function gitTry(dir, args, input) {
  try {
    return git(dir, args, input);
  } catch {
    return '';
  }
}

function isAncestor(dir, a, b) {
  try {
    git(dir, ['merge-base', '--is-ancestor', a, b]);
    return true;
  } catch {
    return false;
  }
}

// The commit to compare against. Starts as the task's (or session's) starting commit, but work
// that came from elsewhere is not the user's attempt: after a branch switch or rebase it moves to
// the merge base, and past the newest merge, commit by another author or commit made before the
// task started (`since`, ms) it moves to that commit.
function effectiveBase(proj, base, since = 0) {
  const dir = proj.dir;
  const head = headCommit(dir);
  if (!base || base === EMPTY_TREE || !head || head === base) return { base, note: null };
  let start = base;
  let note = null;
  if (!isAncestor(dir, base, head)) {
    start = gitTry(dir, ['merge-base', base, head]).trim() || head;
    note = 'HEAD no longer descends from the starting commit (branch switch or rebase)';
  }
  if (start === head) return { base: head, note };
  const email = gitTry(dir, ['config', 'user.email']).trim().toLowerCase();
  for (const line of gitTry(dir, ['log', '--format=%H%x09%ae%x09%ct%x09%P', `${start}..${head}`]).split('\n')) {
    if (!line.trim()) continue; // newest first
    const [sha, author, time, parents] = line.split('\t');
    const merge = (parents || '').trim().split(/\s+/).length > 1;
    const foreign = email && author.toLowerCase() !== email;
    const older = since && Number(time) * 1000 < since - 1000;
    if (merge || foreign || older) {
      const why = merge ? 'a merge' : foreign ? `a commit by ${author}` : 'a commit from before the task';
      return { base: sha, note: (note ? note + '; ' : '') + `${why} came in, so only changes after ${sha.slice(0, 7)} count` };
    }
  }
  return { base: start, note };
}

// gitignore-like: a leading "/" or a slash inside anchors the pattern at the repo root.
function pathspecs(cfg) {
  const globs = [...DEFAULT_IGNORE, ...cfg.ignore].map((p) => {
    const anchored = p.startsWith('/') || p.replace(/\/$/, '').includes('/');
    const g = p.replace(/^\.?\//, '');
    return `:(exclude,glob)${anchored ? '' : '**/'}${g.endsWith('/') ? g + '**' : g}`;
  });
  return ['.', ...globs];
}

// The changed lines of one file, as the counting sees them: whitespace and blank lines aside.
// `h` tells whether they changed, `n` is their number and `l` a short hash of each, so two
// pictures of a file can be compared line by line without keeping its content.
function fileChange(signedLines) {
  const code = signedLines.map((l) => l[0] + l.slice(1).replace(/\s+/g, '')).filter((l) => l.length > 1);
  return {
    h: sha1(code.join('\n')), n: code.length,
    ...(code.length <= MAX_LINE_HASHES ? { l: code.map((l) => sha1(l).slice(0, LINE_HASH)).join('') } : {}),
  };
}

// Lines that differ between two pictures of a file, counted like git does: one removed and one
// added for a rewritten line.
function lineChanges(before, now) {
  if (before && now && before.h === now.h) return 0;
  const na = before ? before.n : 0;
  const nb = now ? now.n : 0;
  if (!na || !nb) return na + nb;
  if (before.l === undefined || now.l === undefined) return Math.abs(nb - na) || 1;
  const left = new Map();
  for (const h of before.l.match(/.{8}/g)) left.set(h, (left.get(h) || 0) + 1);
  let added = 0;
  for (const h of now.l.match(/.{8}/g)) {
    if (left.get(h)) left.set(h, left.get(h) - 1);
    else added++;
  }
  return added + (na - (nb - added)) || 1; // the same lines in another order: at least one moved
}

// Splits `git diff` output into one chunk per file with its added and deleted line counts.
function splitDiff(diff) {
  const files = [];
  for (const text of diff.split(/^(?=diff --git )/m)) {
    if (!text.startsWith('diff --git ')) continue;
    const body = text.search(/^@@ /m); // before it are headers, after it only content
    const head = body < 0 ? text : text.slice(0, body);
    const plus = head.match(/^\+\+\+ (?:b\/)?(.+)$/m);
    const minus = head.match(/^--- (?:a\/)?(.+)$/m);
    const header = head.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    let file = plus && plus[1] !== '/dev/null' ? plus[1] : minus && minus[1] !== '/dev/null' ? minus[1] : header ? header[2] : null;
    if (!file) continue;
    file = file.replace(/\t$/, '');
    const changed = body < 0 ? [] : text.slice(body).split('\n').filter((l) => l[0] === '+' || l[0] === '-');
    const added = changed.filter((l) => l[0] === '+').length;
    files.push({ file, text, added, deleted: changed.length - added, ...fileChange(changed) });
  }
  return files;
}

function untrackedFiles(dir, specs) {
  const out = git(dir, ['status', '--porcelain=v1', '-z', '-uall', '--', ...specs]);
  const tokens = out.split('\0');
  const files = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    if (xy[0] === 'R' || xy[0] === 'C') i++; // the next token is the source path
    if (xy === '??') files.push(entry.slice(3));
  }
  return files;
}

function readUntracked(dir, rel) {
  try {
    const full = path.join(dir, rel);
    const st = fs.statSync(full);
    if (st.size > MAX_UNTRACKED_BYTES) return { h: `size:${st.size}:${st.mtimeMs}`, n: 1, added: 1, text: null, note: `${st.size} bytes, too large to show` };
    const buf = fs.readFileSync(full);
    if (buf.subarray(0, 8000).includes(0)) return { h: sha1(buf), n: 1, added: 1, text: null, note: `binary, ${st.size} bytes` };
    const text = buf.toString('utf8');
    const all = text.split('\n');
    const added = text === '' ? 0 : all.length - (text.endsWith('\n') ? 1 : 0);
    // The same picture as a diff of the file would give, so staging or committing it changes nothing.
    return { ...fileChange(all.map((l) => '+' + l)), added, text };
  } catch {
    return null; // vanished between status and read
  }
}

// Per-file picture of every change against `base` (a commit; the task's or session's start),
// tracked and untracked, without generated files. null outside git. For counting (the default)
// whitespace and blank lines are ignored, so reformatting or empty lines are not an attempt;
// `review` keeps the plain diff for the eyes of the reviewer.
function snapshot(proj, cfg, base, review = false) {
  if (!proj.git) return null;
  const from = base || headCommit(proj.dir) || EMPTY_TREE;
  const specs = pathspecs(cfg);
  // The prefixes are fixed: the user's git may use others (diff.mnemonicPrefix, diff.noprefix).
  const args = ['diff', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', ...(review ? [] : ['-w', '--ignore-blank-lines'])];
  let diff;
  try {
    diff = git(proj.dir, [...args, from, '--', ...specs]);
  } catch {
    diff = git(proj.dir, [...args, headCommit(proj.dir) || EMPTY_TREE, '--', ...specs]);
  }
  const files = {};
  for (const { file, ...change } of splitDiff(diff)) files[file] = change;
  for (const rel of untrackedFiles(proj.dir, specs)) {
    const u = readUntracked(proj.dir, rel);
    if (u) files[rel] = { ...u, deleted: 0, untracked: true };
  }
  return { base: from, files };
}

// What goes into the state file: hashes and counts, no file contents.
function compact(snap) {
  if (!snap) return null;
  const files = {};
  let room = MAX_TREE_HASHES;
  for (const [f, v] of Object.entries(snap.files)) {
    const kept = v.l !== undefined && v.n <= room;
    if (kept) room -= v.n;
    files[f] = { h: v.h, n: v.n, ...(kept ? { l: v.l } : {}) };
  }
  return { v: SNAPSHOT_V, base: snap.base, at: Date.now(), files };
}

const isCurrent = (baseline) => Boolean(baseline && baseline.v === SNAPSHOT_V);

// Lines of code changed between two snapshots, and the files they are in.
function diffSnapshots(before, now) {
  let n = 0;
  const files = [];
  for (const f of new Set([...Object.keys(before.files), ...Object.keys(now.files)])) {
    const d = lineChanges(before.files[f], now.files[f]);
    if (d) files.push(f);
    n += d;
  }
  return { n, files };
}

const changedLines = (before, now) => diffSnapshots(before, now).n;

function attemptLines(proj, cfg, baseline) {
  const now = snapshot(proj, cfg, effectiveBase(proj, baseline.base, baseline.at).base);
  return now ? changedLines(baseline, now) : Infinity;
}

// The review material for /mentor:done: files changed since the task started, a stat first,
// then whole files' diffs (new files included) until the budget runs out. null outside git.
function reviewDiff(proj, cfg, baseline, pausedFiles = [], scope = null, explainFiles = []) {
  if (!proj.git) return null;
  const status = git(proj.dir, ['status', '--short', '-uall']).trim();
  const eb = effectiveBase(proj, baseline && baseline.base, baseline && baseline.at);
  const count = snapshot(proj, cfg, eb.base);
  const now = snapshot(proj, cfg, eb.base, true);
  const before = baseline ? baseline.files : {};
  const changed = Object.keys(count.files)
    .filter((f) => (before[f] ? before[f].h !== count.files[f].h : count.files[f].n > 0) && now.files[f])
    .sort();
  const reverted = Object.keys(before).filter((f) => !count.files[f] && before[f].n > 0);
  // What to review first: the user's scope, then the rest, then what may not be theirs at all.
  const rank = (f) => (pausedFiles.includes(f) || explainFiles.includes(f) ? 2 : scope && scope.length && !inScope(scope, f) ? 1 : 0);
  changed.sort((a, b) => rank(a) - rank(b));
  const stat = changed.map((f) => {
    const v = now.files[f];
    return `  ${f} | +${v.added} -${v.deleted}${v.untracked ? ' (new, untracked)' : ''}${v.note ? ` (${v.note})` : ''}` +
      (pausedFiles.includes(f) ? ' (changed during a pause: may be Claude\'s work, not the user\'s)' : '') +
      (explainFiles.includes(f) ? ' (written in explain mode: Claude\'s code)' : '') +
      (scope && scope.length ? (inScope(scope, f) ? ' (the user\'s scope)' : ' (outside the user\'s scope: may be Claude\'s)') : '');
  });
  // Lines of code changed (whitespace aside), split by the scope.
  const scopeSplit = { mine: 0, other: 0 };
  for (const f of changed) {
    const d = lineChanges(before[f], count.files[f]);
    if (scope && scope.length && inScope(scope, f)) scopeSplit.mine += d;
    else scopeSplit.other += d;
  }
  for (const f of reverted) stat.push(`  ${f} | changes from before the task were reverted`);

  const diffs = changed.map((f) => {
    const v = now.files[f];
    if (!v.untracked) return { file: f, text: v.text.trimEnd() };
    return {
      file: f,
      text: `diff --git a/${f} b/${f}\nnew file (untracked)\n--- /dev/null\n+++ b/${f}\n` +
        (v.text === null ? `[${v.note}]` : v.text.split('\n').map((l) => '+' + l).join('\n').replace(/\n\+$/, '')),
    };
  });
  return { base: now.base, note: eb.note, status: status ? status.split('\n') : [], stat, diffs, scopeSplit };
}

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

// The review material as text that fits in `room` characters: the list of files, git status, then
// the diffs of whole files while they fit. The rest is named, so it can be read with git diff.
function renderReview(review, room) {
  const base = review.base.slice(0, 7);
  const from = review.base === EMPTY_TREE
    ? 'the empty tree (no commits yet)'
    : `commit ${base} (${review.note ? 'moved: ' + review.note : 'where the task started'})`;
  const head = `\n[mentor] Files changed during the task (against ${from}, the user's own commits during the task included, ` +
    `new untracked files with their content; lock files and build output left out):\n${fitList(review.stat, room * 0.3, 'more files') || '(none)'}\n` +
    `[mentor] git status --short:\n${fitList(review.status, room * 0.1, 'more') || '(clean)'}\n` +
    '[mentor] Diff of the files changed during the task:\n';
  const names = (list) => `\n[mentor] Not included, no room left: ${fitList(list, room * 0.1, 'more', ', ')}. ` +
    `Run git diff ${base} -- <file> (or read the file, if untracked) for these.`;
  let left = room - head.length - (review.diffs.length > 1 ? names(review.diffs.map((d) => d.file)).length : 0);
  const parts = [];
  const omitted = [];
  for (const { file, text } of review.diffs) {
    if (text.length + 1 <= left) {
      parts.push(text);
      left -= text.length + 1;
    } else if (parts.length) omitted.push(file);
    else {
      const shown = Math.max(0, Math.floor(left - file.length - 80));
      parts.push(text.slice(0, shown) + `\n[… ${file} cut here, ${shown} of ${text.length} characters shown]`);
      left = 0;
    }
  }
  return head + (parts.join('\n') || '(no diff)') + (omitted.length ? names(omitted) : '');
}

const hasSessionBaseline = (state, sessionId) => {
  const s = state.sessions[sessionId || 'default'];
  return Boolean(s && isCurrent(s.baseline));
};

// Baseline of the current session: changes made before it do not count as an attempt.
function sessionBaseline(proj, cfg, state, sessionId, now = Date.now()) {
  const id = sessionId || 'default';
  if (hasSessionBaseline(state, id)) return state.sessions[id].baseline;
  const baseline = compact(snapshot(proj, cfg));
  state.sessions[id] = { at: now, baseline };
  const ids = Object.keys(state.sessions).sort((a, b) => state.sessions[b].at - state.sessions[a].at);
  for (const old of ids.slice(SESSIONS_KEPT)) delete state.sessions[old];
  return baseline;
}

// One factual line about the current mode, injected into Claude's context.
function statusLine(cfg, proj, state) {
  if (!isEnabled(cfg, proj, state)) {
    return '[mentor] OFF in this project (activation = marker; no .mentor file, not enabled with /mentor:enable). ' +
      'Mentor mode does not apply here: normal assistant behaviour, file edits are allowed.';
  }
  // A checkpoint comes first, but the task stays visible so nothing is lost while it runs. It
  // also holds during a pause: a test with help measures nothing.
  const checkpoint = state.checkpoint
    ? `[mentor] CHECKPOINT in progress on "${state.checkpoint.topic}": the user solves the exercises without AI. ` +
      'Do not give hints, answers or code about them; you may only clarify what an exercise asks. ' +
      'It ends with /mentor:checkpoint done <solved>/<total>.\n'
    : '';
  if (isPaused(state)) {
    const until = state.pause.indefinite ? 'the user switches back (normal mode)' : fmtTime(cfg, state.pause.until);
    return `${checkpoint}[mentor] PAUSED in this project until ${until} (reason: ${state.pause.reason}). ` +
      'Mentor mode is off for now: normal assistant behaviour, file edits are allowed.';
  }
  const task = state.task;
  const mode = modeOf(cfg, state);
  const taskPart = task
    ? `task: "${task.title}" · hint level ${task.hint}/${MAX_HINT} (${LEVELS.en[task.hint]})` +
      (task.topics && task.topics.length ? ` · topics ${task.topics.join(', ')}` : '')
    : 'no task started (/mentor:task)';
  const scope = task && task.scope && task.scope.length
    ? ` · the user's scope: ${task.scope.join(', ')}. Inside it the user writes the code: no edits by you (a hook blocks ` +
      'them) and no solution for it in chat. Outside it you may write the routine parts (configuration, wiring, ' +
      'boilerplate, helper tests); after each such change ask one question that checks the user understands it'
    : '';
  const edits = mode === 'explain' ? 'file edits are allowed in this mode'
    : scope ? 'file edits inside the scope are blocked by a hook'
      : 'file edits in the project are blocked by a hook';
  return `${checkpoint}[mentor] ACTIVE · ${taskPart} · mode ${MODE_SCOPE[mode]}${scope} · ${edits}.`;
}

const CHECKPOINT_MAX_MS = 2 * 3600000;

// A checkpoint left open for over two hours is closed as unfinished, so a forgotten one does
// not keep Claude from helping. Returns true when the state changed.
function expireCheckpoint(proj, state, now = Date.now()) {
  const cp = state.checkpoint;
  if (!cp || now - cp.startedAt < CHECKPOINT_MAX_MS) return false;
  logEvent(proj, 'checkpoint_expired', { topic: cp.topic });
  state.checkpoint = null;
  return true;
}

// Whether Claude may edit this repo-relative file in the current task: explain mode, or a file
// outside the task's scope. Everything else in the project stays the user's.
function assistAllowed(cfg, state, rel) {
  if (modeOf(cfg, state) === 'explain') return true;
  const task = state.task;
  return Boolean(task && task.scope && task.scope.length && !inScope(task.scope, rel));
}

function readEvents(sinceMs) {
  let text = '';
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

// A result older than keep_days has no title any more.
const titleOf = (e) => shorten(e.title) || (e.topics || []).join(', ') || '(no title)';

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

// Skill over time, from the whole log rather than the review window, and not judged by Claude:
// the help each topic needed task by task (the highest hint level, oldest first), transfer
// exercises measured as real tasks, and checkpoints solved without AI.
function skillLines() {
  const all = readEvents(0);
  const done = all.filter((e) => e.type === 'task_done');
  const lines = [];
  // Checkpoints first: fixed difficulty, no AI, so the cleanest measure.
  const cps = all.filter((e) => e.type === 'checkpoint_done');
  // Topics in the order of their last use, so the ones left out of a long list are the oldest.
  const group = (map, topic, e) => {
    const list = map.get(topic) || [];
    map.delete(topic);
    map.set(topic, list.concat(e));
  };
  const byCp = new Map();
  for (const c of cps) group(byCp, c.topic, c);
  lines.push(`  - checkpoints without AI (the cleanest measure: same difficulty, no help): ${byCp.size
    ? newest([...byCp].map(([t, xs]) =>
      `${t}: ${newest(xs.map((c) => `${c.ts.slice(0, 10)} ${c.solved}/${c.total} in ${c.minutes} min`), 6, ' → ')}`), 8, '; ')
    : 'none yet (/mentor:checkpoint <topic>)'}`);
  // The help trend second: it also moves with how hard the tasks were, and the user picks hint levels.
  // The user's share of the changed lines, when part of them was not theirs: outside the scope,
  // or written by Claude in explain mode. A task with explain stays in the trend with its share;
  // only one where Claude wrote everything leaves it.
  const own = (e) => {
    const total = e.totalLines !== undefined ? e.totalLines : (e.scopeLines || 0) + (e.otherLines || 0);
    let mine = e.scopeLines !== undefined ? e.scopeLines : total;
    if (e.explainWork > 0) mine = Math.min(mine, Math.max(0, total - e.explainWork));
    return { mine, total };
  };
  const share = (e) => {
    if (e.scopeLines === undefined && !(e.explainWork > 0)) return '';
    const { mine, total } = own(e);
    return ` (${mine}/${total} lines yours)`;
  };
  const mark = (e) => `${e.hint || 0}${e.pausedWork > 0 ? '*' : ''}${share(e)}`;
  const byTopic = new Map();
  for (const d of done) {
    if (d.explainWork > 0 && own(d).mine === 0) continue;
    for (const t of d.topics || []) group(byTopic, t, d);
  }
  lines.push(`  - help needed per topic, task by task (highest hint level, oldest first; * = with code from a pause; ` +
    'tasks written entirely in explain mode left out; easier tasks also lower it): ' +
    (byTopic.size ? newest([...byTopic].map(([t, ds]) => `${t}: ${newest(ds.map(mark), 8, ' → ')}`), 12, '; ') : 'no tasks with topics yet (/mentor:task <title> #topic)'));
  const transfers = done.filter((d) => d.transfer);
  lines.push(`  - transfer exercises done as tasks: ${transfers.length ? newest(transfers.map((d) => `"${titleOf(d)}" hint ${mark(d)}`), 6, ', ') : 'none yet (/mentor:task <exercise> #transfer)'}`);
  // Comprehension checks after code Claude wrote (explain mode, outside the scope), from the journal.
  const checks = {};
  for (const m of readJournal().matchAll(/^\s*- check:\s*(ok|miss)\s+(.+?)\s*$/gim)) {
    const t = m[2].toLowerCase();
    checks[t] = checks[t] || { ok: 0, miss: 0 };
    checks[t][m[1].toLowerCase()]++;
  }
  lines.push(`  - understanding of code Claude wrote (check questions answered): ${Object.keys(checks).length
    ? newest(Object.entries(checks).map(([t, c]) => `${t}: ${c.ok} ok, ${c.miss} missed`), 12, '; ')
    : 'none recorded yet'}`);
  return lines;
}

// Plain-text summary of the last `days` days for the weekly review, in at most `room` characters.
function stats(days, room = CONTEXT_LIMIT) {
  const events = readEvents(Date.now() - days * 86400000);
  // Two repos with the same folder name get a short id so they do not blend together.
  const ids = {};
  for (const e of events) if (e.pid) (ids[e.project] = ids[e.project] || new Set()).add(e.pid);
  const label = (e) => (e.pid && ids[e.project] && ids[e.project].size > 1 ? `${e.project}#${e.pid.slice(0, 4)}` : e.project);

  const done = events.filter((e) => e.type === 'task_done');
  const pauses = events.filter((e) => e.type === 'pause');
  const chat = events.filter((e) => e.type === 'code_in_chat');
  // A task with code from a pause is not counted at any hint level: part of it may be Claude's.
  // Explain-mode tasks are not either: there Claude writes the code on purpose.
  const withPause = done.filter((e) => e.pausedWork > 0);
  // Hint levels count only tasks the user did without code from a pause or from explain mode;
  // explain switched on and off without Claude writing anything does not matter.
  const counts = (e) => !(e.pausedWork > 0) && !(e.explainWork > 0);
  const explained = done.filter((e) => e.explainWork > 0);
  const byLevel = [0, 0, 0, 0, 0];
  for (const e of done) if (counts(e)) byLevel[Math.min(MAX_HINT, e.hint || 0)]++;
  const count = (type) => events.filter((e) => e.type === type).length;
  const workMinutes = done.reduce((sum, d) => sum + (d.minutes || 0), 0);
  const own = done.filter(counts);
  const median = (xs) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  const blocks = events.filter((e) => e.type === 'gate_block');
  // A block followed within five minutes by a pause in the same repo: the user went around it.
  const overridden = blocks.filter((b) => pauses.some((p) => p.pid === b.pid &&
    Date.parse(p.ts) >= Date.parse(b.ts) && Date.parse(p.ts) - Date.parse(b.ts) <= 5 * 60000)).length;
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');
  const j = journalStats(Date.now() - days * 86400000);
  const lines = [
    `[mentor] Stats for the last ${days} days (from ${EVENTS_FILE}):`,
    `- tasks started: ${count('task_start')}, closed: ${done.length}, abandoned: ${count('task_abandoned')}, work time on closed tasks: ${workMinutes} min`,
    `- outcome measures:`,
    ...skillLines(),
    `  - median work time per closed task: ${median(done.map((d) => d.minutes || 0)) ?? 'n/a'} min; ` +
      `mean highest hint level (own work only): ${own.length ? (own.reduce((s, d) => s + (d.hint || 0), 0) / own.length).toFixed(1) : 'n/a'}`,
    `  - false blocks (/mentor:wrong): ${count('false_block')} of ${blocks.length} gate stops (${pct(count('false_block'), blocks.length)}); ` +
      `stops followed by a pause within 5 min: ${overridden} (${pct(overridden, blocks.length)})`,
    `  - pauses per closed task: ${done.length ? (pauses.length / done.length).toFixed(1) : 'n/a'}`,
    `  - delayed recall (quizzes in the journal): ${j.quizzes.length ? newest(j.quizzes.map((q) => `${q.date} ${q.score}`), 8, ', ') : 'none'}`,
    `  - transfer exercises: ${j.transfers.solvedAlone} solved alone, ${j.transfers.withHints} with hints, ` +
      `${j.transfers.notSolved} not solved, ${j.transfers.open} open (${j.transfers.due} due)`,
    `- tasks closed by mode: ${MODES.map((m) => `${m} ${done.filter((d) => (d.mode || 'practice') === m).length}`).join(', ')}`,
    `- closed tasks by highest hint level (without work from pauses): ` +
      byLevel.map((n, i) => `${i} ${LEVELS.en[i]}: ${n}`).join(', '),
    `- closed with code written during a pause (not counted above): ${withPause.length}` +
      (withPause.length ? ` (${newest(withPause.map((e) => `"${titleOf(e)}" ${e.pausedWork} lines`), 6, ', ')})` : ''),
    `- closed with explain mode, Claude writing on purpose (not counted above): ${explained.length}` +
      (explained.length ? ` (${newest(explained.map((e) => `"${titleOf(e)}" ${e.explainWork || 0} lines`), 6, ', ')})` : ''),
    `- hints requested: ${count('hint')}`,
    `- attempts described with /mentor:try: ${count('try')}`,
    `- "ready-made code" prompts stopped by the gate: ${count('gate_block')}`,
    `- file edits blocked: ${count('edit_block')}, attempts to change mentor's own state or settings blocked: ${count('tamper_block')}`,
    `- edits Claude made outside the user's scope or in explain mode: ${count('assist_edit')}`,
    `- answers with a large block of new code while mentor mode was active: ${chat.length}` +
      (chat.length ? ` (${newest(chat.map((c) => `${c.lines} lines at hint ${c.hint}/${MAX_HINT}`), 6, ', ')})` : ''),
    `- what's-new checks: ${count('whats_new')}`,
    `- mentor mode disabled for a repo (/mentor:disable): ${count('disable')}`,
    `- pauses (/mentor:off): ${pauses.length}`,
  ];
  const at = (e) => localDateTime(Date.parse(e.ts));
  const left = room - lines.join('\n').length - 200; // for the lists below, the headings included
  if (pauses.length) lines.push(newestThatFit(pauses.map((p) => `  - ${at(p)} [${label(p)}] ${shorten(p.reason || '(text removed)')}`), left * 0.35));
  const persist = events.filter((e) => e.type === 'persist_write');
  if (persist.length) {
    lines.push(`- files with lasting instructions for Claude written during pauses: ${persist.length}`);
    lines.push(newestThatFit(persist.map((p) => `  - ${at(p)} [${label(p)}] ${p.tool} ${p.file || '(name removed)'}`), left * 0.15));
  }
  if (done.length) {
    lines.push('- closed tasks:', newestThatFit(done.map((d) =>
      `  - ${at(d).slice(0, 10)} [${label(d)}] "${titleOf(d)}" · hint ${d.hint}/${MAX_HINT} · ${d.minutes} min` +
      (d.learned ? ` · user's note: ${shorten(d.learned, 300)}` : '')), left * 0.5));
  }
  return lines.join('\n');
}

function readJournal() {
  try {
    return fs.readFileSync(LEARNING_FILE, 'utf8');
  } catch {
    return '';
  }
}

const isDue = (line, today) => {
  const due = line.match(/due (\d{4}-\d{2}-\d{2})/);
  return !due || due[1] <= today;
};

// Open repetition items due today or earlier: `- [ ] repeat: topic (box N, due YYYY-MM-DD)`;
// an item without a due date is due.
function dueRepeats(now = Date.now()) {
  const today = localDate(now);
  return readJournal().split('\n').filter((l) => /^\s*- (\[ \] )?repeat:/.test(l) && isDue(l, today)).length;
}

// Learning evidence from the journal, apart from activity: quiz scores and transfer exercises
// (`- [ ] transfer: … (due …)`, ticked as `- [x] transfer: … (solved alone|with hints|not solved YYYY-MM-DD)`).
function journalStats(sinceMs, now = Date.now()) {
  const text = readJournal();
  const since = localDate(sinceMs);
  const today = localDate(now);
  const quizzes = [];
  for (const section of text.split(/^(?=## )/m)) {
    const quiz = section.match(/^## Quiz (\d{4}-\d{2}-\d{2})/);
    const score = section.match(/^- score: (\d+\s*\/\s*\d+)/m);
    if (quiz && score && quiz[1] >= since) quizzes.push({ date: quiz[1], score: score[1].replace(/\s/g, '') });
  }
  const t = { solvedAlone: 0, withHints: 0, notSolved: 0, skipped: 0, open: 0, due: 0 };
  for (const line of text.split('\n')) {
    if (!/^\s*- \[[ x]\] transfer:/.test(line)) continue;
    if (/^\s*- \[ \]/.test(line)) {
      t.open++;
      if (isDue(line, today)) t.due++;
    } else if (/solved alone/.test(line)) t.solvedAlone++;
    else if (/with hints/.test(line)) t.withHints++;
    else if (/skipped/.test(line)) t.skipped++;
    else t.notSolved++;
  }
  return { quizzes, transfers: t };
}

// The user's explicit topic profile, read from the Leitner boxes: what they already have
// (box 4–5 or mastered) and what is still weak (box 1). Claude adapts the size of its steps.
// The last entry of a topic counts: a mastered topic that came back as box 1 is weak again.
function topicProfile() {
  const topics = new Map();
  for (const line of readJournal().split('\n')) {
    const m = line.match(/^\s*- (?:\[([ x])\] )?repeat:\s*(.+?)\s*(?:\(([^()]*\b(?:box|due|mastered)\b[^()]*)\))?\s*$/);
    if (!m) continue;
    const key = m[2].toLowerCase();
    const box = Number(((m[3] || '').match(/box (\d)/) || [])[1] || 1);
    topics.delete(key); // so the order follows the last entries
    topics.set(key, { name: m[2], strong: m[1] === 'x' || box >= 4, weak: box <= 1 });
  }
  const all = [...topics.values()];
  const names = (list) => list.map((x) => x.name).slice(-6);
  return { strong: names(all.filter((x) => x.strong)), weak: names(all.filter((x) => !x.strong && x.weak)) };
}

function appendLearning(entry) {
  ensureDir();
  if (!fs.existsSync(LEARNING_FILE)) {
    fs.writeFileSync(LEARNING_FILE, '# Learning journal\n\nWritten by the mentor plugin (/mentor:done, /mentor:review-week).\n');
  }
  fs.appendFileSync(LEARNING_FILE, '\n' + entry.trim() + '\n');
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

// Blocks the prompt; the message is shown to the user, not to Claude.
function blockPrompt(message) {
  writeAll(2, message + '\n');
  process.exit(2);
}

module.exports = {
  DATA_DIR, EVENTS_FILE, LEARNING_FILE, MARKER, CONTEXT_LIMIT, MAX_HINT, IDLE_MS, LEVELS, LEVEL_SCOPE, DEFAULT_GATE,
  PAUSES_BEFORE_LONG_REASON, LONG_REASON,
  config, gate, asksForCode, isQuestion, stripPasted, readPrompt, withoutPasteTags, t, levelName, readInput, git, gitTry, project, loadState, saveState,
  MODES, MODE_SCOPE, EVENT_V, logText, modeOf, inferMode, parseTaskArgs, inScope, unmatchedScope, scopePrefixes, assistAllowed,
  forgetEvents, journalStats, topicProfile,
  lockState, logEvent, logError, pruneEvents, isEnabled, isPaused, isActive, startPause, settlePause, endPause, expirePause, touchTask,
  startExplain, endExplain, hasMoved, followTree, expireCheckpoint,
  fmtTime, localDate,
  headCommit, snapshot, compact, isCurrent, changedLines, attemptLines, effectiveBase, reviewDiff, renderReview, fitList, shorten, clip, hasSessionBaseline,
  sessionBaseline, statusLine, readEvents, pausesToday, stats, dueRepeats, appendLearning, respond, blockPrompt,
};
