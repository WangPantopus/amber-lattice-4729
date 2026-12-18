#!/bin/bash
# Lets this build read an Android phone held to the iPhone in a handshake (HandshakeCardReader.swift): adds the NFC
# tag reading entitlement and its two Info.plist keys to the generated files, after `make bootstrap`.
#
#   scripts/add-nfc-reading.sh                                  always (a build signed with a profile that has it)
#   scripts/add-nfc-reading.sh --if-profile-has-it <profile>    only when that .mobileprovision carries Apple's
#                                                               "NFC Tag Reading" capability; else changes nothing
#
# `make bootstrap` writes both files again from project.yml, without these lines.
set -euo pipefail
cd "$(dirname "$0")/.."

readonly FORMATS="com.apple.developer.nfc.readersession.formats"
readonly CARDS="com.apple.developer.nfc.readersession.iso7816.select-identifiers"
readonly CARD="F050414E544F5055534831" # HandshakeCardCommands.card, HandshakeCard.AID on Android
readonly BUDDY=/usr/libexec/PlistBuddy

if [[ "${1:-}" == "--if-profile-has-it" ]]; then
  contents=$(mktemp)
  trap 'rm -f "$contents"' EXIT
  security cms -D -i "${2:?the profile}" -o "$contents"
  if ! formats=$("$BUDDY" -c "Print :Entitlements:$FORMATS" "$contents" 2>/dev/null) || ! grep -qw TAG <<<"$formats"; then
    echo "The store profile has no NFC Tag Reading: this build offers the handshake code with Android phones."
    exit 0
  fi
fi

add() { # file, key, value
  "$BUDDY" -c "Delete :$2" "$1" >/dev/null 2>&1 || true
  "$BUDDY" -c "Add :$2 array" -c "Add :$2:0 string $3" "$1"
}
add Pantopus/Resources/Pantopus.entitlements "$FORMATS" TAG
add Pantopus/Resources/Info.plist "$CARDS" "$CARD"
"$BUDDY" -c "Delete :PantopusHandshakeNFC" Pantopus/Resources/Info.plist >/dev/null 2>&1 || true
"$BUDDY" -c "Add :PantopusHandshakeNFC bool true" Pantopus/Resources/Info.plist
echo "NFC Tag Reading is in this build: an iPhone can be held to an Android phone in a handshake."
