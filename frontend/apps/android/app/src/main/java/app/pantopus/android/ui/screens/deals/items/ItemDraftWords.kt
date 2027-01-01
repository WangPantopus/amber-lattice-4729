@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import app.pantopus.android.data.api.models.deals.FactListDto
import app.pantopus.android.data.api.models.deals.FactRowDto
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.work.windowWords

/** What was said on the form, as its last step lists it, before the server has it. */
internal fun ItemDraft.lines(
    list: FactListDto?,
    free: Boolean,
): List<Pair<String, String>> =
    list?.facts.orEmpty().mapNotNull { fact -> wordsOf(fact)?.let { fact.label to it } } +
        listOfNotNull(
            ("Pickup" to pickupTimes.joinToString("; ", transform = ::windowWords)).takeIf { pickup },
            ("Delivery within $miles miles" to deliveryWords(free)).takeIf { delivery },
        )

private fun ItemDraft.deliveryWords(free: Boolean): String {
    val asks = dollarsToCents(price)?.takeIf { it > 0 && !free }?.let(::inDollars) ?: "Free"
    return "$asks · " + deliveryTimes.joinToString("; ", transform = ::windowWords)
}

private fun ItemDraft.wordsOf(fact: FactRowDto): String? {
    if (answerTo(fact) == null) return null
    val said = answers[fact.key].orEmpty()
    return when (fact.type) {
        FactRowDto.SIZE -> sides(fact.key).joinToString(" × ") + " in"
        FactRowDto.COUNT -> listOfNotNull(said, fact.unit).joinToString(" ")
        else -> fact.choices?.firstOrNull { it.value == said }?.label ?: said
    }
}
