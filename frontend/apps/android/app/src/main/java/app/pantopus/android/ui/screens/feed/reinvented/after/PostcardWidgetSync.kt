package app.pantopus.android.ui.screens.feed.reinvented.after

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.data.api.models.mailbox.MailItem
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.MailboxApi
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.pulse.PulseReinventedFeature
import app.pantopus.android.widget.PostcardWidgetProvider
import app.pantopus.android.widget.PostcardWidgetSnapshot
import app.pantopus.android.widget.PostcardWidgetStore
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.ByteArrayOutputStream
import java.net.URL
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.max

/*
 * The postcard widget's app side ("Pulse, reinvented" phase 3, PHASE-3 piece 9, CONTRACT 8j; iPhone's
 * `MomentPostcardWidget.swift`). It follows the switch: on (and the Mailbox on), the widget's receiver is turned on, so
 * "Postcards" is in the widget list; off, signed out or another account, it is turned off again and the snapshot and
 * picture are removed (a widget placed before shows "Open Pantopus"). It reads the Mail only when a postcard widget is
 * placed (no request otherwise), never in the app's first five seconds, at most every five minutes, one read at a time:
 * the newest letter "A postcard from …" through today's `GET /api/mailbox`, its first enclosed picture through today's
 * enclosure link, a 700 px copy kept in the app's own files. The widget fetches nothing and holds no token. The kept
 * letter is the signed-in person's only: another account or a sign-out removes it at once. Wherever today's Mail would ask
 * before opening (the phone has a screen lock, or the whole-app lock is on: the test today's `verifySensitiveScreen`
 * makes), nothing but "A postcard is waiting" is kept or drawn; a tap opens the Mail, which asks as today. Only where the
 * Mail opens without asking does the widget show the name and picture (LEAD-8).
 */
@Singleton
class PostcardWidgetSync
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val feature: PulseReinventedFeature,
        private val mailbox: MailboxApi,
        private val store: PostcardWidgetStore,
        private val auth: AuthRepository,
        private val tokens: TokenStorage,
        private val appLock: AppLockManager,
    ) {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val reading = Mutex()
        private var started = false
        private var startedAt = 0L
        private var readAt = 0L
        private var readGeneration = -1L

        /** Starts following the switch (`MainActivity`, beside the switch's own start). Safe to call more than once. */
        @Synchronized
        fun start() {
            if (started) return
            started = true
            startedAt = System.currentTimeMillis()
            // Settled first: at launch the switch reads off for a moment before the account's kept answer, and a widget's
            // receiver turned off even briefly could take a placed widget away.
            scope.launch {
                var settled = false
                feature.on.collectLatest { on ->
                    // On a cold start the switch begins off while loading the account's saved answer.
                    if (!on && !settled) delay(SETTLE_MS)
                    settled = true
                    follow(on && enabledForCurrentPerson())
                }
            }
            scope.launch {
                auth.state.filter { it != AuthRepository.State.Unknown }.map(::person).distinctUntilChanged().collectLatest { id ->
                    synchronized(store) {
                        val saved = store.read()
                        if (id == null || (saved != null && saved.owner != id)) store.clearAccount()
                        readAt = 0L
                    }
                    // A restored account may reach this collector before its saved switch is loaded.
                    if (enabledForCurrentPerson()) follow(true)
                }
            }
            scope.launch { appLock.preferenceEnabled.collect { followLock(mailAsks()) } }
        }

        private fun enabledForCurrentPerson(): Boolean {
            val id = person(auth.state.value) ?: return false
            return LaunchFeatures.mailbox && tokens.sessionMarker() != null && feature.on.value && feature.kept(id) == true
        }

        private suspend fun followLock(locked: Boolean) {
            synchronized(store) {
                val kept = store.read() ?: return
                if (kept.hidden == locked) return
                if (locked) {
                    store.clearLetter()
                    store.write(kept.copy(title = "", day = "", picture = null, hidden = true))
                    store.redraw()
                    return
                }
                readAt = 0L
            }
            refresh()
        }

        /** The app came to the foreground: read again if a widget is placed (and it's been five minutes). */
        fun foregrounded() {
            // A screen lock set or removed while the app was away: the face follows before the next read.
            if (started && store.on()) {
                scope.launch {
                    followLock(mailAsks())
                    refresh()
                }
            }
        }

        /**
         * Whether today's Mail would ask before opening: the whole-app lock is on, or the phone can ask (anything but no
         * screen lock at all, as `AppLockManager.verifySensitiveScreen` decides; its grace after a recent check is not
         * counted, so the home screen never shows more than the Mail would).
         */
        private fun mailAsks(): Boolean {
            appLock.refreshCapability()
            return appLock.preferenceEnabled.value || appLock.capability.value != AppLockManager.Capability.PasscodeNotSet
        }

        private suspend fun follow(on: Boolean) {
            synchronized(store) {
                val active = on && enabledForCurrentPerson()
                if (!active) {
                    // Send the empty RemoteViews while the launcher still knows the provider.
                    store.clearAccount()
                    enable(false)
                    return
                }
                val was = store.on()
                enable(true)
                store.setOn(true)
                if (!was) store.redraw()
            }
            refresh()
        }

        /**
         * The receiver on or off: the widget list shows "Postcards" only while it is on. The manifest's own setting ("default")
         * is off, so with the switch off and never on nothing is written to the system.
         */
        private fun enable(on: Boolean) {
            val component = PostcardWidgetProvider.component(context)
            val now = context.packageManager.getComponentEnabledSetting(component)
            val off = now == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT || now == PackageManager.COMPONENT_ENABLED_STATE_DISABLED
            if (on == !off) return
            val state = if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
            context.packageManager.setComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP)
        }

        private suspend fun refresh() {
            val placed = AppWidgetManager.getInstance(context).getAppWidgetIds(PostcardWidgetProvider.component(context))
            if (placed.isEmpty()) return
            reading.withLock {
                // Never beside the app's first screen, and not more often than every five minutes.
                val wait = max(0L, startedAt + FIRST_WAIT_MS - System.currentTimeMillis())
                if (wait > 0) delay(wait)
                val owner = person(auth.state.value) ?: return
                val generation =
                    synchronized(store) {
                        if (!enabledForCurrentPerson() || !store.on()) return
                        val now = System.currentTimeMillis()
                        if (readGeneration == store.generation && now - readAt < EVERY_MS) return
                        readAt = now
                        readGeneration = store.generation
                        store.generation
                    }
                read(owner, generation)
            }
        }

        private fun current(
            owner: String,
            generation: Long,
        ): Boolean = store.generation == generation && store.on() && enabledForCurrentPerson() && person(auth.state.value) == owner

        private suspend fun read(
            owner: String,
            generation: Long,
        ) {
            val list = (safeApiCall { mailbox.list(limit = LETTERS) } as? NetworkResult.Success)?.data?.mail ?: return
            val latest = list.filter { it.subject.orEmpty().startsWith(POSTCARD) }.maxByOrNull { it.createdAt }
            val letter =
                synchronized(store) {
                    if (!current(owner, generation)) return
                    if (latest == null || mailAsks()) {
                        store.clearLetter()
                        if (latest != null) store.write(PostcardWidgetSnapshot(latest.id, "", "", null, owner, hidden = true))
                        store.redraw()
                        return
                    }
                    latest
                }
            val picture = pictureFor(letter)
            synchronized(store) {
                if (!current(owner, generation)) return
                store.clearLetter()
                val snapshot =
                    if (mailAsks()) {
                        PostcardWidgetSnapshot(letter.id, "", "", null, owner, hidden = true)
                    } else {
                        val path =
                            picture?.let { bytes ->
                                runCatching {
                                    store.pictureFile.writeBytes(bytes)
                                    store.pictureFile.path
                                }.getOrNull()
                            }
                        PostcardWidgetSnapshot(letter.id, letter.subject.orEmpty(), day(letter.createdAt), path, owner)
                    }
                store.write(snapshot)
                store.redraw()
            }
        }

        private suspend fun pictureFor(letter: MailItem): ByteArray? {
            val detail = (safeApiCall { mailbox.detail(letter.id) } as? NetworkResult.Success)?.data?.mail
            val enclosure = detail?.enclosures.orEmpty().firstOrNull { it.mimeType.orEmpty().startsWith("image/") } ?: return null
            val link = (safeApiCall { mailbox.enclosureLink(letter.id, enclosure.id) } as? NetworkResult.Success)?.data?.url ?: return null
            return readPicture(link)
        }

        /** Keep the scaled picture in memory until the session and the Mail lock have been checked again. */
        private fun readPicture(link: String): ByteArray? =
            runCatching {
                val bytes = URL(link).openStream().use { it.readBytes() }
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                var sample = 1
                while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SIDE) sample *= 2
                val options = BitmapFactory.Options().apply { inSampleSize = sample }
                val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
                try {
                    ByteArrayOutputStream().use { output ->
                        if (bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, output)) output.toByteArray() else null
                    }
                } finally {
                    bitmap.recycle()
                }
            }.getOrNull()

        private fun person(state: AuthRepository.State): String? = (state as? AuthRepository.State.SignedIn)?.user?.id

        /** "Today", "Yesterday" or "Nov 27". */
        private fun day(iso: String): String {
            val date = runCatching { Instant.parse(iso).atZone(ZoneId.systemDefault()).toLocalDate() }.getOrNull() ?: return ""
            val today = LocalDate.now()
            return when (date) {
                today -> "Today"
                today.minusDays(1) -> "Yesterday"
                else -> date.format(DateTimeFormatter.ofPattern("MMM d", Locale.US))
            }
        }

        private companion object {
            const val POSTCARD = "A postcard from "
            const val LETTERS = 30
            const val FIRST_WAIT_MS = 5_000L
            const val EVERY_MS = 5 * 60_000L
            const val SIDE = 700
            const val QUALITY = 85
            const val SETTLE_MS = 3_000L
        }
    }
