@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.calls

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import timber.log.Timber
import javax.inject.Inject

/**
 * Keeps a call going with the app away or the phone locked, and shows it: ringing, or going on with a way to hang up
 * ([CallNotifications]). It uses the microphone only from the answer on.
 */
@AndroidEntryPoint
class CallService : Service() {
    @Inject lateinit var manager: CallManager

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var ear: PowerManager.WakeLock? = null

    /**
     * The last start that was answered by going to the foreground. Android stops an app whose service stops before that, so
     * only this one is stopped: a newer start on its way keeps the service, and stops it itself if there is no call.
     */
    private var answeredStart = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        scope.launch {
            combine(manager.showing, manager.outputs, ::Pair).collect { (showing, outputs) ->
                // The screen goes dark against the ear, only while the sound is in the earpiece.
                holdEar(showing?.isLive == true && outputs.any { it.isChosen && it.kind == CallOutput.Kind.EARPIECE })
                if (answeredStart > 0 && (showing == null || showing.phase == CallPhase.OVER)) stopSelf(answeredStart)
            }
        }
    }

    override fun onStartCommand(
        intent: Intent?,
        flags: Int,
        startId: Int,
    ): Int {
        if (intent?.action == ACTION_HANG_UP) manager.hangUp()
        val showing = manager.showing.value?.takeIf { it.phase != CallPhase.OVER }
        val notification = CallNotifications.of(this, showing)
        val usesMicrophone = showing?.isLive == true && manager.mayUseMicrophone()
        // Answered from a headset with the screen off, Android may refuse the microphone's type; Telecom then holds it.
        if (!goForeground(notification, usesMicrophone) && usesMicrophone) goForeground(notification, usesMicrophone = false)
        answeredStart = startId
        if (showing == null) stopSelf(startId)
        return START_NOT_STICKY
    }

    private fun goForeground(
        notification: Notification,
        usesMicrophone: Boolean,
    ): Boolean {
        var type = 0
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) type = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && usesMicrophone) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        return runCatching { ServiceCompat.startForeground(this, CallNotifications.ID, notification, type) }
            .onFailure { Timber.w(it, "The call's service couldn't go to the foreground (microphone=%s)", usesMicrophone) }
            .isSuccess
    }

    override fun onDestroy() {
        holdEar(false)
        scope.cancel()
        super.onDestroy()
    }

    private fun holdEar(isTalking: Boolean) {
        if (!isTalking) {
            ear?.takeIf { it.isHeld }?.release()
            ear = null
            return
        }
        if (ear != null) return
        val power = getSystemService(PowerManager::class.java)
        if (!power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return
        ear = power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "pantopus:call").apply { acquire(LONGEST_CALL_MS) }
    }

    companion object {
        const val ACTION_HANG_UP = "app.pantopus.android.calls.HANG_UP"
        private const val LONGEST_CALL_MS = 4 * 60 * 60 * 1000L

        /** Shows the call as it stands now; the first time, starts. */
        fun show(context: Context) {
            try {
                ContextCompat.startForegroundService(context, Intent(context, CallService::class.java))
            } catch (error: IllegalStateException) {
                // A push that Google delivered at low priority may not start it: the notification alone still rings.
                val isExpected = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && error is ForegroundServiceStartNotAllowedException
                Timber.w(error, "The call rings without its service (expected=%s)", isExpected)
                CallNotifications.post(context)
            }
        }

        /** The service stops by itself as the call ends; this takes away a notification that rang without it. */
        fun over(context: Context) = NotificationManagerCompat.from(context).cancel(CallNotifications.ID)
    }
}
