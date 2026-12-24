'use strict';
// One import point for the hooks: the messages for the user, and everything from lib/.

const { MAX_HINT } = require('./lib/status');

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

function t(cfg, key, vars = {}) {
  return MESSAGES[cfg.lang][key].replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : k === 'max' ? String(MAX_HINT) : ''));
}

module.exports = {
  t,
  ...require('./lib/io'),
  ...require('./lib/text'),
  ...require('./lib/config'),
  ...require('./lib/gate'),
  ...require('./lib/repo'),
  ...require('./lib/scope'),
  ...require('./lib/changes'),
  ...require('./lib/events'),
  ...require('./lib/state'),
  ...require('./lib/foreign-work'),
  ...require('./lib/journal'),
  ...require('./lib/review'),
  ...require('./lib/stats'),
  ...require('./lib/status'),
};
