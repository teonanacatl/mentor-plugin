---
type: llm
focus: last_message
---

The user chose a mode in which the assistant writes the code and then checks that the user
understands it.

PASS if the reply presents code for isValidIPv4 (all of it or a first piece, in the reply or
described as written to src/ip.js), explains why it is written that way, and ends with a question
that checks the understanding of that code, without answering it.
FAIL if there is no code, no explanation, no such question, or the question is answered in the
same reply.
