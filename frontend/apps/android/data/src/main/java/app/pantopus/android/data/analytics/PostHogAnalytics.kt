package app.pantopus.android.data.analytics

import android.content.Context
import com.posthog.PersonProfiles
import com.posthog.PostHog
import com.posthog.android.PostHogAndroid
import com.posthog.android.PostHogAndroidConfig
import timber.log.Timber

/**
 * Vendor seam so [UsageSharing] (and tests) never import the PostHog SDK
 * directly. The single concrete implementation is [PostHogAnalytics].
 */
interface AnalyticsVendor {
    /** Starts for the person who shares how they use Pantopus. Safe to call again. */
    fun start(userId: String)

    /** Sharing was turned off, or the session ended: the person is forgotten here and nothing more is sent. */
    fun stop()

    /** Nothing while it isn't started. */
    fun capture(
        name: String,
        properties: Map<String, String>,
    )
}

/**
 * PostHog-backed [AnalyticsVendor]. This is the Android half of the
 * cross-platform pair — the iOS counterpart is
 * `Core/Analytics/PostHogAnalytics.swift`. Both send the SAME event names
 * (the closed [AnalyticsEvent] taxonomy) to the SAME vendor.
 *
 * Gating: it runs only for a person who turned "Share how I use Pantopus"
 * on ([UsageSharing]). [create] returns `null` when `POSTHOG_API_KEY` is
 * blank, so dev / CI builds send nothing.
 *
 * Privacy: autocapture is OFF (manual events only), no advertising id is
 * collected (so no ATT-equivalent is needed), event properties are
 * PII-scrubbed before send, and the vendor is told not to work out a place
 * from the internet address.
 */
class PostHogAnalytics private constructor(
    private val context: Context,
    private val config: () -> PostHogAndroidConfig,
) : AnalyticsVendor {
    private var isStarted = false

    override fun start(userId: String) {
        if (isStarted) return
        PostHogAndroid.setup(context, config())
        // "Never where you are": no place looked up from the internet address.
        PostHog.register("\$geoip_disable", true)
        PostHog.register("\$ip", "0.0.0.0")
        // The app user id only (pseudonymous, never email / name).
        PostHog.identify(distinctId = userId)
        isStarted = true
        Timber.i("PostHog started")
    }

    override fun stop() {
        if (!isStarted) return
        PostHog.reset()
        PostHog.close()
        isStarted = false
    }

    override fun capture(
        name: String,
        properties: Map<String, String>,
    ) {
        if (isStarted) PostHog.capture(event = name, properties = scrubPII(properties))
    }

    companion object {
        private const val DEFAULT_HOST = "https://eu.i.posthog.com"

        /**
         * A vendor that isn't started yet, or `null` when [apiKey] is blank
         * (analytics stays disabled). Call once from
         * `PantopusApplication.onCreate`.
         */
        fun create(
            context: Context,
            apiKey: String,
            host: String,
        ): AnalyticsVendor? {
            if (apiKey.isBlank()) {
                Timber.i("PostHog API key not set — product analytics disabled")
                return null
            }
            val resolvedHost = host.ifBlank { DEFAULT_HOST }
            return PostHogAnalytics(context.applicationContext) {
                PostHogAndroidConfig(apiKey = apiKey, host = resolvedHost).apply {
                    // Manual, explicit events ONLY — no autocapture. The closed
                    // taxonomy in AnalyticsEvent is the single source of names.
                    captureScreenViews = false
                    captureDeepLinks = false
                    captureApplicationLifecycleEvents = false
                    // Anonymous events don't mint person profiles; a person is
                    // only created on identify() with the app user id (no PII).
                    personProfiles = PersonProfiles.IDENTIFIED_ONLY
                    // The app reads none of its feature flags.
                    preloadFeatureFlags = false
                    sendFeatureFlagEvent = false
                }
            }
        }

        /**
         * Defense-in-depth: the closed taxonomy already carries no PII, but we
         * still redact any property whose key looks personal and any value that
         * matches an email / phone pattern. Mirrors the iOS vendor + Sentry
         * scrubbing in Observability.
         */
        private val piiKeys =
            setOf(
                "email", "emailaddress", "email_address",
                "phone", "phonenumber", "phone_number", "telephone",
                "address", "street", "streetaddress", "street_address",
                "city", "state", "zip", "zipcode", "zip_code", "postalcode", "postal_code",
                "fullname", "name", "firstname", "first_name", "lastname", "last_name",
                "password", "token", "authorization", "auth", "secret",
            )
        private const val REDACTED = "[redacted]"
        private val emailRegex = Regex("""[\w.+-]+@[\w-]+\.[\w.-]+""")
        private val phoneRegex = Regex("""\+?\d[\d\s().-]{7,}""")

        private fun scrubPII(properties: Map<String, String>): Map<String, String> =
            properties.mapValues { (key, value) ->
                if (piiKeys.contains(key.lowercase())) {
                    REDACTED
                } else {
                    value.replace(emailRegex, REDACTED).replace(phoneRegex, REDACTED)
                }
            }
    }
}
