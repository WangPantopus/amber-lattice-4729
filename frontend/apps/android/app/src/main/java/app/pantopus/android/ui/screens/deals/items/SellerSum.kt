@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * "You receive $344.25 after the card fee", a moment after a seller typed an amount (docs/product/deal-agent/17-founder-review.md,
 * 1.5). Nothing is shown until the server has answered for that very amount.
 */
internal class SellerSum(
    private val scope: CoroutineScope,
    private val read: suspend (cents: Int) -> String?,
) {
    private var cents: Int? = null
    private var job: Job? = null

    fun of(
        amount: Int?,
        onLine: (String?) -> Unit,
    ) {
        if (amount == cents) return
        cents = amount
        job?.cancel()
        onLine(null)
        if (amount == null) return
        job =
            scope.launch {
                delay(PAUSE)
                onLine(read(amount))
            }
    }

    private companion object {
        const val PAUSE = 600L
    }
}
