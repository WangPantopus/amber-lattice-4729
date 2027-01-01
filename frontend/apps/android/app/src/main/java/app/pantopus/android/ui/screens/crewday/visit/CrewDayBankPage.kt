package app.pantopus.android.ui.screens.crewday.visit

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.crewday.CrewDayApproveDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.crewday.CrewDayPayNote
import app.pantopus.android.data.crewday.CrewDayPayNotes
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The bank's page closed with a yes, and the word about it, which took no number, hasn't ended it. [about]: the server's code for the card,
 * [cents] the sum it was asked for. [answered]: the server did answer, and the visit still waits for that card. [text]: its own sentence, where it
 * refused; only in memory.
 */
internal data class CrewDayApproved(
    val about: String,
    val cents: Int,
    val answered: Boolean = false,
    val text: String? = null,
)

/**
 * What the bank's own page was opened for: whose tap, by which note, and for which card. [kept] also over a restart. Another view may have
 * closed that tap meanwhile and begun another one, or another person may be signed in: then what the bank says is none of theirs.
 */
internal class CrewDayBankPage(
    private val kept: SavedStateHandle,
    private val notes: CrewDayPayNotes,
    private val visitId: String,
) {
    val isOpen: Boolean get() = kept.get<Boolean>(OPEN) == true

    /** The server's code for the card. */
    val about: String? get() = kept[ABOUT]

    /** The note it was opened for, as it was then; null where the server takes no number. */
    val opening: CrewDayPayNote?
        get() {
            val who = kept.get<String>(WHO) ?: return null
            return kept.get<String>(NOTE)?.let { CrewDayPayNote(who, CrewDayPayTap.Check.name, it, numbered = true, about = about) }
        }

    /** That very note, where it still stands. */
    val own: CrewDayPayNote? get() = notes.of(visitId)?.takeIf { it.isSame(opening) && it.about == about }

    /** The same person, and no tap at all is noted. */
    val nothingStands: Boolean get() = kept.get<String>(WHO).let { it != null && it == notes.person() } && notes.of(visitId) == null

    private val _approved = MutableStateFlow(restored())
    val approved: StateFlow<CrewDayApproved?> = _approved.asStateFlow()

    private fun restored(): CrewDayApproved? {
        val code = about ?: return null
        val cents = kept.get<Int>(CENTS) ?: return null
        return kept.get<Boolean>(ANSWERED)?.let { CrewDayApproved(code, cents, it) }
    }

    /** The bank said yes, and its word goes out or went out. Without a code or a sum nobody could tell later what it was for. */
    fun said(
        answered: Boolean,
        text: String? = null,
    ) {
        kept[ANSWERED] = answered
        _approved.value = restored()?.copy(text = text)
    }

    /** Its word has ended, or the visit doesn't wait for that card any more. */
    fun settled() {
        kept[ANSWERED] = null
        _approved.value = null
    }

    fun follow(now: CrewDayVisitDto) {
        if (_approved.value?.let(now::waitsOn) == false) settled()
    }

    /** Somebody else is signed in: what the bank said is none of theirs. */
    fun followPerson(person: String?) {
        if (person != null && person != kept.get<String>(WHO)) settled()
    }

    fun opened(
        note: CrewDayPayNote?,
        about: String?,
        cents: Int?,
    ) {
        settled()
        kept[CENTS] = cents
        kept[OPEN] = true
        kept[NOTE] = note?.id
        kept[WHO] = notes.person()
        kept[ABOUT] = about
    }

    fun closed() {
        kept[OPEN] = false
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
    )

    /** Still the current tap, of the same person. A server that takes no number for it writes no note: then no tap at all may stand. */
    fun isCurrent(ask: Ask): Boolean {
        if (ask.who != notes.person()) return false
        val note = ask.note ?: return notes.of(visitId) == null
        return note.isSame(notes.of(visitId))
    }

    private companion object {
        const val OPEN = "crewDay.card.atBank"
        const val NOTE = "crewDay.card.bankNote"
        const val WHO = "crewDay.card.bankWho"
        const val ABOUT = "crewDay.card.bankFor"
        const val CENTS = "crewDay.card.bankCents"
        const val ANSWERED = "crewDay.card.bankAnswered"
    }
}
