package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.businesses.BusinessCrewDayRequestsDto
import app.pantopus.android.data.api.models.businesses.BusinessPickupWaitingDto
import app.pantopus.android.data.api.models.businesses.BusinessRefundAsksDto
import app.pantopus.android.data.api.models.businesses.BusinessTableRequestsDto
import app.pantopus.android.data.api.models.dispatch.DispatchInviteCardDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.guidance.GuidanceRepository
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/** What waits for a business's answer besides its new orders: booking requests, and quotes people asked it for. */
data class BusinessWaiting(
    val bookings: Int = 0,
    val quotes: Int = 0,
    /** Money asked back, in the server's words; null while nobody waits. */
    val refunds: BusinessRefundAsksDto? = null,
    /** Things people want to send back, in the server's words; null while nobody waits. */
    val returns: BusinessRefundAsksDto? = null,
    /** Tables asked for, in the server's words; null while nobody waits. */
    val tables: BusinessTableRequestsDto? = null,
    /** Streets that want a Crew Day, in the server's words; null while none waits. */
    val crewDays: BusinessCrewDayRequestsDto? = null,
    val pickupLine: String? = null,
)

/**
 * What waits in each business (nav simplification, December 21): the lines on Business Mode's Home and the numbers on the
 * Orders tab's sub-tabs. The lists that show the requests keep the number too, so answering one there changes it
 * everywhere. A read that fails shows nothing.
 */
@Singleton
open class BusinessWaitingRepository
    @Inject
    constructor(
        private val scheduling: SchedulingRepository,
        private val dispatch: DispatchRepository,
        private val guidance: GuidanceRepository,
    ) {
        private val _waiting = MutableStateFlow<Map<String, BusinessWaiting>>(emptyMap())

        /** By business id. */
        open val waiting: StateFlow<Map<String, BusinessWaiting>> = _waiting.asStateFlow()

        /** Reads both, side by side; [bookings] and [quotes] only for someone who may open that list. */
        open suspend fun read(
            businessId: String,
            bookings: Boolean,
            quotes: Boolean,
        ) = coroutineScope {
            launch { noteBookings(businessId, if (bookings) bookingRequests(businessId) else 0) }
            launch { noteQuotes(businessId, if (quotes) quotesAsked(businessId) else 0) }
            Unit
        }

        open fun noteBookings(
            businessId: String,
            count: Int,
        ) = note(businessId) { it.copy(bookings = count.coerceAtLeast(0)) }

        open fun noteQuotes(
            businessId: String,
            count: Int,
        ) = note(businessId) { it.copy(quotes = count.coerceAtLeast(0)) }

        /** As the business's dashboard says it. */
        open fun noteRefunds(
            businessId: String,
            asks: BusinessRefundAsksDto?,
        ) = note(businessId) { it.copy(refunds = asks?.takeIf { one -> one.count > 0 }) }

        /** As the business's dashboard says it. */
        open fun noteReturns(
            businessId: String,
            asks: BusinessRefundAsksDto?,
        ) = note(businessId) { it.copy(returns = asks?.takeIf { one -> one.count > 0 }) }

        /** As the business's dashboard says it. */
        open fun noteTables(
            businessId: String,
            requests: BusinessTableRequestsDto?,
        ) = note(businessId) { it.copy(tables = requests?.takeIf { one -> one.count > 0 }) }

        /** As the business's dashboard says it. */
        open fun noteCrewDays(
            businessId: String,
            requests: BusinessCrewDayRequestsDto?,
        ) = note(businessId) { it.copy(crewDays = requests?.takeIf { one -> one.count > 0 }) }

        open fun notePickups(
            businessId: String,
            pickups: BusinessPickupWaitingDto?,
        ) = note(businessId) { it.copy(pickupLine = pickups?.takeIf { one -> one.count > 0 && one.line.isNotBlank() }?.line) }

        /** Signing out: the next person starts from nothing. */
        open fun clear() {
            _waiting.value = emptyMap()
        }

        private fun note(
            businessId: String,
            change: (BusinessWaiting) -> BusinessWaiting,
        ) = _waiting.update { it + (businessId to change(it[businessId] ?: BusinessWaiting())) }

        private suspend fun bookingRequests(businessId: String): Int {
            val read = scheduling.getBookings(SchedulingOwner.Business(businessId), status = "pending")
            return (read as? NetworkResult.Success)?.data?.bookings?.size ?: 0
        }

        /** Only while "What do you need?" is on for the person, as the quotes list reads them. */
        private suspend fun quotesAsked(businessId: String): Int {
            if (guidance.state.value?.dispatch != true) return 0
            return (dispatch.invites(businessId) as? NetworkResult.Success)?.data?.invites.orEmpty().count { it.waitsForAQuote }
        }
    }

/** A private quote request nobody at the business has answered yet. */
val DispatchInviteCardDto.waitsForAQuote: Boolean
    get() = status == "sent" && !dispatchId.isNullOrBlank()
