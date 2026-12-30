package app.pantopus.android.ui.screens.crewday.visit

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayYesTermsDto
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.UUID

/** What stands beside the button; [pays]: work that is done is paid with it, now. */
data class CrewDayCardRead(
    val terms: CrewDayYesTermsDto,
    val pays: Boolean,
)

/**
 * Another card for a visit where the server says what a tap agrees to: the terms as they were read, and the card that was typed for them.
 * They stay while the page behind reads itself again. Other terms take their place only once, from a read that began after the server
 * refused these. [kept] while the app is away.
 */
class CrewDayCardTerms(
    private val kept: SavedStateHandle,
) {
    private val _read = MutableStateFlow(restored())

    /** Null where the visit has no terms, as from an older server, or none any more. */
    val read: StateFlow<CrewDayCardRead?> = _read.asStateFlow()

    /** A payment was on its way when the app went away: nobody here knows how it ended. */
    private val interrupted = kept.get<Boolean>(PAYING) == true

    private val _waits = MutableStateFlow(interrupted)

    /**
     * There is nothing to agree to until the visit is read again: the earlier hold is being let go or stays, or a payment got no answer,
     * and then no button pays before the server has said that it still waits.
     */
    val waits: StateFlow<Boolean> = _waits.asStateFlow()

    private val _chosen = MutableStateFlow(kept.get<String>(CHOSEN))

    /** The card Stripe has saved for this, by its setup. Nothing was asked of it yet. */
    val chosen: StateFlow<String?> = _chosen.asStateFlow()

    /** Stripe's form is open for this, and not for a reservation or for extra work. */
    val formOpen: Boolean get() = kept.get<String>(FORM) != null

    private var refused = interrupted

    /** A payment got no answer, and the visit hasn't been read since. */
    var unsure = interrupted
        private set
    private var refusals = 0

    fun begin(visit: CrewDayVisitDto?) {
        // Closed and opened again it is as unknown as before.
        if (unsure) return
        refused = false
        _waits.value = false
        formLeft()
        drop()
        put(visit)
    }

    // ── The card ──

    fun formOpened(setupId: String) {
        kept[FORM] = setupId
    }

    /** Closed without another card: one chosen before stays. */
    fun formLeft() {
        kept[FORM] = null
    }

    fun taken() = choose(kept.get<String>(FORM)).also { formLeft() }

    fun drop() = choose(null)

    /** The number of a hold with this [card] on these [terms]: the same one for as long as the same request may go out again. */
    fun number(
        card: String,
        terms: CrewDayYesTermsDto,
    ): String {
        val same = "$card|${terms.shown}|${terms.totalCents}"
        if (kept.get<String>(TRY_OF) != same) {
            kept[TRY_OF] = same
            kept[TRY] = UUID.randomUUID().toString()
        }
        return kept.get<String>(TRY).orEmpty()
    }

    private fun choose(setupId: String?) {
        kept[PAYING] = null
        kept[TRY_OF] = null
        kept[CHOSEN] = setupId
        _chosen.value = setupId
    }

    // ── The terms ──

    /** A yes to what stands here is on its way: nothing takes its place meanwhile. */
    fun sending() {
        refused = false
        kept[PAYING] = _read.value?.pays
    }

    fun refused(code: String?) {
        // That tap is over: the next one has a number of its own.
        kept[TRY_OF] = null
        readAnew(waits = code in NOTHING_TO_PRESS)
    }

    /**
     * No answer came. A hold may be asked for again with the same tap: the server knows one it has done. A payment may not: the visit is
     * read first, and the button is there again only with what the server says then.
     */
    fun unanswered() {
        if (_read.value?.pays != true) return
        readAnew(waits = true)
        unsure = true
    }

    private fun readAnew(waits: Boolean) {
        refused = true
        unsure = false
        refusals += 1
        _waits.value = waits
    }

    /** Before a read begins; its answer comes to [follow] with this. */
    fun reading(): Int = refusals

    /**
     * The visit from a read. One that began before the refusal may be as old as the terms that were refused. True: a payment nobody had an
     * answer about is settled, or the bank is being asked, and the visit itself says which.
     */
    fun follow(
        visit: CrewDayVisitDto,
        began: Int,
    ): Boolean {
        if (!refused || began != refusals) return false
        val settled = unsure && visit.cardTerms == null
        refused = false
        unsure = false
        put(visit)
        return settled
    }

    private fun put(visit: CrewDayVisitDto?) {
        val terms = visit?.cardTerms
        if (terms != null) _waits.value = false
        kept[PAYING] = null
        _read.value = terms?.let { CrewDayCardRead(it, pays = visit.status == "payment_failed") }
        kept[SHOWN] = terms?.shown
        kept[TOTAL] = terms?.totalCents
        kept[TEXT] = terms?.text
        kept[PAYS] = _read.value?.pays
    }

    private fun restored(): CrewDayCardRead? =
        CrewDayYesTermsDto(kept.get<String>(SHOWN).orEmpty(), kept.get<Int>(TOTAL) ?: 0, text = kept.get<String>(TEXT).orEmpty())
            .takeIf { it.isWhole }
            ?.let { CrewDayCardRead(it, pays = kept.get<Boolean>(PAYS) == true) }

    private companion object {
        /** The earlier hold is being let go, or stays because the crew is on its way. */
        val NOTHING_TO_PRESS = setOf("HOLD_CHANGING", "HOLD_STAYS")
        const val SHOWN = "crewDay.card.yes.shown"
        const val TOTAL = "crewDay.card.yes.total"
        const val TEXT = "crewDay.card.yes.text"
        const val PAYS = "crewDay.card.yes.pays"
        const val PAYING = "crewDay.card.yes.paying"
        const val FORM = "crewDay.card.yes.form"
        const val CHOSEN = "crewDay.card.yes.chosen"
        const val TRY = "crewDay.card.yes.try"
        const val TRY_OF = "crewDay.card.yes.tryOf"
    }
}

/** What another card would be asked for now; null while no other card is offered, and from an older server. */
internal val CrewDayVisitDto.cardTerms: CrewDayYesTermsDto? get() = yes?.card?.takeIf { it.isWhole }

/** Whether another card can be given now. A server that knows the yes says so with its terms; an older one only with its buttons. */
internal val CrewDayVisitDto.takesCard: Boolean get() = yes == null || cardTerms != null
