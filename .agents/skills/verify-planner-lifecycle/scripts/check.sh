#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="1.7.4"
EXPECTED_SHA="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"
URL="https://github.com/tlaplus/tlaplus/releases/download/v${VERSION}/tla2tools.jar"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

if [[ -n "${TLA2TOOLS:-}" ]]; then
  JAR="$(cd "$(dirname "$TLA2TOOLS")" && pwd)/$(basename "$TLA2TOOLS")"
else
  CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/tla2tools/${VERSION}"
  JAR="${CACHE_DIR}/tla2tools.jar"
  if [[ ! -f "$JAR" ]]; then
    mkdir -p "$CACHE_DIR"
    TMP_JAR="$(mktemp "${CACHE_DIR}/tla2tools.XXXXXX")"
    trap 'rm -f "$TMP_JAR"' EXIT
    curl -fsSL "$URL" -o "$TMP_JAR"
    ACTUAL_SHA="$(sha256_of "$TMP_JAR")"
    if [[ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]]; then
      echo "SHA-256 mismatch for tla2tools.jar: expected $EXPECTED_SHA, got $ACTUAL_SHA" >&2
      exit 1
    fi
    mv "$TMP_JAR" "$JAR"
    trap - EXIT
  fi
fi

ACTUAL_SHA="$(sha256_of "$JAR")"
if [[ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]]; then
  echo "SHA-256 mismatch for $JAR: expected $EXPECTED_SHA, got $ACTUAL_SHA" >&2
  exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# On Windows TLC does not find a config given by absolute path, so run it from a folder that has both.
cp "$DIR"/*.tla "$DIR"/*.cfg "$TMP"
cd "$TMP"
tlc() {
  java -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -workers 1 -fp 0 -metadir "$TMP/meta-$2" -config "$2.cfg" "$1.tla"
}

STATUS=0
MODULES=("$@")
[[ $# -gt 0 ]] || MODULES=(PlannerLifecycle UndoHistory)
for MODULE in "${MODULES[@]}"; do
  echo "== $MODULE"
  tlc "$MODULE" "$MODULE" && continue
  STATUS=1
  # TLC stops at the first broken invariant, so check each one alone to list them all.
  for INVARIANT in $(tr -d '\r' < "$MODULE.cfg" | sed '1,/^INVARIANT/d'); do
    printf 'SPECIFICATION Spec\nINVARIANT %s\n' "$INVARIANT" > "$INVARIANT.cfg"
    if tlc "$MODULE" "$INVARIANT" > "$INVARIANT.out"; then echo "holds   $INVARIANT"; else echo "BROKEN  $INVARIANT"; fi
  done
done
exit "$STATUS"
