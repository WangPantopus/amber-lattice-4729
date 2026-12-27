import java.util.Properties

// The values more than one module bakes in: .env's settings and the app's version. Each module that needs them has
// `apply(from = rootProject.file("gradle/build-values.gradle.kts"))` and reads them with `by extra`, so that the app and
// its data layer (`:data`) can't disagree about the server or the version.

// Select staging without overwriting the developer's .env. An explicitly
// selected missing file must fail instead of silently building for localhost.
val selectedEnvFile = providers.gradleProperty("pantopus.envFile").orNull ?: System.getenv("PANTOPUS_ENV_FILE")
val envFile = rootProject.file(selectedEnvFile ?: ".env")
if (selectedEnvFile != null && !envFile.isFile) {
    throw GradleException("Selected Pantopus env file does not exist; supply -Ppantopus.envFile with a readable file.")
}
val localEnv =
    Properties().apply {
        if (envFile.exists()) {
            envFile.inputStream().use { load(it) }
        }
    }

/** A setting from .env, else from the environment, else the default. */
val envOr by extra { key: String, default: String -> (localEnv.getProperty(key) ?: System.getenv(key) ?: default).trim() }

val apiBaseUrl by extra(envOr("PANTOPUS_API_BASE_URL", "http://10.0.2.2:8000"))

// First-launch scope (2026-09-27): LaunchFeature keys switched back on,
// comma-separated (e.g. `marketplace,open_gigs`, or `all`). Empty keeps
// every cut feature hidden. Read via core/LaunchFeatures.kt.
val launchFeatures by extra(envOr("PANTOPUS_LAUNCH_FEATURES", ""))

// Play refuses a versionCode it already has, so fastlane's `beta` lane passes the next free one and the
// android-vX.Y.Z tag's version name (fastlane/Fastfile). Every other build keeps the development version code below.
val appVersionCode by extra(providers.gradleProperty("pantopus.versionCode").orNull?.toInt() ?: 1)
val appVersionName by extra(providers.gradleProperty("pantopus.versionName").orNull ?: "2.0.4")

/** A debug build says so after its version. */
val debugVersionSuffix by extra("-debug")
