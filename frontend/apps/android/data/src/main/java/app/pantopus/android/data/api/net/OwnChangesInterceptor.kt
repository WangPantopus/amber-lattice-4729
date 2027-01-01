package app.pantopus.android.data.api.net

import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import okhttp3.Interceptor
import okhttp3.Response
import javax.inject.Provider

/**
 * What the person has just done on this phone with an order, a booking, a bill, a letter or something Pantopus does
 * for them, told to the screens' store in one place: the server's `sync:changed` names no such topic, and those
 * screens call their routes directly. After a write the server accepted, the entries that list such things (Today's
 * Needs you) are read again when they are next on show.
 */
class OwnChangesInterceptor(
    private val origin: ApiOrigin,
    private val store: Provider<ScreenStore>,
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val response = chain.proceed(request)
        if (response.isSuccessful && request.method !in READS && origin.matches(request.url)) {
            topicOf(request.url.encodedPath)?.let { store.get().markStale(it) }
        }
        return response
    }

    companion object {
        private val READS = setOf("GET", "HEAD")

        /** Writes that only ask what something would cost, or that a reader sends while reading: nothing changed. */
        private val CHANGES_NOTHING = Regex("/(preview|quote|estimate-reach|heartbeat|start|draft|draft-from-photos|event|translate)$")
        private val MONEY = Regex("^/api/(businesses/(.+/)?(invoices|quotes|counter-pay|pay-links|payments)|money|payments|wallet)(/|$)")
        private val ORDERS = Regex("^/api/((businesses/[^/]+/)?(orders|table-requests)|scheduling|dispatch|me/transactions)(/|$)")
        private val TAKEN_CARE = Regex("^/api/ai/(rules|deals|follow-ups|memory|taken-care-of|week|away)(/|$)|^/api/chat/items/act$")

        /** A task or a bid on it: a comparison, a search and "Check your bid" follow from them. */
        private val TASKS = Regex("^/api/gigs/(?!requirements$)[^/]+(/undo|/bids(/.*)?)?$")
        private val MAIL = Regex("^/api/mailbox(/|$)")

        /** The topic a write to [path] changes, or null when no list depends on it. */
        fun topicOf(path: String): String? =
            when {
                CHANGES_NOTHING.containsMatchIn(path) -> null
                MONEY.containsMatchIn(path) -> StoreTopics.MONEY
                ORDERS.containsMatchIn(path) -> StoreTopics.ORDERS
                TAKEN_CARE.containsMatchIn(path) || (DealSwitches.isScopeOn && TASKS.containsMatchIn(path)) -> StoreTopics.TAKEN_CARE
                MAIL.containsMatchIn(path) -> StoreTopics.MAIL
                else -> null
            }
    }
}
