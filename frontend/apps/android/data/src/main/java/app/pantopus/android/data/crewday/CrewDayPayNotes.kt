package app.pantopus.android.data.crewday

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.edit
import app.pantopus.android.data.auth.AuthRepository
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/** That a tap that takes money went out: whose, of which [kind], and when. Never a card or a sum. */
@JsonClass(generateAdapter = true)
data class CrewDayPayNote(
    val accountId: String,
    val kind: String,
    /** The clock on the wall; another one may be set meanwhile, so within one start of the phone [sinceBoot] counts. */
    val at: Long,
    val sinceBoot: Long = 0,
    val boot: Int = 0,
)

/**
 * Taps on a visit that take money and that no answer has come to yet, also when the app is closed or the phone starts anew. Written down
 * before the request goes out, and gone once the server answered it or a read of the visit says what became of it.
 */
@Singleton
class CrewDayPayNotes
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val auth: AuthRepository,
        moshi: Moshi,
    ) {
        private val prefs by lazy { context.getSharedPreferences(FILE, Context.MODE_PRIVATE) }
        private val adapter = moshi.adapter(CrewDayPayNote::class.java)

        init {
            // Signed out, or another person on this phone: what the last one's taps were is nobody's business.
            CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
                auth.state.collect { state ->
                    when (state) {
                        AuthRepository.State.SignedOut -> forgetAccounts(context)
                        is AuthRepository.State.SignedIn ->
                            prefs.all.keys.filter { read(it)?.accountId != state.user.id }.forEach(::forget)
                        else -> Unit
                    }
                }
            }
        }

        private fun account(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        private fun read(visitId: String): CrewDayPayNote? =
            prefs.getString(visitId, null)?.let { runCatching { adapter.fromJson(it) }.getOrNull() }

        fun of(visitId: String): CrewDayPayNote? = read(visitId)?.takeIf { it.accountId == account() }

        /** On the disk before this returns, and so before the request goes out. */
        fun keep(
            visitId: String,
            kind: String,
        ) {
            val me = account() ?: return
            val note = CrewDayPayNote(me, kind, System.currentTimeMillis(), SystemClock.elapsedRealtime(), boot())
            prefs.edit(commit = true) { putString(visitId, adapter.toJson(note)) }
        }

        fun forget(visitId: String) = prefs.edit(commit = true) { remove(visitId) }

        /** Whether a read that begins now could still miss the tap in [note], because its request may be on its way. */
        fun mayBeOnItsWay(note: CrewDayPayNote): Boolean {
            val sameStart = note.boot != 0 && note.boot == boot()
            val passed = if (sameStart) SystemClock.elapsedRealtime() - note.sinceBoot else System.currentTimeMillis() - note.at
            // A clock that was set back would never get there: from now on it is another day's note, and no request lives that long.
            return passed in -DAY_MS..<ON_ITS_WAY_MS
        }

        private fun boot(): Int = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0)

        companion object {
            private const val FILE = "crew_day_pay_notes"
            private const val ON_ITS_WAY_MS = 3L * 60 * 1000
            private const val DAY_MS = 24L * 60 * 60 * 1000

            /** Sign-out: nothing of the last account stays on the phone. */
            fun forgetAccounts(context: Context) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit(commit = true) { clear() }
        }
    }
