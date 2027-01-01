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
import app.pantopus.android.ui.screens.gigs.GigsCategory
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import timber.log.Timber
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Phase 6b — ongoing-notification payload for an active task. One per
 * gig: re-posting with the same [gigId] updates the line in place.
 */
data class GigActiveNotification(
    val gigId: String,
    val title: String,
    /** "Assigned — waiting for worker" / "Worker on the way" / … */
    val phaseLine: String,
    /** Backend category key — tints the small icon via [GigsCategory.color]. */
    val categoryKey: String? = null,
    /** The helper is on the way or late: a line that is only true for a few hours. */
    val moving: Boolean = false,
)

/**
 * Phase 6b — persistent (ongoing, non-dismissable) notification that
 * mirrors an active gig's phase for its participants. Driven by
 * [app.pantopus.android.ui.screens.contentdetail.GigDetailViewModel]
 * on the same transitions the phase strip uses (incl. `gig:*` room
 * events), and by the server while the app is closed ([LiveCardLink],
 * [LiveCards]). Interface so VM unit tests can substitute a fake.
 */
interface GigActiveNotifier {
    /** Post (or update in place) the ongoing notification for a gig. */
    fun post(notification: GigActiveNotification)

    /** Remove the gig's ongoing notification (task resolved / not a participant). */
    fun cancel(gigId: String)
}

/**
 * System-notification implementation. Channel + PendingIntent pattern
 * mirrors `push/NotificationDispatcher` — the deep link rides
 * `pantopus://gigs/<id>` into MainActivity's `ACTION_VIEW` handler and
 * `DeepLinkRouter`, same destination as the backend's gig pushes.
 */
@Singleton
class GigActiveNotifierImpl
    @Inject
    constructor(
        @ApplicationContext private val appContext: Context,
        private val link: LiveCardLink,
    ) : GigActiveNotifier {
        override fun post(notification: GigActiveNotification) {
            val isNew = showing(notification.gigId) == null
            ensureChannel()
            val category = GigsCategory.fromBackendKey(notification.categoryKey)
            val built =
                NotificationCompat
                    .Builder(appContext, CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setColor(category.color.toArgb())
                    .setContentTitle(notification.title)
                    .setContentText(notification.phaseLine)
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .setTimeoutAfter(if (notification.moving) MOVING_MS else FORGOTTEN_MS)
                    .setContentIntent(contentIntent(notification.gigId))
                    .setPriority(NotificationCompat.PRIORITY_LOW)
                    .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                    // By itself, not folded into the app's other notices.
                    .setGroup("$CHANNEL_ID:${notification.gigId}")
                    .apply { extras.putString(GIG_ID, notification.gigId) }
                    .build()

            val nm = NotificationManagerCompat.from(appContext)
            // POST_NOTIFICATIONS is requested at runtime in MainActivity;
            // here we only check — `nm.notify` would throw a
            // SecurityException on Android 13+ when denied.
            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
            ) {
                Timber.d("POST_NOTIFICATIONS denied — skipping active-task post")
                return
            }
            if (!nm.areNotificationsEnabled()) {
                Timber.d("Notifications disabled — skipping active-task post")
                return
            }
            runCatching {
                nm.notify(notificationId(notification.gigId), built)
                if (isNew) register(notification.gigId)
            }.onFailure { Timber.w(it, "Failed to post active-task notification") }
        }

        override fun cancel(gigId: String) {
            runCatching {
                NotificationManagerCompat.from(appContext).cancel(notificationId(gigId))
            }.onFailure { Timber.w(it, "Failed to cancel active-task notification") }
        }

        /** The server says where the task stands: a push that left at [at], or null for the answer to a request. */
        fun receive(
            gigId: String,
            card: LiveCardDto,
            at: Long?,
        ) {
            val showing = showing(gigId)
            val line = card.state?.let { state -> state.phase?.let { taskLine(it, state.etaMinutes) } }
            when {
                // Swiped away (or the phone was restarted): the server needn't tell it more. Only a push says so: the
                // answer to a request can come before Android lists the card that was just put up.
                showing == null -> if (at != null && !card.over) link.forget(LiveCardKind.TASK, gigId)
                // One that was overtaken on the way.
                at != null && at < showing.extras.getLong(TOLD_AT) -> Unit
                card.over -> cancel(gigId)
                line != null -> {
                    val next = NotificationCompat.Builder(appContext, showing).setContentText(line).setTimeoutAfter(untilStale(card))
                    if (at != null) next.extras.putLong(TOLD_AT, at)
                    runCatching { NotificationManagerCompat.from(appContext).notify(notificationId(gigId), next.build()) }
                        .onFailure { Timber.w(it, "Failed to update active-task notification") }
                }
            }
        }

        /**
         * With no word by the time its line would be old, the notification leaves, as an order's card does. There is
         * always a time: up to Android 14, the time of an earlier line runs on unless another one replaces it.
         */
        private fun untilStale(card: LiveCardDto): Long {
            val at = card.staleAt?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return FORGOTTEN_MS
            return (at.toEpochMilli() - System.currentTimeMillis()).coerceAtLeast(MINUTE_MS)
        }

        /** The app is open again: tasks shown before are followed again, and catch up. */
        fun resume() = active().mapNotNull { it.extras.getString(GIG_ID) }.forEach(::register)

        private fun register(gigId: String) = link.follow(LiveCardKind.TASK, gigId) { receive(gigId, it, null) }

        private fun active(): List<Notification> =
            runCatching {
                appContext.getSystemService(NotificationManager::class.java).activeNotifications.map { it.notification }
            }.getOrDefault(emptyList())

        private fun showing(gigId: String): Notification? = active().firstOrNull { it.extras.getString(GIG_ID) == gigId }

        /** Stable per-gig id so re-posts update instead of stacking. */
        private fun notificationId(gigId: String): Int = gigId.hashCode()

        private fun ensureChannel() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            val channel =
                NotificationChannel(
                    CHANNEL_ID,
                    appContext.getString(R.string.notif_channel_active_task),
                    // Low importance — silent status mirror, no sound.
                    NotificationManager.IMPORTANCE_LOW,
                ).apply { setSound(null, null) }
            manager.createNotificationChannel(channel)
        }

        private fun contentIntent(gigId: String): PendingIntent {
            val intent =
                Intent(appContext, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    action = Intent.ACTION_VIEW
                    data = Uri.parse("pantopus://gigs/$gigId")
                }
            return PendingIntent.getActivity(
                appContext,
                notificationId(gigId),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private companion object {
            const val CHANNEL_ID = "active_task"
            const val GIG_ID = "pantopus.gig_id"
            const val TOLD_AT = "pantopus.told_at"
            const val MINUTE_MS = 60_000L

            /** How long the server's word is good for (`stale_at` of a task in `backend/services/liveCards.js`). */
            const val MOVING_MS = 3 * 60 * MINUTE_MS

            /** With no word for this long, the server has let go of the task too (`FORGOTTEN_MS` there). */
            const val FORGOTTEN_MS = 14 * 24 * 60 * MINUTE_MS
        }
    }

/** The notification's words for a task's phase (`taskPhase` in `backend/services/liveCards.js`); null once it is resolved. */
fun taskLine(
    phase: String,
    etaMinutes: Int?,
): String? =
    when (phase) {
        "assigned" -> "Assigned — waiting for worker"
        "onMyWay" -> "Worker on the way"
        "runningLate" -> etaMinutes?.let { "Running ~$it min late" } ?: "Running late"
        "inProgress" -> "In progress"
        "markedDone" -> "Marked done — confirm completion"
        else -> null
    }

@Module
@InstallIn(SingletonComponent::class)
abstract class GigActiveNotifierModule {
    @Binds
    abstract fun bindGigActiveNotifier(impl: GigActiveNotifierImpl): GigActiveNotifier
}
