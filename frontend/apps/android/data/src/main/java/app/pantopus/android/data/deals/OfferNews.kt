@file:Suppress("PackageNaming")

package app.pantopus.android.data.deals

import app.pantopus.android.data.realtime.SocketManager
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.mapNotNull
import javax.inject.Inject

/**
 * Something happened to an offer: both sides get a notice of it, and its event names the offer. A page about it that is open
 * reads itself again then (docs/product/deal-agent/20-hold-hours-contract.md, section 3), so a hold doesn't wait to be seen.
 */
class OfferNews
    @Inject
    constructor(
        private val socket: SocketManager,
    ) {
        /** The offers' ids, as the notices come. */
        val offers: Flow<String>
            get() =
                socket.eventsOf("notification:new").mapNotNull { notice ->
                    notice.optJSONObject("metadata")?.optString("offerId")?.takeIf { it.isNotBlank() }
                }
    }
