'use strict';
// The answer of a command: text for the model and, when given, a message for the user.

const lib = require('../lib');

function context(text, systemMessage) {
  const out = { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: lib.clip(text) } };
  if (systemMessage) out.systemMessage = systemMessage;
  lib.respond(out);
}

module.exports = { context };
