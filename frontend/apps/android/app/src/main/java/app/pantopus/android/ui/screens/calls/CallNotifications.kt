@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.calls

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.SystemClock
import androidx.compose.ui.graphics.toArgb
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat
import app.pantopus.android.R
import app.pantopus.android.ui.theme.PantopusColors
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent

/**
 * A call as a notification: it rings with Answer and Decline, over the lock screen too, and then stays with Hang up. The
 * ringing channel uses the phone's own ringtone, so its volume, vibration and Do Not Disturb count.
 */
object CallNotifications {
    const val ID = 7_301
    private const val RINGING = "pantopus.call.ringing"
    private const val GOING_ON = "pantopus.call"
    private const val ICON_PX = 192
    private const val ICON_LETTERS_PX = 77f

    @EntryPoint
    @InstallIn(SingletonComponent::class)
    interface ManagerEntryPoint {
        fun callManager(): CallManager
    }

    /** Null: the call is just ending. */
    fun of(
        context: Context,
        showing: CallShowing?,
    ): Notification {
        makeChannels(context)
        val rings = showing?.phase == CallPhase.INCOMING
        val builder =
            NotificationCompat
                .Builder(context, if (rings) RINGING else GOING_ON)
                .setSmallIcon(R.drawable.ic_notification)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setOngoing(true)
                .setContentIntent(open(context, answers = false))
                // On a locked phone it says who is calling, as a phone call does.
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        if (showing == null) return builder.setContentTitle(context.getString(R.string.call_ended)).build()
        val person =
            Person
                .Builder()
                .setName(showing.person.name)
                .setIcon(initials(showing.person.name))
                .setImportant(true)
                .build()
        val hangUp =
            PendingIntent.getForegroundService(
                context,
                1,
                Intent(context, CallService::class.java).setAction(CallService.ACTION_HANG_UP),
                PendingIntent.FLAG_IMMUTABLE,
            )
        builder.setContentTitle(showing.person.name).setContentText(words(context, showing))
        if (rings) {
            builder
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(person, hangUp, open(context, answers = true)))
                .setFullScreenIntent(open(context, answers = false), true)
                .setPriority(NotificationCompat.PRIORITY_MAX)
        } else {
            builder.setStyle(NotificationCompat.CallStyle.forOngoingCall(person, hangUp))
            showing.since?.let {
                builder
                    .setWhen(System.currentTimeMillis() - (SystemClock.elapsedRealtime() - it))
                    .setUsesChronometer(true)
                    .setShowWhen(true)
            }
        }
        // The ringtone goes on until the call is answered or over.
        return builder.build().apply { if (rings) flags = flags or Notification.FLAG_INSISTENT }
    }

    /** Without the service, when Android won't start it: a full-screen notification alone. */
    @SuppressLint("MissingPermission")
    fun post(context: Context) {
        val manager = EntryPointAccessors.fromApplication(context.applicationContext, ManagerEntryPoint::class.java).callManager()
        val showing = manager.showing.value?.takeIf { it.phase == CallPhase.INCOMING } ?: return
        runCatching { NotificationManagerCompat.from(context).notify(ID, of(context, showing)) }
    }

    /** The same blue circle as on the call's screen, where the system would draw a letter of its own. */
    private fun initials(name: String): IconCompat {
        val bitmap = Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val middle = ICON_PX / 2f
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = PantopusColors.primary600.toArgb()
        canvas.drawCircle(middle, middle, middle, paint)
        paint.color = PantopusColors.appTextInverse.toArgb()
        paint.textAlign = Paint.Align.CENTER
        paint.textSize = ICON_LETTERS_PX
        paint.isFakeBoldText = true
        canvas.drawText(initialsOf(name), middle, middle - (paint.ascent() + paint.descent()) / 2, paint)
        return IconCompat.createWithBitmap(bitmap)
    }

    private fun words(
        context: Context,
        showing: CallShowing,
    ): String =
        context.getString(
            when (showing.phase) {
                CallPhase.INCOMING -> R.string.call_incoming
                CallPhase.CALLING -> R.string.call_calling
                CallPhase.CONNECTING -> R.string.call_connecting
                CallPhase.RECONNECTING -> R.string.call_reconnecting
                else -> R.string.call_going_on
            },
        )

    private fun open(
        context: Context,
        answers: Boolean,
    ): PendingIntent =
        PendingIntent.getActivity(
            context,
            if (answers) 2 else 0,
            CallActivity.intent(context, answers),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    private fun makeChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val ringingName = context.getString(R.string.notif_channel_call_ringing)
        val ringing =
            NotificationChannel(RINGING, ringingName, NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                    AudioAttributes
                        .Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build(),
                )
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 1_000, 1_000)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
        val goingOn = NotificationChannel(GOING_ON, context.getString(R.string.notif_channel_call), NotificationManager.IMPORTANCE_LOW)
        manager.createNotificationChannels(listOf(ringing, goingOn))
    }
}
