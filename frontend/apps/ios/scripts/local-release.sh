#!/bin/bash
# Builds the App Store version of the app on this Mac, for when GitHub has no Mac to give or is broken. About 20
# minutes. Xcode signs with the Apple account it is signed in to, so there is no key here and none to pass.
#
#   scripts/local-release.sh build  <version> <build number>    makes and checks the .ipa; sends nothing
#   scripts/local-release.sh upload <version> <build number>    sends that same build to TestFlight
#
# Run it from a checkout of the release's own commit, with the release's .env. The build number is one more than
# TestFlight's newest, of any version. Everything lands in build/local-release (or $PANTOPUS_RELEASE_DIR), and an
# upload that fails can be run again without building. More: CLAUDE.md, "Releases".
set -euo pipefail
cd "$(dirname "$0")/.."

die() { echo "✗ $*" >&2; exit 1; }
usage() { sed -n '5,6s/^#  *//p' "$0" >&2; exit 2; }

[[ $# -eq 3 ]] || usage
readonly ACTION=$1 VERSION=$2 BUILD=$3
[[ "$VERSION" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || die "A version has up to three numbers, like 3.0.0, not '$VERSION'"
[[ "$BUILD" =~ ^[1-9][0-9]*$ ]] || die "A build number is a whole number, like 115, not '$BUILD'"

ROOT=${PANTOPUS_RELEASE_DIR:-$PWD/build/local-release}
readonly OUT="$ROOT/$VERSION-$BUILD"
readonly ARCHIVE="$OUT/Pantopus.xcarchive" IPA="$OUT/export/Pantopus.ipa"
readonly API="https://api.pantopus.com"

# watched <minutes of silence that mean it hangs> <log> <command…>
watched() {
  local quiet=$1 log=$2
  shift 2
  echo "  log: $log"
  if ! ruby scripts/run-watched.rb --quiet-minutes "$quiet" --name "$(basename "$log" .log)" -- "$@" > "$log" 2>&1; then
    grep -E 'error:|build-lock|^::error' "$log" | tail -15 >&2 || true
    tail -5 "$log" >&2
    die "$(basename "$log" .log) failed"
  fi
}

export_options() { # export|upload
  local plist="$OUT/$1.plist" team
  team=$(sed -nE 's/^ *DEVELOPMENT_TEAM: "([A-Z0-9]+)".*/\1/p' project.yml | head -1)
  [[ -n "$team" ]] || die "No DEVELOPMENT_TEAM in project.yml"
  cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>$1</string>
<key>signingStyle</key><string>automatic</string>
<key>teamID</key><string>$team</string>
<key>uploadSymbols</key><true/>
<key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
  echo "$plist"
}

plist_value() { /usr/libexec/PlistBuddy -c "Print :$2" "$1" 2>/dev/null || true; }

# The .ipa is what people would get, so it is what's checked: the right numbers, production's server and pushes, a
# real Stripe key, and the store's signature on the app and each extension.
check_ipa() {
  local dir app info stripe push part
  dir=$(mktemp -d)
  unzip -q "$IPA" 'Payload/*' -d "$dir"
  app="$dir/Payload/Pantopus.app" info="$dir/Payload/Pantopus.app/Info.plist"
  local problems=()
  [[ "$(plist_value "$info" CFBundleShortVersionString)" == "$VERSION" ]] || problems+=("its version isn't $VERSION")
  [[ "$(plist_value "$info" PantopusAPIBaseURL)" == "$API" ]] || problems+=("it doesn't talk to $API")
  stripe=$(plist_value "$info" StripePublishableKey)
  [[ "$stripe" == pk_* && "$stripe" != *REPLACE_ME* ]] || problems+=("it has no Stripe key")
  for part in "$app" "$app"/PlugIns/*.appex; do
    [[ "$(plist_value "$part/Info.plist" CFBundleVersion)" == "$BUILD" ]] || problems+=("$(basename "$part") isn't build $BUILD")
    codesign --verify --strict "$part" 2>/dev/null || problems+=("$(basename "$part")'s signature is broken")
    grep -q '^Authority=Apple Distribution' <<<"$(codesign -dvv "$part" 2>&1)" || problems+=("$(basename "$part") isn't signed for the store")
  done
  codesign -d --entitlements - --xml "$app" > "$dir/entitlements.plist" 2>/dev/null || true
  push=$(plist_value "$dir/entitlements.plist" aps-environment)
  [[ "$push" == production ]] || problems+=("its pushes are '${push:-off}', not production")
  echo "  version $VERSION ($BUILD), $API, Stripe ${stripe:0:7}…, pushes $push"
  echo "  launch keys: $(plist_value "$info" PantopusLaunchFeatures)"
  rm -rf "$dir"
  if ((${#problems[@]})); then
    printf '✗ %s\n' "${problems[@]}" >&2
    die "This build must not be uploaded"
  fi
}

case "$ACTION" in
  build)
    [[ ! -e "$ARCHIVE" ]] || die "$OUT already holds a build. Upload it, or use another build number."
    [[ -f .env ]] || die "No .env here. It needs the release's STRIPE_PUBLISHABLE_KEY and PANTOPUS_LAUNCH_FEATURES, and nothing that points at another server."
    changes=$(git status --porcelain -- .)
    [[ -z "$changes" ]] || die "Uncommitted changes in the app: $changes"
    # Before the compile, not after it: a .env for development sends the app to this Mac.
    env_value() { sed -nE "s/^$1=//p" .env | tail -1; }
    for name in PANTOPUS_API_BASE_URL PANTOPUS_SOCKET_URL; do
      value=$(env_value "$name")
      [[ -z "$value" || "$value" == "$API" ]] || die "$name in .env is $value; a release talks to $API"
    done
    stripe=$(env_value STRIPE_PUBLISHABLE_KEY)
    [[ "$stripe" == pk_* && "$stripe" != *REPLACE_ME* ]] || die "STRIPE_PUBLISHABLE_KEY in .env isn't a key"
    [[ -n "$(env_value PANTOPUS_LAUNCH_FEATURES)" ]] || echo "! No PANTOPUS_LAUNCH_FEATURES in .env: every launch-cut feature stays hidden."

    mkdir -p "$OUT"
    echo "Building $VERSION ($BUILD) from $(git log -1 --format='%h %s')"
    echo "  tags on this commit: $(git tag --points-at HEAD | tr '\n' ' ')"
    watched 5 "$OUT/bootstrap.log" make bootstrap
    packages=(-derivedDataPath "$ROOT/DerivedData" -clonedSourcePackagesDirPath "$ROOT/SourcePackages")
    watched 20 "$OUT/packages.log" xcodebuild -resolvePackageDependencies -project Pantopus.xcodeproj -scheme Pantopus "${packages[@]}"

    # Where this Mac has the lock that lets one heavy build run at a time, wait for it.
    lock=()
    [[ ! -x "$HOME/.config/pantopus/launch-kit/build-lock.sh" ]] || lock=("$HOME/.config/pantopus/launch-kit/build-lock.sh" "ios release $VERSION $BUILD")
    echo "Compiling ($(date +%H:%M))"
    # An archive is signed for development, whose profile has development pushes; the export below signs for the
    # store, with production pushes (check_ipa makes sure).
    watched 20 "$OUT/archive.log" ${lock[@]+"${lock[@]}"} xcodebuild archive \
      -project Pantopus.xcodeproj -scheme Pantopus -configuration Release -destination "generic/platform=iOS" \
      -archivePath "$ARCHIVE" "${packages[@]}" -disableAutomaticPackageResolution \
      -skipPackagePluginValidation -skipMacroValidation -jobs "${PANTOPUS_BUILD_JOBS:-4}" \
      MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$BUILD" APS_ENVIRONMENT=development
    echo "Signing for the store ($(date +%H:%M))"
    watched 15 "$OUT/export.log" xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$OUT/export" \
      -exportOptionsPlist "$(export_options export)" -allowProvisioningUpdates
    check_ipa
    echo "✓ $IPA"
    echo "Nothing was sent. To send it: scripts/local-release.sh upload $VERSION $BUILD"
    ;;
  upload)
    [[ -d "$ARCHIVE" && -f "$IPA" ]] || die "No finished build in $OUT. Run: scripts/local-release.sh build $VERSION $BUILD"
    check_ipa
    echo "Sending $VERSION ($BUILD) to TestFlight ($(date +%H:%M))"
    watched 30 "$OUT/upload.log" xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$OUT/upload" \
      -exportOptionsPlist "$(export_options upload)" -allowProvisioningUpdates
    grep -q 'Upload succeeded' "$OUT/upload.log" || die "Xcode didn't say the upload succeeded: $OUT/upload.log"
    echo "✓ Uploaded. TestFlight shows it once Apple has processed it."
    ;;
  *) usage ;;
esac
