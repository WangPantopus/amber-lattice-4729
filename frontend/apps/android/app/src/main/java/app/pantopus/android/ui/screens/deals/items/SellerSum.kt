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
    private var line: String? = null
    private var job: Job? = null

    fun of(
        amount: Int?,
        onLine: (String?) -> Unit,
    ) {
        // The same amount again, as when its sheet is opened anew: what was read stands, and only what couldn't be is read again.
        val stands = amount == null || line != null || job?.isActive == true
        if (amount == cents && stands) return onLine(line)
        cents = amount
        line = null
        job?.cancel()
        onLine(null)
        if (amount == null) return
        job =
            scope.launch {
                delay(PAUSE)
                line = read(amount)
                onLine(line)
            }
    }

    private companion object {
        const val PAUSE = 600L
    }
}
