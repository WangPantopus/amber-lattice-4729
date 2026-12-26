@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.calls

import android.Manifest
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import app.pantopus.android.data.api.models.calls.CallPersonDto
import app.pantopus.android.ui.theme.PantopusTheme
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The call, on a screen of its own: over the lock screen when the phone is locked, where nothing else of the app shows. It
 * asks for the microphone when a call is made or answered.
 */
@AndroidEntryPoint
class CallActivity : ComponentActivity() {
    @Inject lateinit var manager: CallManager

    /** What waits for the microphone: a person to call, or null to answer. */
    private var toCall: CallPersonDto? = null

    private val microphone =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { isAllowed ->
            if (isAllowed) goOn() else manager.microphoneRefused(toCall)
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        showOverLock()
        enableEdgeToEdge()
        setContent {
            PantopusTheme {
                val showing = manager.showing.collectAsStateWithLifecycle().value
                val outputs = manager.outputs.collectAsStateWithLifecycle().value
                CallScreen(
                    showing = showing,
                    outputs = outputs,
                    onAnswer = ::answer,
                    onEnd = manager::hangUpPressed,
                    onMute = manager::toggleMute,
                    onOutput = manager::choose,
                    onSmaller = ::finish,
                    onSettings = ::openSettings,
                    onDismiss = manager::dismiss,
                )
            }
        }
        if (savedInstanceState == null) take(intent)
        lifecycleScope.launch {
            // Something to show, and then nothing any more: the call is over and its last word read.
            manager.showing.first { it != null }
            manager.showing.first { it == null }
            finish()
        }
        if (manager.showing.value == null && toCall == null) finish()
    }

    override fun onDestroy() {
        // Closed with Back: its last word was read.
        if (isFinishing) manager.dismiss()
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        take(intent)
    }

    private fun take(intent: Intent) {
        // Reopened from Recents: the call as it stands, not the tap that once opened it.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val id = intent.getStringExtra(PERSON_ID)
        when {
            id != null -> {
                toCall = CallPersonDto(id, intent.getStringExtra(PERSON_NAME).orEmpty(), intent.getStringExtra(PERSON_PHOTO))
                withMicrophone()
            }
            intent.getBooleanExtra(ANSWERS, false) -> answer()
        }
    }

    private fun answer() {
        toCall = null
        withMicrophone()
    }

    private fun withMicrophone() {
        if (manager.mayUseMicrophone()) return goOn()
        // Android asks only on an unlocked phone, so the lock comes first. Left locked, the call goes on ringing here.
        val lock = getSystemService(KeyguardManager::class.java)
        if (!lock.isKeyguardLocked) return askForMicrophone()
        lock.requestDismissKeyguard(
            this,
            object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() = askForMicrophone()
            },
        )
    }

    private fun askForMicrophone() = microphone.launch(Manifest.permission.RECORD_AUDIO)

    private fun goOn() {
        val person = toCall ?: return manager.answer()
        toCall = null
        manager.startCall(person)
    }

    private fun openSettings() {
        manager.dismiss()
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
        finish()
    }

    private fun showOverLock() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        // A locked phone that rings stays lit for it.
        if (getSystemService(KeyguardManager::class.java).isKeyguardLocked) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    companion object {
        private const val ANSWERS = "app.pantopus.android.calls.ANSWERS"
        private const val PERSON_ID = "app.pantopus.android.calls.PERSON_ID"
        private const val PERSON_NAME = "app.pantopus.android.calls.PERSON_NAME"
        private const val PERSON_PHOTO = "app.pantopus.android.calls.PERSON_PHOTO"

        /** The call that goes on or rings; [answers] takes it at once. */
        fun intent(
            context: Context,
            answers: Boolean,
        ): Intent =
            Intent(context, CallActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(ANSWERS, answers)

        fun open(
            context: Context,
            answers: Boolean = false,
        ) = context.startActivity(intent(context, answers))

        /** Calls [person]. */
        fun call(
            context: Context,
            person: CallPersonDto,
        ) = context.startActivity(
            intent(context, answers = false)
                .putExtra(PERSON_ID, person.id)
                .putExtra(PERSON_NAME, person.name)
                .putExtra(PERSON_PHOTO, person.photoUrl),
        )
    }
}
