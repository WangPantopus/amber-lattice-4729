@file:Suppress("PackageNaming")

package app.pantopus.android.core.notifications

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.compose.ui.graphics.toArgb
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.pantopus.android.MainActivity
import app.pantopus.android.R
import app.pantopus.android.data.api.models.notifications.LiveCardDto
import app.pantopus.android.data.api.models.notifications.LiveCardKind
import app.pantopus.android.data.api.models.notifications.LiveCardStateDto
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.orders.OrderCards
import app.pantopus.android.ui.theme.PantopusColors
import dagger.hilt.android.qualifiers.ApplicationContext
import timber.log.Timber
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/**
 * A pickup order's card (founder, 2026-12-21): a silent ongoing notification with who it is from, the step it is on and
 * when it will be ready. Android 16 keeps it at the top of the lock screen, with the time in the status bar. Every read
 * of an order by its buyer comes by here (`StorefrontOrdersRepository`): the card goes up for an order that is for now,
 * or whose pickup starts within three hours, and follows it. While the app is closed the server moves it
 * ([LiveCardLink], [LiveCards]). It goes up once: a card someone swiped away doesn't come back.
 *
 * The words are the server's (`orderViews.liveCard`). Anyone near the phone can read a card: never add what was
 * ordered, what it cost, or an address. Mirrors iOS `OrderLiveActivityController` and `OrderActivityWidget`.
 */
@Singleton
class OrderCardNotifier
    @Inject
    constructor(
        @ApplicationContext private val appContext: Context,
        private val link: LiveCardLink,
    ) : OrderCards {
        private val prefs by lazy { appContext.getSharedPreferences("order_cards", Context.MODE_PRIVATE) }
        private val manager by lazy { NotificationManagerCompat.from(appContext) }

        /** Where an order stands, as the server just said it. */
        @Synchronized
        override fun follow(order: BuyerOrderDto) {
            // No words: it was never sent, or the server is from before live cards.
            val card = order.card?.takeIf { it.state != null } ?: return
            val showing = showing(order.id)
            when {
                // The app is open and says it itself.
                card.over -> if (showing != null) manager.cancel(tag(order.id), 0)
                showing != null -> show(order.id, showing.business, card, showing.toldAt)
                isSoon(order) && order.id !in started && show(order.id, order.business?.name, card, 0) -> remember(order.id)
            }
        }

        /** The server says where an order stands: a push that left at [at], or null for the answer to a request. */
        @Synchronized
        fun receive(
            orderId: String,
            card: LiveCardDto,
            at: Long?,
        ) {
            val showing = showing(orderId)
            when {
                // Swiped away (or the phone was restarted): the server needn't tell it more. Only a push says so: the
                // answer to a request can come before Android lists the card that was just put up.
                showing == null -> if (at != null && !card.over) link.forget(LiveCardKind.ORDER, orderId)
                // One that was overtaken on the way.
                at != null && at < showing.toldAt -> Unit
                card.state != null -> show(orderId, showing.business, card, at ?: showing.toldAt)
                card.over -> manager.cancel(tag(orderId), 0)
            }
        }

        /** The app is open again: cards put up before are followed again, and catch up. One that had its last word goes. */
        fun resume() {
            active().filter { it.tag?.startsWith(TAG) == true }.forEach {
                if (it.isOngoing) register(it.tag.removePrefix(TAG)) else manager.cancel(it.tag, it.id)
            }
        }

        /** Sign-out: nothing of the last account's stays on the phone. */
        @Synchronized
        fun clearAccount() {
            prefs.edit().clear().apply()
            active().filter { it.tag?.startsWith(TAG) == true }.forEach { manager.cancel(it.tag, it.id) }
        }

        /** Its card went up: once is enough, and from now on the server moves it. */
        private fun remember(orderId: String) {
            started = (started + orderId).takeLast(REMEMBERED)
            register(orderId)
        }

        private fun register(orderId: String) = link.follow(LiveCardKind.ORDER, orderId) { receive(orderId, it, null) }

        private fun isSoon(order: BuyerOrderDto): Boolean {
            val pickup = order.scheduledForAt?.let(::instant) ?: return true
            return pickup.toEpochMilli() - System.currentTimeMillis() <= SOON_MS
        }

        /** The orders whose card went up on this phone. */
        private var started: List<String>
            get() = prefs.getString(STARTED, null)?.split(",").orEmpty()
            set(ids) = prefs.edit().putString(STARTED, ids.joinToString(",")).apply()

        // ---- the notification ----

        private fun active() =
            runCatching { appContext.getSystemService(NotificationManager::class.java).activeNotifications.toList() }
                .getOrDefault(emptyList())

        private fun showing(orderId: String): Notification? = active().firstOrNull { it.tag == tag(orderId) }?.notification

        private val Notification.business: String? get() = extras.getCharSequence(NotificationCompat.EXTRA_SUB_TEXT)?.toString()

        private val Notification.toldAt: Long get() = extras.getLong(TOLD_AT)

        /** False when the phone won't show it. */
        private fun show(
            orderId: String,
            business: String?,
            card: LiveCardDto,
            at: Long,
        ): Boolean {
            val state = card.state ?: return false
            if (!allowed()) return false
            ensureChannel()
            val (reached, short) = state.face()
            val keptOpen = Build.VERSION.SDK_INT >= LIVE_UPDATES_SDK
            val built =
                NotificationCompat
                    .Builder(appContext, CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setColor((if ((reached ?: 0) >= READY) PantopusColors.success else PantopusColors.business).toArgb())
                    .setSubText(business)
                    .setContentTitle(state.title)
                    .setContentText(state.line)
                    // Folded, Android draws the bar in place of the line that says when: only where the card is kept open.
                    .apply { if (keptOpen && reached != null && !card.over) setProgress(STEPS, reached, false) }
                    // By itself: from an app's fourth notice on, Android folds them all into one, and the card into it.
                    .setGroup(tag(orderId))
                    .setOngoing(!card.over)
                    .setAutoCancel(card.over)
                    .setOnlyAlertOnce(true)
                    .setShowWhen(false)
                    .setTimeoutAfter(if (card.over) FINISHED_MS else untilStale(card))
                    .setContentIntent(contentIntent(orderId))
                    .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                    // A locked phone set to hide sensitive content shows the step without who it is from.
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPublicVersion(publicVersion(state))
                    .apply {
                        extras.putLong(TOLD_AT, at)
                        // Android 16's Live Updates (compileSdk is 35, so by name): asks to be kept at the top, and says
                        // the time or the step in the status bar. Older versions ignore both.
                        extras.putBoolean("android.requestPromotedOngoing", !card.over)
                        extras.putString("android.shortCriticalText", short)
                    }.build()
            return runCatching { manager.notify(tag(orderId), 0, built) }
                .onFailure { Timber.w(it, "Failed to post the order card") }
                .isSuccess
        }

        /** How far along the order page's four steps it is, and the few characters the status bar has room for. */
        private fun LiveCardStateDto.face(): Pair<Int?, String?> =
            when (step) {
                "sent" -> 1 to "Sent"
                "accepted", "preparing" -> 2 to (time ?: "Accepted")
                "ready" -> READY to "Ready"
                "picked_up" -> STEPS to "Done"
                "ended" -> null to "Ended"
                // One from a newer server is drawn as its words alone.
                else -> null to time
            }

        /** With no word by the time it would be out of date, the card leaves rather than say an old time. */
        private fun untilStale(card: LiveCardDto): Long {
            val left = card.staleAt?.let(::instant)?.let { it.toEpochMilli() - System.currentTimeMillis() } ?: LONGEST_MS
            return left.coerceIn(MINUTE_MS, LONGEST_MS)
        }

        private fun publicVersion(state: LiveCardStateDto) =
            NotificationCompat
                .Builder(appContext, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(state.title)
                .setContentText(state.line)
                .setShowWhen(false)
                .build()

        private fun contentIntent(orderId: String): PendingIntent {
            // The not-exported alias marks the open as this notification's (MainActivity.NOTIFICATION_OPEN).
            val intent =
                Intent().setClassName(appContext, MainActivity.NOTIFICATION_OPEN).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    action = Intent.ACTION_VIEW
                    data = Uri.parse("pantopus://order/$orderId")
                }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            return PendingIntent.getActivity(appContext, orderId.hashCode(), intent, flags)
        }

        private fun allowed(): Boolean {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val asked = ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS)
                if (asked != PackageManager.PERMISSION_GRANTED) return false
            }
            return manager.areNotificationsEnabled()
        }

        /** Shown where notices are, without a sound: the "Orders" notices still say each step aloud. */
        private fun ensureChannel() {
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            manager.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    appContext.getString(R.string.notif_channel_order_card),
                    NotificationManager.IMPORTANCE_DEFAULT,
                ).apply {
                    setSound(null, null)
                    enableVibration(false)
                    setShowBadge(false)
                },
            )
        }

        private fun instant(raw: String): Instant? = runCatching { Instant.parse(raw) }.getOrNull()

        private fun tag(orderId: String) = TAG + orderId

        private companion object {
            const val CHANNEL_ID = "order_card"
            const val TAG = "order_card:"
            const val TOLD_AT = "pantopus.told_at"
            const val STARTED = "started"
            const val REMEMBERED = 40
            const val STEPS = 4
            const val READY = 3

            /** Android 16. */
            const val LIVE_UPDATES_SDK = 36
            const val MINUTE_MS = 60_000L
            const val SOON_MS = 180 * MINUTE_MS

            /** No order's card goes on longer, as on an iPhone. */
            const val LONGEST_MS = 480 * MINUTE_MS

            /** How long a finished card stays (`FINISHED_MS` on the server). */
            const val FINISHED_MS = 20 * MINUTE_MS
        }
    }
