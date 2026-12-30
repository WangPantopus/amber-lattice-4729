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
import kotlinx.coroutines.withContext
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** That a tap that takes money went out: whose, of which [kind], and its number. Never a card or a sum. */
@JsonClass(generateAdapter = true)
data class CrewDayPayNote(
    val accountId: String,
    val kind: String,
    /** This very tap, and no other one of the same visit. */
    val id: String,
    /** The server knows it by [id]. Else nobody can ask for that very tap, and only the visit itself says how it ended. */
    val numbered: Boolean = false,
    /** How it ended is known, but something of the visit is still open: until that is over too, nothing may be tapped anew. */
    val known: Boolean = false,
) {
    val tryId: String? get() = id.takeIf { numbered }

    /** The same tap of the same person, whatever is known of it by now. */
    fun isSame(other: CrewDayPayNote?): Boolean = other != null && other.id == id && other.accountId == accountId
}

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

        /**
         * One at a time: what stands there is read, compared and changed in one step, so a late answer to one tap never touches the note of
         * another. A note under way is on the disk, or refused, before a sign-out clears it.
         */
        private val disk = Any()

        init {
            // Signed out, or another person on this phone: what the last one's taps were is nobody's business.
            CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
                auth.state.collect { state ->
                    when (state) {
                        AuthRepository.State.SignedOut -> clear()
                        is AuthRepository.State.SignedIn ->
                            synchronized(disk) { prefs.all.keys.filter { read(it)?.accountId != state.user.id }.forEach(::remove) }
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
         * The note of a new tap, on the disk before this returns, and so before the request goes out; known to the server by its number where
         * that takes one ([numbered]). Null: it isn't there, the person is signing out, or another tap of theirs is noted already, from
         * another page of the same visit. Then nothing may be sent.
         */
        suspend fun keep(
            visitId: String,
            kind: String,
            numbered: Boolean,
        ): CrewDayPayNote? =
            withContext(Dispatchers.IO) {
                synchronized(disk) {
                    val me = account()
                    if (me == null || of(visitId) != null) return@synchronized null
                    val note = CrewDayPayNote(me, kind, UUID.randomUUID().toString(), numbered)
                    val written = prefs.edit().putString(visitId, adapter.toJson(note)).commit()
                    if (written && account() == me) return@synchronized note
                    remove(visitId)
                    null
                }
            }

        /** That the tap in [note] is over, also for when the app is opened again. It still takes the place of a new one. */
        suspend fun known(
            visitId: String,
            note: CrewDayPayNote,
        ) = withContext(Dispatchers.IO) {
            synchronized(disk) {
                if (note.isSame(of(visitId))) prefs.edit(commit = true) { putString(visitId, adapter.toJson(note.copy(known = true))) }
            }
        }

        /** The very tap in [note] is done with. One noted since, or by another person, stays. */
        fun forget(
            visitId: String,
            note: CrewDayPayNote,
        ) = synchronized(disk) { if (note.isSame(read(visitId))) remove(visitId) }

        private fun remove(visitId: String) = prefs.edit(commit = true) { remove(visitId) }

        /** Sign-out: nothing of this person's stays on the phone, and nothing is noted for them after this. */
        suspend fun leave() {
            leaving = auth.state.value
            clear()
        }

        private suspend fun clear() = withContext(Dispatchers.IO) { synchronized(disk) { prefs.edit(commit = true) { clear() } } }

        companion object {
            private const val FILE = "crew_day_pay_notes"
        }
    }
