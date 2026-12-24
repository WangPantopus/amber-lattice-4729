package app.pantopus.android.ui.screens.autopilot

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import androidx.compose.ui.graphics.toArgb
import androidx.core.app.NotificationCompat
import app.pantopus.android.R
import app.pantopus.android.ui.theme.PantopusColors

/** One notice about a regular order, with up to two buttons. */
data class RegularOrderNoticeUi(
    val title: String,
    val words: String,
    /** "Skip today" and "Change", each with what it does. */
    val actions: List<Pair<String, PendingIntent>> = emptyList(),
    /** It says something the person has to hear before they set out; an update of one already shown stays silent. */
    val sounds: Boolean = true,
)

/**
 * One notification for one thing, updated in place (07-ui-design-spec.md, section 11): what will be ordered, then that it
 * is ready, under the same [id]. On a lock screen that hides private content only the app's name shows; amounts, addresses
 * and other people's names stay out of the words altogether.
 */
object RegularOrderNotice {
    private const val CHANNEL = "pantopus_regular_orders"

    fun post(
        context: Context,
        id: Int,
        ui: RegularOrderNoticeUi,
        onOpen: PendingIntent?,
    ) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, context.getString(R.string.notif_channel_regular_orders), NotificationManager.IMPORTANCE_HIGH),
        )
        val builder =
            NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(PantopusColors.primary600.toArgb())
                .setContentTitle(ui.title)
                .setContentText(ui.words)
                .setStyle(NotificationCompat.BigTextStyle().bigText(ui.words))
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setOnlyAlertOnce(!ui.sounds)
                .setAutoCancel(true)
                .setContentIntent(onOpen)
        ui.actions.forEach { (label, intent) -> builder.addAction(0, label, intent) }
        manager.notify(id, builder.build())
    }

    fun clear(
        context: Context,
        id: Int,
    ) = context.getSystemService(NotificationManager::class.java).cancel(id)
}
