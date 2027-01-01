# iPhone, iPad and iPhone Duo

1. Open the simulator with the simulator tool's `attach` before building. A new simulator can need the founder's click; if
   nobody answers, `attach` with no device named to use one that is already approved. See who is signed in before typing.
2. Point the debug build at your backend: put `PANTOPUS_API_BASE_URL=http://127.0.0.1:<api>`,
   `PANTOPUS_SOCKET_URL=http://127.0.0.1:<api>` and `PANTOPUS_PUBLIC_WEB_URL=http://localhost:<web>` in
   `frontend/apps/ios/.env` (ignored by Git), then run `make bootstrap` there. Without the socket address, live updates go to
   port 8000. Don't edit `Config/Secrets.xcconfig` by hand: `make bootstrap`, `build` and `test` write it again from `.env`.
3. Build with signing on. With `CODE_SIGNING_ALLOWED=NO` it builds, but the app can't keep a sign-in.
4. Launch-cut features: `SIMCTL_CHILD_PANTOPUS_LAUNCH_FEATURES=all xcrun simctl launch …`.

- Packages: the first download can take over half an hour. Clone a complete `SourcePackages` from an earlier build's
  derived data (`cp -Rc`), correct the old absolute paths in its `workspace-state.json`, copy that project's
  `Package.resolved`, and build with `-disableAutomaticPackageResolution -skipPackageUpdates`.
- Derived data is about 11 GB and a booted simulator about 9 GB of memory. Don't build iPhone and Android at once.
- On someone else's simulator, use your own bundle id (change `project.yml` before `xcodegen generate`, then put it back)
  and leave their app alone.
- `simctl privacy … grant` closes the app: run it before launching. `simctl keychain <udid> reset` signs out.
- Face ID (Mail): `simctl spawn <udid> notifyutil -s com.apple.BiometricKit.enrollmentChanged 1`, then `-p` the same name;
  answer a prompt with `notifyutil -p com.apple.BiometricKit_Sim.pearl.match`.
- Evening-only screens: launch with `SIMCTL_CHILD_TZ=Pacific/Honolulu`.
- Big screens: look at an iPad (13" sideways at least), the open Duo and an iPhone; the rules are in
  `frontend/apps/ios/CLAUDE.md`.
- iPhone Duo needs the iOS 27.1 runtime. After a fold or a turn, take a new screenshot before tapping.
- Unit tests: `build-for-testing`, then `TEST_RUNNER_TZ=UTC xcodebuild test-without-building … -parallel-testing-enabled NO
  -skip-testing:PantopusUITests`, about 3 minutes once built, with the app uninstalled first. Skip the `*SnapshotTests`
  files: their pictures are for iOS 18.5.
- SwiftLint and SwiftFormat run in CI only. The limits are 500 lines a file, 300 a type and 80 a function.
