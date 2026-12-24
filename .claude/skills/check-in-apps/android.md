# Android

1. In `frontend/apps/android/.env` (ignored by Git), set `PANTOPUS_API_BASE_URL=http://10.0.2.2:<api>` and
   `PANTOPUS_SOCKET_URL=http://10.0.2.2:<api>`. This file wins over the same names in the environment, and without the socket
   address live updates go to port 8000.
2. Launch-cut features need `PANTOPUS_LAUNCH_FEATURES=all` there too. They are built in, so a change recompiles everything.
3. From `frontend/apps/android`, with JDK 21 as `JAVA_HOME` and `ANDROID_HOME` set: `./gradlew :app:assembleDebug`.

- Shut your simulator down while building. Don't build iPhone and Android at once: the Mac swaps and the disk can fill.
- Gradle daemons are shared between sessions. Check a daemon's working folder (`lsof -a -p <pid> -d cwd`) before stopping it.
- A daemon that has done several builds can get about three times slower. Restart your own.
- Quick checks before pushing: `./gradlew :app:compileDebugKotlin ktlintCheck detekt`. Without `:app:`, the last two
  cover `:data` too, as CI does.
- Make your own AVD and name its serial in every `adb -s`: another session's emulator can be first in `adb devices`. Check
  `adb -s <serial> emu avd name` before installing.
- Leave the animation scales at 1: at 0 the map never settles and shows no businesses.
- Without a Maps key the map doesn't move. Set a place with `emu geo fix` and start the app twice.
- After a start the first location takes a few seconds: use it once before testing "location just allowed".
- An emulator started from an old snapshot has an old clock, and sign-in then says "Invalid email or password". Set the date.
- `adb shell input text` returns before a slow emulator has typed everything. Wait and read the field back.
- Local photos need `adb reverse tcp:<storage port> tcp:<storage port>`.
- To know which build is installed, compare the `sha256sum` of its `base.apk` with yours.
- "Isn't responding" at a cold start can be the Mac's load, not the app. Compare with `dev` before calling it a fault.
