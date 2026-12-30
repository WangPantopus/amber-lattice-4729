package app.pantopus.android.data.crewday

import android.content.Context
import androidx.core.content.edit
import app.pantopus.android.data.auth.AuthRepository
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** That a tap that takes money went out: whose, of which [kind], and its number, which the server knows it by. Never a card or a sum. */
@JsonClass(generateAdapter = true)
data class CrewDayPayNote(
    val accountId: String,
    val kind: String,
    /** Null where the server takes none: then nobody can ask for that very tap, and only the visit itself says how it ended. */
    val tryId: String? = null,
    /** How it ended is known, but something of the visit is still open: until that is over too, nothing may be tapped anew. */
    val known: Boolean = false,
)

/**
 * Taps on a visit that take money and that no answer has come to yet, also when the app is closed or the phone starts anew. Written down
 * before the request goes out, and gone once the server says what became of that very tap. Time alone never says it.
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

        /** The session whose sign-out has begun: nothing more is noted, and so nothing sent, for it. */
        @Volatile private var leaving: AuthRepository.State? = null

        /** The disk, one at a time: a note under way is on it, or refused, before a sign-out clears it. */
        private val disk = Mutex()

        init {
            // Signed out, or another person on this phone: what the last one's taps were is nobody's business.
            CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
                auth.state.collect { state ->
                    when (state) {
                        AuthRepository.State.SignedOut -> clear()
                        is AuthRepository.State.SignedIn ->
                            prefs.all.keys.filter { read(it)?.accountId != state.user.id }.forEach(::forget)
                        else -> Unit
                    }
                }
            }
        }

        private fun account(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.takeIf { it !== leaving }?.user?.id

        private fun read(visitId: String): CrewDayPayNote? =
            prefs.getString(visitId, null)?.let { runCatching { adapter.fromJson(it) }.getOrNull() }

        fun of(visitId: String): CrewDayPayNote? = read(visitId)?.takeIf { it.accountId == account() }

        /**
         * The note of a new tap, on the disk before this returns, and so before the request goes out; with a number of its own where the
         * server takes one ([numbered]). Null: it isn't there, or the person is signing out. Then nothing may be sent.
         */
        suspend fun keep(
            visitId: String,
            kind: String,
            numbered: Boolean,
        ): CrewDayPayNote? =
            disk.withLock {
                val me = account() ?: return null
                val note = CrewDayPayNote(me, kind, if (numbered) UUID.randomUUID().toString() else null)
                val written = withContext(Dispatchers.IO) { prefs.edit().putString(visitId, adapter.toJson(note)).commit() }
                if (written && account() == me) return note
                forget(visitId)
                null
            }

        /** That the tap in [note] is over, also for when the app is opened again. It still takes the place of a new one. */
        suspend fun known(
            visitId: String,
            note: CrewDayPayNote,
        ): CrewDayPayNote {
            val now = note.copy(known = true)
            disk.withLock {
                if (of(visitId) != note) return now
                withContext(Dispatchers.IO) { prefs.edit(commit = true) { putString(visitId, adapter.toJson(now)) } }
            }
            return now
        }

        fun forget(visitId: String) = prefs.edit(commit = true) { remove(visitId) }

        /** Sign-out: nothing of this person's stays on the phone, and nothing is noted for them after this. */
        suspend fun leave() {
            leaving = auth.state.value
            clear()
        }

        private suspend fun clear() = disk.withLock { withContext(Dispatchers.IO) { prefs.edit(commit = true) { clear() } } }

        companion object {
            private const val FILE = "crew_day_pay_notes"
        }
    }
