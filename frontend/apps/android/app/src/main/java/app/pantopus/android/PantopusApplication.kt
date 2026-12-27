package app.pantopus.android

import android.app.Application
import app.pantopus.android.core.network.HomeDocumentTemporaryFiles
import app.pantopus.android.core.routing.PendingDeepLinkStore
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.PostHogAnalytics
import app.pantopus.android.data.analytics.UsageSharing
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.BidDraftStore
import app.pantopus.android.data.gigs.GigCameraPhotos
import app.pantopus.android.data.observability.Observability
import app.pantopus.android.data.posts.PostCameraPhotos
import app.pantopus.android.data.privacy.PrivacyRepository
import app.pantopus.android.data.storage.ImageDiskCache
import app.pantopus.android.data.storage.StorageLimit
import app.pantopus.android.ui.screens.audience_profile.compose_broadcast.BroadcastDraftStore
import app.pantopus.android.ui.screens.compose.pulse.PulseUnsentPostStore
import app.pantopus.android.ui.screens.inbox.conversation.ChatMediaUrl
import app.pantopus.android.ui.screens.mailbox.cards.table.CardAnswerStore
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.memory.MemoryCache
import coil.request.CachePolicy
import com.stripe.android.PaymentConfiguration
import dagger.Lazy
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.android.HiltAndroidApp
import dagger.hilt.components.SingletonComponent
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import timber.log.Timber
import java.io.File
import java.util.concurrent.TimeUnit
import javax.inject.Inject

/**
 * Application class. Initialises Hilt DI, logging, Sentry, and the
 * process-wide Coil image cache (P13 perf budget).
 *
 * Registered in AndroidManifest.xml via `android:name=".PantopusApplication"`.
 */
@HiltAndroidApp
class PantopusApplication :
    Application(),
    ImageLoaderFactory {
    @Inject lateinit var observability: Observability

    @Inject lateinit var privacy: Lazy<PrivacyRepository>

    override fun onCreate() {
        super.onCreate()
        HomeDocumentTemporaryFiles.clearPreviousLaunch(cacheDir)
        // Files opened from chats and photos taken for them, for task posts or for posts, left by an earlier run.
        ChatMediaUrl.removeLocalFiles(cacheDir, olderThanMs = TimeUnit.HOURS.toMillis(1))
        GigCameraPhotos.remove(cacheDir, olderThanMs = TimeUnit.HOURS.toMillis(1))
        PostCameraPhotos.remove(cacheDir, olderThanMs = TimeUnit.HOURS.toMillis(1))
        // Earlier builds kept API replies (door codes, wallet, profile) in an OkHttp disk cache until sign-out.
        // The API client no longer caches; delete what an update left behind, off the main thread.
        Thread {
            File(cacheDir, LEGACY_HTTP_CACHE_DIR).deleteRecursively()
            // And the bids that were put aside more than a month ago.
            runCatching { BidDraftStore.forgetOld(this) }.onFailure { Timber.w(it, "The old unsent bids could not be removed") }
        }.start()

        // Workstream 1.4 — persist pre-auth deep links across process death.
        PendingDeepLinkStore.init(this)
        BroadcastDraftStore.init(this)
        CardAnswerStore.init(this)
        PulseUnsentPostStore.init(this)
        app.pantopus.android.core.routing.PlacePendingStore.init(this)
        // The photo card's decorated styles: read on first use from the app's own styles.json.
        app.pantopus.android.ui.screens.mailbox.cards.table.PhotoStyles.attach(this)

        if (BuildConfig.DEBUG) {
            Timber.plant(Timber.DebugTree())
        }

        // Sentry's Timber integration handles error forwarding in release builds —
        // see Observability.start(). No extra tree needed.
        observability.start(this)
        Analytics.bind(observability)

        // Product analytics (PostHog), only for someone who turned "Share how I use
        // Pantopus" on, and only in a build with POSTHOG_API_KEY: dev / CI builds
        // send nothing. Matches iOS's vendor + event names.
        UsageSharing.bind(
            context = this,
            vendor =
                PostHogAnalytics.create(
                    context = this,
                    apiKey = BuildConfig.POSTHOG_API_KEY,
                    host = BuildConfig.POSTHOG_HOST,
                ),
        ) {
            (privacy.get().settings(force = true) as? NetworkResult.Success)?.let { it.data.settings.usageAnalytics ?: false }
        }

        // Phase 3 (3A) — configure the Stripe SDK once at launch with the
        // publishable key from BuildConfig (.env → build.gradle.kts). The SDK
        // is already on the classpath (libs.stripe.android); we only init the
        // publishable key. PaymentSheet handles all card entry + SCA.
        val stripeKey = BuildConfig.STRIPE_PUBLISHABLE_KEY
        // Skip the committed pk_test_/pk_live_REPLACE_ME placeholders so a
        // misconfigured build never registers a fake key.
        if (stripeKey.isNotBlank() && !stripeKey.contains("REPLACE_ME")) {
            PaymentConfiguration.init(this, stripeKey)
        }
    }

    /**
     * Coil image-loader factory. Caches:
     *   - 15 % of available app memory (~30–60 MB on a Pixel 6)
     *   - bounded thumbnails on disk under `cacheDir/image_cache_v2`, inside the one storage limit
     *     (Instant Screens §6, Storage & data's "Keep up to", 100 MB by default):
     *     the remainder after reserving 20 MB for saved pages, least recently used first, and
     *     nothing kept past 30 days unused ([ImageDiskCache])
     *
     * One process-wide loader keeps avatar / discovery imagery from
     * re-decoding during fast scrolls. Saved images are shown without asking
     * the server again (`respectCacheHeaders(false)`): chat photos came back
     * blank from their second view when a revalidation was answered 304.
     *
     * Images use the main client's interceptors, which send the bearer only
     * to the API origin (chat photos at `/api/chat/files/:id` need it; other
     * hosts get no credentials). Neither client has an HTTP cache. ScreenStore
     * saves only allowlisted pages separately; sensitive API replies stay off disk.
     * Unclassified images cannot write to disk, and initialization retires the
     * legacy image cache so an upgrade cannot retain previously cached originals.
     */
    override fun newImageLoader(): ImageLoader {
        val disk = ImageDiskCache.build(this, StorageLimit(this).bytes)
        val okHttp =
            EntryPointAccessors
                .fromApplication(this, CoilNetworkEntryPoint::class.java)
                .okHttpClient()
                .newBuilder()
                .cache(null)
                // Its own line to the server: a screen full of photos took every one of the five connections a host gets,
                // and a message waited for one of them to finish.
                .dispatcher(Dispatcher())
                .build()
        return ImageLoader
            .Builder(this)
            .okHttpClient(okHttp)
            // An arbitrary image URL can be an original. Only bounded thumbnail callers opt into disk writes.
            .diskCachePolicy(CachePolicy.READ_ONLY)
            .components { add(disk.requestInterceptor()) }
            .memoryCache {
                disk.guardMemoryCache(
                    MemoryCache.Builder(this).maxSizePercent(IMAGE_CACHE_MEMORY_PERCENT).build(),
                )
            }.diskCache { disk }
            .respectCacheHeaders(false)
            .crossfade(true)
            .build()
    }

    @EntryPoint
    @InstallIn(SingletonComponent::class)
    interface CoilNetworkEntryPoint {
        fun okHttpClient(): OkHttpClient
    }

    private companion object {
        const val IMAGE_CACHE_MEMORY_PERCENT = 0.15
        const val LEGACY_HTTP_CACHE_DIR = "pantopus-http"
    }
}
