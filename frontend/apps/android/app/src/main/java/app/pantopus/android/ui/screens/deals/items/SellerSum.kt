@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the seller is left with. While it isn't [settled] it is about the amount before, and drawn pale. */
data class SumOf(val line: String, val settled: Boolean) {
    override fun toString(): String = "SumOf"
}

/**
 * "You receive $344.25 after the card fee", a moment after a seller typed an amount (docs/product/deal-agent/17-founder-review.md,
 * 1.5). The sum before stays, pale, until the server has answered for the new amount.
 */
internal class SellerSum(
    private val scope: CoroutineScope,
    private val read: suspend (cents: Int) -> String?,
) {
    private var cents: Int? = null
    private var shown: SumOf? = null
    private var job: Job? = null

    fun of(
        amount: Int?,
        onSum: (SumOf?) -> Unit,
    ) {
        // The same amount again, as when its sheet is opened anew: what was read stands, and only what couldn't be is read again.
        val stands = amount == null || shown?.settled == true || job?.isActive == true
        if (amount == cents && stands) return onSum(shown)
        cents = amount
        job?.cancel()
        shown = shown?.copy(settled = false).takeIf { amount != null }
        onSum(shown)
        if (amount == null) return
        job =
            scope.launch {
                delay(PAUSE)
                shown = read(amount)?.let { SumOf(it, settled = true) }
                onSum(shown)
            }
    }

    private companion object {
        const val PAUSE = 600L
    }
}
