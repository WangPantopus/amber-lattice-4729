package app.pantopus.android.data.crewday

import android.content.Context
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/** That a tap that takes money went out: whose, of which [kind], and its number. Never a card or a sum. */
data class CrewDayPayNote(
    val accountId: String,
    val kind: String,
    /** This very tap, and no other one of the same visit. */
    val id: String,
    /** The server knows it by [id]. Else nobody can ask for that very tap: it had no number, or what stands here can't be read. */
    val numbered: Boolean = false,
    /** How it ended is known, but something of the visit is still open: until that is over too, nothing may be tapped anew. */
    val known: Boolean = false,
    /**
     * With the bank's own page: the server's code for the card it was opened for. It says nothing about the card, and another one has another.
     * With a yes to an offer or to extra work: the server's id of that.
     */
    val about: String? = null,
) {
    val tryId: String? get() = id.takeIf { numbered }

    /** The same tap of the same person, whatever is known of it by now. */
    fun isSame(other: CrewDayPayNote?): Boolean = other != null && other.id == id && other.accountId == accountId
}

/** How far the bank's own page got, and the word about its yes. Only [Yes] and [Heard] know of a yes. */
enum class CrewDayBankWord {
    /** The page is open, or the app went away behind it. */
    Open,

    /** The app went away behind it: nobody knows what the bank said, and the visit hasn't been looked at since on a press. */
    Unheard,

    /** The same, and the visit still asks for that very card and sum. */
    Maybe,

    /** Finished on a press after [Maybe], and no answer yet. */
    MaybeSent,

    /** The bank said yes, and the server hasn't answered to that yet. */
    Yes,

    /** The server has answered, and still asks for it. */
    Heard,
}

/**
 * What the bank's own page was opened for: whose visit, by which numbered tap ([noteId], null where the server takes none), the server's code for
 * the card and the sum. The code says nothing about the card itself. It stays through Back and a closed app, until the visit has moved on.
 */
data class CrewDayBankNote(
    val accountId: String,
    val noteId: String?,
    val about: String?,
    val cents: Int?,
    val word: CrewDayBankWord,
    /** The tap it came to. Where the server takes no number for the bank's word, what the visit says of its payment can end the question then. */
    val by: String? = null,
    /** What that tap said yes to, where it was one of several things: the server's id of an offer or of extra work. */
    val to: String? = null,
)

/**
 * Taps on a visit that take money and that no answer has come to yet, also when the app is closed or the phone starts anew. Written down
 * before the request goes out, and gone once the server says what became of that very tap. Time alone never says it.
 *
 * A file for each visit: one that can't be read is still there, and never counts as none.
 */
@Singleton
@Suppress("TooManyFunctions")
class CrewDayPayNotes
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val auth: AuthRepository,
    ) {
        private val root = File(context.noBackupFilesDir, "crew-day-pay")

        /** The session whose sign-out has begun: nothing more is noted, and so nothing sent, for it. */
        @Volatile private var leaving: AuthRepository.State? = null

        /**
         * One at a time: what stands there is read, compared and changed in one step, so a late answer to one tap never touches the note of
         * another. A note under way is on the disk, or refused, before a sign-out clears it.
         */
        private val disk = Any()

        /** What this very app has out at this moment, by [CrewDayPayNote.id]; nothing after a relaunch. */
        private val out = ConcurrentHashMap.newKeySet<String>()

        /**
         * From the note to the answer, also while the bank's page is open: asking what became of it now would close its number, and with it a
         * payment that was just sent.
         */
        fun isUnderWay(note: CrewDayPayNote): Boolean = note.id in out

        fun leaves(note: CrewDayPayNote) {
            out += note.id
        }

        /** Its answer is there, or nobody waits for one any more. */
        fun landed(note: CrewDayPayNote) {
            out -= note.id
        }

        /** Visits whose bank page this very app has open; nothing after a relaunch. */
        private val atBank = ConcurrentHashMap.newKeySet<String>()

        fun isAtBank(visitId: String): Boolean = visitId in atBank

        fun goesToBank(visitId: String) {
            atBank += visitId
        }

        fun leftBank(visitId: String) {
            atBank -= visitId
        }

        init {
            // Signed out, or another person on this phone: what the last one's taps were is nobody's business.
            CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
                auth.state.collect { state ->
                    when (state) {
                        AuthRepository.State.SignedOut -> clear()
                        is AuthRepository.State.SignedIn -> clearOthers(state.user.id)
                        else -> Unit
                    }
                }
            }
        }

        private fun account(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.takeIf { it !== leaving }?.user?.id

        /** Whose taps are noted now; null while nobody is signed in, or somebody is signing out. */
        fun person(): String? = account()

        /** Drop a private payment review as soon as the payer changes. */
        fun people(): Flow<String?> = auth.state.map { account() }.distinctUntilChanged()

        private fun fileOf(visitId: String) = File(root, visitId.filter { it.isLetterOrDigit() || it == '-' })

        /** Null only where no file is. One whose person can't be read has none: it counts for whoever is signed in. */
        private fun read(file: File): CrewDayPayNote? {
            if (!file.exists()) return null
            val bytes = runCatching { file.readBytes() }.getOrDefault(ByteArray(0))
            val said = runCatching { JSONObject(String(bytes)) }.getOrDefault(JSONObject())
            val local = "local-" + UUID.nameUUIDFromBytes(bytes)
            // The number stood under another name before; what isn't one is damage, and never sent to the server.
            val number = said.text("tryId") ?: said.text("id").takeIf { said.optBoolean("numbered") }
            val sound = said.optBoolean("numbered") == false || number != null
            if (!sound || (number != null && !NUMBER.matches(number))) return CrewDayPayNote(said.text("accountId").orEmpty(), "", local)
            return CrewDayPayNote(
                accountId = said.text("accountId").orEmpty(),
                kind = said.text("kind").orEmpty(),
                id = number ?: said.text("id") ?: local,
                numbered = number != null,
                known = number != null && said.optBoolean("known"),
                about = said.text("about"),
            )
        }

        private fun JSONObject.text(name: String): String? = if (isNull(name)) null else optString(name).takeIf(String::isNotBlank)

        fun of(visitId: String): CrewDayPayNote? {
            val me = account() ?: return null
            val note = read(fileOf(visitId)) ?: return null
            return if (note.accountId.isEmpty()) note.copy(accountId = me) else note.takeIf { it.accountId == me }
        }

        private fun write(
            visitId: String,
            note: CrewDayPayNote,
        ): Boolean =
            write(
                fileOf(visitId),
                JSONObject()
                    .put("accountId", note.accountId)
                    .put("kind", note.kind)
                    .put("id", note.id)
                    .put("numbered", note.numbered)
                    .put("known", note.known)
                    .putOpt("about", note.about),
            )

        private fun write(
            file: File,
            text: JSONObject,
        ): Boolean =
            runCatching {
                root.mkdirs()
                val fresh = File(root, "${file.name}$FRESH")
                FileOutputStream(fresh).use {
                    it.write(text.toString().toByteArray())
                    it.fd.sync()
                }
                fresh.renameTo(file)
            }.getOrDefault(false)

        // ── What the bank's own page was opened for ──

        /** Beside the visit's own note: no name of a visit has a dot. */
        private fun bankFileOf(visitId: String) = File(root, "${fileOf(visitId).name}$BANK")

        /** This person's; null for none, and for one that can't be read: then nobody can say which card and sum it was. */
        fun bank(visitId: String): CrewDayBankNote? {
            val me = account() ?: return null
            val said = runCatching { JSONObject(bankFileOf(visitId).readText()) }.getOrNull() ?: return null
            val word = CrewDayBankWord.entries.firstOrNull { it.name == said.text("word") } ?: return null
            val cents = said.optInt("cents").takeIf { it > 0 }
            return CrewDayBankNote(
                accountId = said.text("accountId").orEmpty(),
                noteId = said.text("noteId"),
                about = said.text("about"),
                cents = cents,
                word = word,
                by = said.text("by"),
                to = said.text("to"),
            ).takeIf { it.accountId == me }
        }

        /** On the disk before this returns. False: it isn't there, or its person isn't signed in any more. */
        fun keepBank(
            visitId: String,
            note: CrewDayBankNote,
        ): Boolean =
            synchronized(disk) {
                if (account() != note.accountId) return false
                val text =
                    JSONObject()
                        .put("accountId", note.accountId)
                        .put("numbered", false)
                        .put("word", note.word.name)
                        .putOpt("by", note.by)
                        .putOpt("to", note.to)
                        .putOpt("noteId", note.noteId)
                        .putOpt("about", note.about)
                        .putOpt("cents", note.cents)
                write(bankFileOf(visitId), text)
            }

        fun forgetBank(visitId: String) = synchronized(disk) { if (bank(visitId) != null) bankFileOf(visitId).delete() }

        /**
         * The note of a new tap, on the disk before this returns, and so before the request goes out; known to the server by its number where
         * that takes one ([numbered]). Null: it isn't there, the person is signing out, or something is noted already, by another page of the
         * same visit or in a form that can't be read. Then nothing may be sent. It counts as under way until [landed].
         * [inPlaceOf]: the tap that this one may follow although it hasn't ended, by the server's word about its bank. One step on the disk puts
         * this one there: a closed app finds one of the two, never none.
         */
        suspend fun keep(
            visitId: String,
            kind: String,
            numbered: Boolean,
            about: String? = null,
            inPlaceOf: CrewDayPayNote? = null,
        ): CrewDayPayNote? {
            var noted: CrewDayPayNote? = null
            try {
                return withContext(Dispatchers.IO) {
                    synchronized(disk) {
                        val me = account()
                        val there = of(visitId)
                        val free = there == null || (there.isSame(inPlaceOf) && !isUnderWay(there))
                        if (me == null || !free) return@synchronized null
                        val note = CrewDayPayNote(me, kind, UUID.randomUUID().toString(), numbered, about = about)
                        // Before any page can read it.
                        noted = note
                        leaves(note)
                        val written = write(visitId, note)
                        if (written && account() == me) return@synchronized note
                        landed(note)
                        if (written) fileOf(visitId).delete()
                        null
                    }
                }
            } catch (gone: CancellationException) {
                // The page was left meanwhile: nothing goes out for it. The note stays, and is asked about as any open one.
                noted?.let(::landed)
                throw gone
            }
        }

        /** That the tap in [note] is over, also for when the app is opened again. It still takes the place of a new one. */
        suspend fun known(
            visitId: String,
            note: CrewDayPayNote,
        ) = withContext(Dispatchers.IO) {
            synchronized(disk) { if (note.isSame(of(visitId))) write(visitId, note.copy(known = true)) }
        }

        /** The very tap in [note] is done with. One noted since, or by another person, stays. */
        fun forget(
            visitId: String,
            note: CrewDayPayNote,
        ) = synchronized(disk) { if (note.isSame(of(visitId))) fileOf(visitId).delete() }

        /** Sign-out: nothing of this person's stays on the phone, and nothing is noted for them after this. */
        suspend fun leave() {
            leaving = auth.state.value
            clear()
        }

        private suspend fun clear() = withContext(Dispatchers.IO) { synchronized(disk) { root.deleteRecursively() } }

        /** What can't be read stays: it may be this person's. */
        private fun clearOthers(accountId: String) =
            synchronized(disk) {
                root.listFiles().orEmpty().filter { read(it)?.accountId.orEmpty() !in setOf("", accountId) }.forEach { it.delete() }
            }

        companion object {
            private const val FRESH = ".new"
            private const val BANK = ".bank"
            private val NUMBER = Regex("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
        }
    }
