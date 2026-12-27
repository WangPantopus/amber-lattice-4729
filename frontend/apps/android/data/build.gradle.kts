plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    // The data layer draws no screen. The Compose compiler still runs here, so that the screens know which of its models
    // never change (`$stable`): without it Compose would redraw more than before.
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
    // Retries flaky JVM unit tests, as in app/build.gradle.kts.
    id("org.gradle.test-retry") version "1.6.2"
}

// .env's settings and the version, shared with `:app`.
apply(from = rootProject.file("gradle/build-values.gradle.kts"))
val envOr: (String, String) -> String by extra
val apiBaseUrl: String by extra
val launchFeatures: String by extra
val appVersionCode: Int by extra
val appVersionName: String by extra
val debugVersionSuffix: String by extra

// The commit being built, empty outside a git checkout. Local builds keep versionCode 1 (only Play uploads
// get new ones), so the screens' saved copies use it to tell builds apart (data/store/SavedCopies.kt).
val gitCommit =
    runCatching {
        providers
            .exec {
                commandLine("git", "rev-parse", "HEAD")
                workingDir = projectDir
                isIgnoreExitValue = true
            }.standardOutput.asText
            .get()
            .trim()
    }.getOrDefault("")

android {
    // Only this module's own BuildConfig is named after it; every class keeps the package it had in the app.
    namespace = "app.pantopus.android.data"
    // The same as app/build.gradle.kts.
    compileSdk = 35

    defaultConfig {
        minSdk = 26

        buildConfigField("String", "PANTOPUS_API_BASE_URL", "\"$apiBaseUrl\"")
        buildConfigField("String", "PANTOPUS_SOCKET_URL", "\"${envOr("PANTOPUS_SOCKET_URL", "http://10.0.2.2:8000")}\"")
        buildConfigField("String", "SENTRY_DSN", "\"${envOr("SENTRY_DSN", "")}\"")
        buildConfigField("String", "PANTOPUS_LAUNCH_FEATURES", "\"$launchFeatures\"")
        buildConfigField("String", "GIT_COMMIT", "\"$gitCommit\"")
        // A library has no version of its own: these are the app's.
        buildConfigField("int", "VERSION_CODE", "$appVersionCode")
    }

    buildTypes {
        // PANTOPUS_ENV tags Sentry + tunes trace sampling (0.1 in production, 1.0 elsewhere). Debug defaults to
        // `local`, release to `production`; an explicit value (e.g. `staging`) overrides both.
        debug {
            buildConfigField("String", "PANTOPUS_ENV", "\"${envOr("PANTOPUS_ENV", "local")}\"")
            buildConfigField("String", "VERSION_NAME", "\"$appVersionName$debugVersionSuffix\"")
        }
        release {
            buildConfigField("String", "PANTOPUS_ENV", "\"${envOr("PANTOPUS_ENV", "production")}\"")
            buildConfigField("String", "VERSION_NAME", "\"$appVersionName\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
        freeCompilerArgs +=
            listOf(
                "-opt-in=kotlin.RequiresOptIn",
                "-opt-in=kotlinx.coroutines.ExperimentalCoroutinesApi",
            )
    }

    buildFeatures {
        buildConfig = true
    }

    lint {
        ignoreTestSources = true
    }
}

androidComponents {
    // Its instrumented tests are the app's: no second test app to build and install.
    beforeVariants { it.androidTest.enable = false }
}

// As in app/build.gradle.kts, which says why.
tasks.withType<Test>().configureEach {
    systemProperty("kotlinx.coroutines.fast.service.loader", "false")
    retry {
        maxRetries.set(2)
        maxFailures.set(20)
        failOnPassedAfterRetry.set(false)
    }
}

// What each library is for is said in app/build.gradle.kts, which has them all.
dependencies {
    implementation(libs.androidx.core.ktx)
    // Colors, sizes and @Immutable for the few screen types the data layer reads and draws with; no composables.
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.exifinterface)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.androidx.security.crypto)
    implementation(libs.androidx.biometric)

    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)

    implementation(libs.bundles.networking)
    ksp(libs.moshi.kotlin.codegen)

    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)

    implementation(libs.coil)
    implementation(libs.media3.transformer)
    implementation(libs.media3.effect)
    implementation(libs.play.services.mlkit.subject.segmentation)
    implementation(libs.play.services.mlkit.text.recognition)

    implementation(libs.socketio.client)
    implementation(libs.play.services.location)
    implementation(libs.play.integrity)
    implementation(libs.play.services.auth.blockstore)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)

    implementation(libs.timber)
    implementation(libs.sentry.android)
    implementation(libs.sentry.android.timber)
    implementation(libs.sentry.android.okhttp)
    implementation(libs.posthog.android)

    testImplementation(libs.junit)
    testImplementation(libs.mockk)
    testImplementation(libs.turbine)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.mockwebserver)
}
