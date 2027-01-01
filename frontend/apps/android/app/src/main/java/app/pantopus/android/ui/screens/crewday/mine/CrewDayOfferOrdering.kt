package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.runtime.Composable
import app.pantopus.android.data.api.models.crewday.CrewDayBesideDto
import app.pantopus.android.data.api.models.crewday.CrewDayFitDto
import app.pantopus.android.ui.components.ChipPicker
import app.pantopus.android.ui.components.ChipPickerOption
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet

/** The server's reasons, and the order this home tapped; null [chosen]: the offers stand as they came. */
internal class CrewDayOfferOrdering(
    private val fit: CrewDayFitDto?,
    val chosen: String?,
    private val onChoose: (String?) -> Unit,
) {
    /** Why the offer fits this home or doesn't; the home may choose it either way. */
    fun reason(offerId: String): String? = fit?.reasons?.firstOrNull { it.offerId == offerId }?.text?.takeIf(String::isNotBlank)

    /** In the chosen order. What it doesn't name (an offer that ended, an open day) keeps its place after those. */
    fun <T> sorted(
        offers: List<T>,
        id: (T) -> String,
    ): List<T> {
        val ids = fit?.orders?.firstOrNull { it.key == chosen }?.ids ?: return offers
        val place = ids.withIndex().associate { (at, offer) -> offer to at }
        return offers.sortedBy { place[id(it)] ?: ids.size }
    }

    fun sorted(beside: CrewDayBesideDto?): CrewDayBesideDto? = beside?.copy(offers = sorted(beside.offers) { it.id })

    /** The server's orders, none marked until the home taps one. A tap on the marked one puts the page back. */
    @Composable
    fun Choices() {
        val orders = fit?.orders.orEmpty()
        if (orders.isEmpty()) return
        ChipPicker(
            options = orders.map { ChipPickerOption(it.key, it.label) },
            selectedId = chosen,
            onSelectionChange = onChoose,
            testTag = "crewDay.offers.order",
        )
        orders.firstOrNull { it.key == chosen }?.text?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        fit?.text?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
    }
}
