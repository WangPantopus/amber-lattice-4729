package app.pantopus.android.ui.screens.crewday.visit

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayYesTermsDto
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * What stands beside "Use this card", and what a tap on it says yes to. It stays as it was read while the page behind reads itself again:
 * other terms take its place only after the server refused these. [kept] while the app is away. Null where the visit has none, as from an
 * older server; then the card is sent as before.
 */
class CrewDayCardTerms(
    private val kept: SavedStateHandle,
) {
    private val _read = MutableStateFlow(restored())
    val read: StateFlow<CrewDayYesTermsDto?> = _read.asStateFlow()

    private val _waits = MutableStateFlow(false)

    /** The earlier hold is being let go: there is nothing to press until the page says more. */
    val waits: StateFlow<Boolean> = _waits.asStateFlow()

    /** The server refused what was read: the next ones it has are shown. */
    private var refused = false

    fun begin(visit: CrewDayVisitDto?) {
        refused = false
        _waits.value = false
        put(visit?.cardTerms)
    }

    fun refused(code: String?) {
        refused = true
        _waits.value = code == HOLD_CHANGING
    }

    /** The visit as it is now. */
    fun follow(visit: CrewDayVisitDto) {
        val now = visit.cardTerms ?: return
        if (!refused || now.shown == _read.value?.shown) return
        refused = false
        put(now)
    }

    private fun put(terms: CrewDayYesTermsDto?) {
        _read.value = terms
        kept[SHOWN] = terms?.shown
        kept[TOTAL] = terms?.totalCents
        kept[TEXT] = terms?.text
    }

    private fun restored(): CrewDayYesTermsDto? =
        CrewDayYesTermsDto(kept.get<String>(SHOWN).orEmpty(), kept.get<Int>(TOTAL) ?: 0, text = kept.get<String>(TEXT).orEmpty())
            .takeIf { it.isWhole }

    companion object {
        const val HOLD_CHANGING = "HOLD_CHANGING"
        private const val REVIEW_PAYMENT = "REVIEW_PAYMENT"
        private const val QUOTE_CHANGED = "QUOTE_CHANGED"

        /** Nothing was asked of the card: the same one can be used once the new terms are read. */
        val NOTHING_ASKED = setOf(QUOTE_CHANGED, REVIEW_PAYMENT, HOLD_CHANGING)

        private const val SHOWN = "crewDay.card.yes.shown"
        private const val TOTAL = "crewDay.card.yes.total"
        private const val TEXT = "crewDay.card.yes.text"
    }
}

/** What another card would be asked for now; null while no other card is offered, and from an older server. */
internal val CrewDayVisitDto.cardTerms: CrewDayYesTermsDto? get() = yes?.card?.takeIf { it.isWhole }
