package app.pantopus.android.ui.screens.crewday.visit

import app.pantopus.android.data.api.models.crewday.CrewDayApproveDto
import app.pantopus.android.data.api.models.crewday.CrewDayPayDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.crewday.CrewDayBankNote
import app.pantopus.android.data.crewday.CrewDayBankWord
import app.pantopus.android.data.crewday.CrewDayPayNote
import app.pantopus.android.data.crewday.CrewDayPayNotes
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The bank's page has closed, or the app went away behind it, and the visit hasn't moved on. [about]: the server's code for the card, [cents] the
 * sum the bank was asked for. [text]: the server's own sentence, where it refused; only in memory.
 */
internal data class CrewDayApproved(
    val about: String,
    val cents: Int,
    val word: CrewDayBankWord,
    val text: String? = null,
) {
    /** The bank is known to have said yes. */
    val sure: Boolean get() = word == CrewDayBankWord.Yes || word == CrewDayBankWord.Heard

    /** Looked at since, so that it can be finished on a press. */
    val seen: Boolean get() = word != CrewDayBankWord.Unheard

    /** Nothing about it is on its way or lost: another card may stand beside it. */
    val answered: Boolean get() = word == CrewDayBankWord.Maybe || word == CrewDayBankWord.Heard
}

/**
 * What the bank's own page was opened for, and what came of it. On the disk beside the taps, so that it outlives Back and a closed app, and
 * goes at sign-out. Its word to the server can take the payment or hold the card: after the one check when that page closes with a yes, it only
 * goes out on a press that says so.
 */
internal class CrewDayBankPage(
    private val notes: CrewDayPayNotes,
    private val visitId: String,
) {
    private val kept: CrewDayBankNote? get() = notes.bank(visitId)

    /** This very page opened it. */
    private var here = false

    /** Open on this phone right now. */
    val isOpen: Boolean get() = notes.isAtBank(visitId)

    /** The server's code for the card. */
    val about: String? get() = kept?.about

    /** The note it was opened for, as it was then; null where the server takes no number. */
    val opening: CrewDayPayNote?
        get() {
            val was = kept ?: return null
            return was.noteId?.let { CrewDayPayNote(was.accountId, CrewDayPayTap.Check.name, it, numbered = true, about = was.about) }
        }

    /** The tap it was opened for; null where nobody can say. */
    val asked: CrewDayAsked? get() = kept?.let { CrewDayAsked(it.by, it.to) }

    /** That very note, where it still stands. */
    val own: CrewDayPayNote? get() = notes.of(visitId)?.takeIf { it.isSame(opening) && it.about == about }

    /** The same person, and no tap at all is noted. */
    val nothingStands: Boolean get() = kept != null && notes.of(visitId) == null

    private val _approved = MutableStateFlow(restored())
    val approved: StateFlow<CrewDayApproved?> = _approved.asStateFlow()

    /** Without a code or a sum nobody can tell what it was for. */
    private fun CrewDayBankNote.shown(text: String? = null): CrewDayApproved? {
        val (code, sum) = (about ?: return null) to (cents ?: return null)
        return if (word == CrewDayBankWord.Open) null else CrewDayApproved(code, sum, word, text)
    }

    private fun restored(): CrewDayApproved? = kept?.shown()

    /** What another page of this visit has learned meanwhile. */
    fun catchUp() {
        val now = restored()
        if (now?.word != _approved.value?.word || now?.about != _approved.value?.about) _approved.value = now
    }

    fun said(
        word: CrewDayBankWord,
        text: String? = null,
        noteId: String? = kept?.noteId,
    ) {
        val now = kept?.copy(word = word, noteId = noteId) ?: return
        val shown = now.shown(text) ?: return settled()
        notes.keepBank(visitId, now)
        _approved.value = shown
    }

    /** It goes out now, by the number in [note]. Until its answer is there nothing else is offered beside it, also after a restart. */
    fun sent(note: CrewDayPayNote?) {
        val sure = _approved.value?.sure == true
        said(if (sure) CrewDayBankWord.Yes else CrewDayBankWord.MaybeSent, noteId = note?.id)
    }

    /** The server answered, and still asks for that card. */
    fun heard(text: String? = null) = said(if (_approved.value?.sure == true) CrewDayBankWord.Heard else CrewDayBankWord.Maybe, text)

    /** The app went away behind the bank's page, and nobody heard what the bank said. True: just found out. */
    fun cutOff(): Boolean {
        if (isOpen || kept?.word != CrewDayBankWord.Open) return false
        said(CrewDayBankWord.Unheard)
        return true
    }

    /** The server has closed the number in [note] before the word arrived, so a new one may follow: on a press. */
    fun neverArrived(note: CrewDayPayNote) {
        val was = kept?.takeIf { it.noteId == note.id && !isOpen } ?: return
        if (was.word == CrewDayBankWord.Open || was.word == CrewDayBankWord.Unheard) said(CrewDayBankWord.Maybe)
    }

    /** Read anew on a press, and the visit still asks for it. */
    fun lookedAt() {
        if (_approved.value?.seen == false) said(CrewDayBankWord.Maybe)
    }

    /** Its word has ended, or the visit doesn't wait for that card any more. */
    fun settled() {
        notes.forgetBank(visitId)
        _approved.value = null
    }

    fun follow(now: CrewDayVisitDto) {
        if (_approved.value?.let(now::waitsOn) == false) settled()
    }

    /**
     * Nobody heard a yes from the bank to a "Pay", or to another card for a payment that failed, and the server took no number for it. A visit
     * that was asked for after that says that its bank still waits, and its button names this very card and sum; for a plain "Pay" also that no
     * payment is open. Then "Pay" is the way on: the server ends the old payment before it makes a new one. [was]: how it stood when that read
     * began.
     */
    fun endedBy(
        now: CrewDayVisitDto,
        was: CrewDayApproved?,
    ) {
        if (was == null || was.sure || was != _approved.value) return
        val by = kept?.takeIf { it.noteId == null && it.to == null }?.by ?: return
        if (by != CrewDayPayTap.Pay.name && by != CrewDayPayTap.Card.name) return
        if (now.status != PAYMENT_FAILED || now.pay == null) return
        val none = by == CrewDayPayTap.Pay.name && now.noPaymentOpen == true
        val waits = now.paymentNeedsApproval == true && now.waitsOn(was) && now.pay.names(was)
        if (none || waits) settled()
    }

    private fun CrewDayPayDto?.names(was: CrewDayApproved): Boolean = this?.totalCents == was.cents && !cardLast4.isNullOrBlank()

    /** Somebody else is signed in: what the bank said is none of theirs. */
    fun followPerson(person: String?) {
        if (person != null && kept == null) _approved.value = null
    }

    /** False: it couldn't be written down, so the page may not open. */
    fun opened(
        note: CrewDayPayNote?,
        about: String?,
        cents: Int?,
        by: CrewDayAsked?,
    ): Boolean {
        settled()
        val who = notes.person() ?: return false
        here = true
        notes.goesToBank(visitId)
        if (notes.keepBank(visitId, CrewDayBankNote(who, note?.id, about, cents, CrewDayBankWord.Open, by?.tap, by?.to))) return true
        closed()
        return false
    }

    fun closed() {
        here = false
        notes.leftBank(visitId)
    }

    /** The visit's page is gone, and with it whoever would hear the bank. */
    fun gone() {
        if (here) closed()
    }

    /**
     * An approval as it came: the note of its tap, the card's code, everything of the visit it came with, and whose step asked. Only in
     * memory: after a restart no approval is opened again.
     */
    class Ask(
        val approve: CrewDayApproveDto,
        val note: CrewDayPayNote?,
        val about: String?,
        val terms: List<Any?>?,
        val who: String,
        /** The tap it came to. */
        val by: CrewDayAsked?,
    )

    /** Still the current tap, of the same person. A server that takes no number for it writes no note: then no tap at all may stand. */
    fun isCurrent(ask: Ask): Boolean {
        if (ask.who != notes.person()) return false
        val note = ask.note ?: return notes.of(visitId) == null
        return note.isSame(notes.of(visitId))
    }
}
