package app.pantopus.android.ui.screens.crewday.visit

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayYesTermsDto
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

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

    /** A tap was on its way when the app went away: nobody here knows how it ended. */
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

    /** A typed replacement must not outlive the visit's in-memory refusal and fresh-read checks. */
    private var replacing = false
    private var replacementForm: String? = null
    private val form: String? get() = if (replacing) replacementForm else kept.get<String>(FORM)

    /** Stripe's form is open for this, and not for a reservation or for extra work. */
    val formOpen: Boolean get() = form != null

    /**
     * What stands here has to be read anew: it was refused, or it is from before the app was closed. The server's code changes with each
     * card that is given, so terms from then may only keep the sheet open until the first read.
     */
    private var refused = interrupted || _read.value != null

    private var refusals = 0

    /** Independent of the visit's status, which can change on another phone. */
    val statusOnly = kept.getStateFlow(STATUS_ONLY, false)

    init {
        if (interrupted) discardChange()
    }

    fun begin(visit: CrewDayVisitDto?) {
        clearStatus()
        refused = false
        _waits.value = false
        formLeft()
        drop()
        put(visit)
    }

    /** Reopening this visit's sheet still requires a fresh typed review, including after another decline. */
    internal fun beginReplacement(visit: CrewDayVisitDto) {
        replacing = true
        begin(visit)
    }

    // ── The card ──

    fun formOpened(setupId: String) {
        if (replacing) replacementForm = setupId else kept[FORM] = setupId
    }

    /** Closed without another card: one chosen before stays. */
    fun formLeft() {
        replacementForm = null
        kept[FORM] = null
    }

    fun taken() = choose(form).also { formLeft() }

    fun drop() = choose(null)

    private fun choose(setupId: String?) {
        kept[PAYING] = null
        kept[CHOSEN] = setupId.takeUnless { replacing }
        _chosen.value = setupId
    }

    // ── The terms ──

    /** An interrupted card change starts with a status read, even on servers without numbered attempts. */
    fun sending() {
        refused = false
        kept[PAYING] = true
        kept[CHOSEN] = null
    }

    fun refused(code: String?) = readAnew(waits = code in NOTHING_TO_PRESS)

    /** Close the old review without treating a fresh visit as the result of this setup. */
    fun discardChange() {
        formLeft()
        drop()
        refusals++
        refused = false
        _waits.value = false
        put(null)
        kept[STATUS_ONLY] = true
    }

    fun clearStatus() {
        kept[STATUS_ONLY] = false
    }

    private fun readAnew(waits: Boolean) {
        refused = true
        kept[PAYING] = null
        refusals += 1
        _waits.value = waits
    }

    /** Before a read begins; its answer comes to [follow] with this. */
    fun reading(): Int = refusals

    /** A read that began before the refusal may be as old as the terms that were refused. */
    fun follow(
        visit: CrewDayVisitDto,
        began: Int,
    ) {
        if (!refused || began != refusals) return
        refused = false
        put(visit)
    }

    private fun put(visit: CrewDayVisitDto?) {
        val terms = visit?.cardTerms
        if (terms != null) _waits.value = false
        kept[PAYING] = null
        _read.value = terms?.let { CrewDayCardRead(it, pays = visit.status == "payment_failed") }
        kept[SHOWN] = terms?.shown.takeUnless { replacing }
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
        const val STATUS_ONLY = "crewDay.card.statusOnly"
        const val FORM = "crewDay.card.yes.form"
        const val CHOSEN = "crewDay.card.yes.chosen"
    }
}

/** What another card would be asked for now; null while no other card is offered, and from an older server. */
internal val CrewDayVisitDto.cardTerms: CrewDayYesTermsDto? get() = yes?.card?.takeIf { it.isWhole }

/** Whether another card can be given now. A server that knows the yes says so with its terms; an older one only with its buttons. */
internal val CrewDayVisitDto.takesCard: Boolean get() = yes == null || cardTerms != null
