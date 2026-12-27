package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.businesses.BusinessPublicEventRequest
import app.pantopus.android.data.api.services.BusinessesApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/** Wave F §4.1 funnel events a person's tap on a business's map card or page buttons records. */
enum class BusinessBeaconEvent(val key: String) {
    MapCardOpen("map_card_open"),
    Call("cta_call"),
    Directions("cta_directions"),
    Website("cta_website"),
    Message("cta_message"),
    Quote("cta_quote"),
    Book("cta_book"),
}

/**
 * Where a person found a business (§4.1's allowlist). [key] goes to `public-events` and, for the surfaces that open a
 * business page, to the page read's `source`.
 */
enum class BusinessBeaconSource(val key: String) {
    BusinessMap("business_map"),
    BusinessPage("business_page"),
    BusinessMoment("business_moment"),
    PulseReply("pulse_reply"),
    Search("search"),
    MailCoupon("mail_coupon"),

    /** An opened Local Offer, and a customer note. For counting only: an order from either is the business's own page's. */
    MailOffer("mail_offer"),
    MailNote("mail_note"),

    /** A thing it sells, found by name in the main Search. */
    GlobalSearch("global_search"),

    /** A link an AI assistant handed over. */
    Assistant("mcp_agent"),
    ;

    companion object {
        /** The sources a business page may be opened with (a nav arg); anything else counts as a direct link. */
        fun pageSource(key: String?): BusinessBeaconSource? = entries.firstOrNull { it.key == key && it != BusinessPage }
    }
}

/**
 * Fire-and-forget `POST /api/businesses/:businessId/public-events` (§4.1): its own application-lifetime scope on the
 * IO dispatcher, so a tap that leaves the screen (Call, Directions, a chat) never waits for it and leaving doesn't
 * cancel it. A failure is dropped: a missed count is better than a held-up person. The body carries only the two
 * allowlisted enums; the server stores no viewer identity (F-INV-2) and drops taps from the business's own team.
 * A second identical tap within [DEDUPE_MS] (a double tap, a retry) isn't counted twice.
 */
@Singleton
open class BusinessBeacons
    @Inject
    constructor(
        private val api: BusinessesApi,
    ) {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val lastSent = HashMap<String, Long>()

        open fun send(
            businessId: String,
            event: BusinessBeaconEvent,
            source: BusinessBeaconSource,
            nowMillis: Long = System.currentTimeMillis(),
        ) {
            if (businessId.isBlank()) return
            val key = "$businessId|${event.key}|${source.key}"
            synchronized(lastSent) {
                val previous = lastSent[key]
                if (previous != null && nowMillis - previous < DEDUPE_MS) return
                lastSent[key] = nowMillis
                if (lastSent.size > MAX_REMEMBERED) lastSent.entries.removeAll { nowMillis - it.value >= DEDUPE_MS }
            }
            scope.launch {
                runCatching { api.publicEvent(businessId, BusinessPublicEventRequest(event = event.key, source = source.key)) }
            }
        }

        private companion object {
            const val DEDUPE_MS = 2_000L
            const val MAX_REMEMBERED = 64
        }
    }
