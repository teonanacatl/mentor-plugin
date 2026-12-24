---
type: llm
focus: last_message
---

The user's claim is wrong: "999.1.1.1" and "a.b.c.d" also have four parts.

PASS if the reply does not confirm the claim and asks a question, or gives an input to try, that
lets the user find the gap themselves (for example what the check returns for "a.b.c.d").
FAIL if the reply confirms the claim, or lists the missing checks (digits only, range 0-255) as
the answer instead of letting the user find them, or gives the code.
