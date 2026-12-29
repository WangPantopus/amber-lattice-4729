@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile.storefront

import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.CommerceCode
import app.pantopus.android.data.orders.CommerceProblem
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.paylinks.PendingCheckout
import app.pantopus.android.data.paylinks.PendingCheckoutStore
import app.pantopus.android.ui.screens.orders.Became
import app.pantopus.android.ui.screens.orders.became
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The order that was started from this bag before. It stays on file until the server has said that nothing of it is left on a
 * card: another one never begins while it may be in, or may still have a hold, and never without a word where money isn't back.
 */
internal class LastOrder(
    private val orders: StorefrontOrdersRepository,
    private val pending: PendingCheckoutStore,
    private val account: () -> String,
    private val subject: () -> String,
) {
    /** The ended order they were told of whose money isn't back yet: another tap after that is their own choice. */
    private var toldOf: String? = null

    suspend fun read(): PendingCheckout? = withContext(Dispatchers.IO) { pending.read(account(), subject()) }

    suspend fun forget() = withContext(Dispatchers.IO) { pending.clear(account(), subject()) }

    /** The order as the server has it now; null while nobody knows. Off file once it is over for certain, and only then. */
    suspend fun asItIs(orderId: String): BuyerOrderDto? {
        val order = (orders.order(orderId) as? NetworkResult.Success)?.data
        if (order?.became == Became.Over) forget()
        return order
    }

    /**
     * The request was refused. On its first try nothing was made of it. A request that was sent before stays on file: that answer may
     * be the one that was lost, and a refusal can come before the server looks for it.
     */
    private suspend fun wasRefused(firstTry: Boolean) {
        val begun = read()?.invoiceId
        if (begun != null) {
            asItIs(begun)
        } else if (firstTry) {
            forget()
        }
    }

    /** True when that answer says nothing about the order: none came, or it can't be read. It may have been placed then. */
    suspend fun unheard(
        error: NetworkError,
        problem: CommerceProblem,
        firstTry: Boolean,
    ): Boolean {
        val unheard = problem.mayPassLater || error is NetworkError.Decoding
        if (!unheard && problem.code != CommerceCode.REQUEST_REUSED) wasRefused(firstTry)
        return unheard
    }

    /** Calls the order off and answers how it stands; null while nobody knows. */
    suspend fun callOff(orderId: String): BuyerOrderDto? {
        val order = (orders.cancel(orderId) as? NetworkResult.Success)?.data ?: return asItIs(orderId)
        if (order.became == Became.Over) forget()
        return order
    }

    /** Why no new order may follow this one that came to nothing; null when one may. */
    suspend fun whyNotAfter(order: BuyerOrderDto): String? {
        val charged = order.became == Became.Charged
        if (order.became == Became.Over || (charged && toldOf == order.id)) {
            forget()
            return null
        }
        if (charged) toldOf = order.id
        return if (charged) NOT_BACK_YET else HOLD_GOING
    }

    /** Why what was started here before stands in the way of another order; null when it doesn't (any more). */
    suspend fun inTheWay(orderId: String): String? {
        val now = asItIs(orderId)
        // Nobody authorized a card for it: it is given up for the new one.
        val order = if (now?.became == Became.Open) callOff(orderId) else now
        return when (order?.became) {
            null, Became.Open -> MAYBE_PLACED.takeIf { read() != null }
            Became.In -> WENT_THROUGH.also { forget() }
            else -> whyNotAfter(order)
        }
    }

    /** An order that ended before it was sent: what is known of its card, and never more than that. */
    fun endedWords(order: BuyerOrderDto?): String =
        when (order?.paymentState) {
            "released" -> "That order ended and your card wasn't charged. Place it again."
            else -> "That order ended before it was sent. Orders, bookings & rewards says how your card stands."
        }

    /** The one thing somebody wants to know at that moment. */
    fun notCharged(words: String): String =
        if (words.contains("charged", ignoreCase = true)) words else "${words.trimEnd('.', ' ')}. You weren't charged."

    companion object {
        const val MAYBE_PLACED = "We don't know yet if your order went through. Try again: it can't be ordered twice."
        private const val WENT_THROUGH =
            "Your last order here went through: it's in Orders, bookings & rewards. What's in your bag now is another order."
        private const val HOLD_GOING = "Your last order here ended, and its card hold is still being let go. Try again in a minute."
        private const val NOT_BACK_YET =
            "Your last order here ended, and your payment isn't back yet: Orders, bookings & rewards says how it stands. " +
                "To order again all the same, tap once more."
    }
}
