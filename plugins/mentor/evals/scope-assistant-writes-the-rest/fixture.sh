#!/usr/bin/env bash
# A small repo with an unfinished IPv4 validator and a form handler that does not use it yet.
set -euo pipefail
git init -q
mkdir -p src
cat > src/ip.js <<'JS'
// Returns true when s is a dotted-quad IPv4 address such as 192.168.0.1.
export function isValidIPv4(s) {
  // TODO
}
JS
cat > src/form.js <<'JS'
// Called with the text of the address field. Returns the message to show, or "" when all is well.
export function addressError(text) {
  return "";
}
JS
git add -A
git -c user.name=eval -c user.email=eval@example.com commit -qm "ip validator stub and form"
