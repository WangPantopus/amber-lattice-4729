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

    private val _waits = MutableStateFlow(false)

    /** The earlier hold is being let go, or it stays: there is nothing to press until the page says more. */
    val waits: StateFlow<Boolean> = _waits.asStateFlow()

    private val _chosen = MutableStateFlow(kept.get<String>(CHOSEN))

    /** The card Stripe has saved for this, by its setup. Nothing was asked of it yet. */
    val chosen: StateFlow<String?> = _chosen.asStateFlow()

    /** Stripe's form is open for this, and not for a reservation or for extra work. */
    val formOpen: Boolean get() = kept.get<String>(FORM) != null

    private var refused = false
    private var refusals = 0

    fun begin(visit: CrewDayVisitDto?) {
        refused = false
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

    private fun choose(setupId: String?) {
        kept[CHOSEN] = setupId
        _chosen.value = setupId
    }

    // ── The terms ──

    /** A yes to what stands here is on its way: nothing takes its place meanwhile. */
    fun sending() {
        refused = false
    }

    fun refused(code: String?) {
        refused = true
        refusals += 1
        _waits.value = code in NOTHING_TO_PRESS
    }

    /** Before a read begins; its answer comes to [follow] with this. */
    fun reading(): Int = refusals

    /** The visit from a read. One that began before the refusal may be as old as the terms that were refused. */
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
        const val FORM = "crewDay.card.yes.form"
        const val CHOSEN = "crewDay.card.yes.chosen"
    }
}

/** What another card would be asked for now; null while no other card is offered, and from an older server. */
internal val CrewDayVisitDto.cardTerms: CrewDayYesTermsDto? get() = yes?.card?.takeIf { it.isWhole }

/** Whether another card can be given now. A server that knows the yes says so with its terms; an older one only with its buttons. */
internal val CrewDayVisitDto.takesCard: Boolean get() = yes == null || cardTerms != null
