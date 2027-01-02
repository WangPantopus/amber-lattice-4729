package app.pantopus.android.data.scheduling

import app.pantopus.android.data.api.models.scheduling.AskNewTimeRequest
import app.pantopus.android.data.api.models.scheduling.BookingDayResponse
import app.pantopus.android.data.api.models.scheduling.DayVisitDto
import app.pantopus.android.data.api.models.scheduling.NewTimesRequest
import app.pantopus.android.data.api.models.scheduling.NewTimesResponse
import app.pantopus.android.data.api.models.scheduling.ReviewedBooking
import app.pantopus.android.data.api.models.scheduling.ShownVisit
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BookingDayApi
import java.time.LocalDate
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/** A day of a business's visits, a new time for each, and asking their customers one by one. Days are the phone's. */
@Singleton
open class BookingDayRepository
    @Inject
    constructor(
        private val api: BookingDayApi,
    ) {
        /** Whether customers can answer about another time; null when that couldn't be read. */
        open suspend fun isOn(): Boolean? = (safeApiCall { api.flag() } as? NetworkResult.Success)?.data?.enabled

        open suspend fun day(
            businessId: String,
            day: LocalDate,
        ): NetworkResult<BookingDayResponse> = safeApiCall { api.day(BUSINESS, businessId, day.toString(), zone()) }

        open suspend fun newTimes(
            businessId: String,
            day: LocalDate,
            visits: List<DayVisitDto>,
        ): NetworkResult<NewTimesResponse> =
            safeApiCall {
                val shown = visits.map { ShownVisit(id = it.id, startAt = it.startAt, hostUserId = it.hostUserId) }
                api.newTimes(NewTimesRequest(BUSINESS, businessId, day.toString(), zone(), shown))
            }

        open suspend fun ask(
            businessId: String,
            visit: DayVisitDto,
            startAt: String,
        ): NetworkResult<Unit> =
            safeApiCall {
                val body = AskNewTimeRequest(startAt, ReviewedBooking(startAt = visit.startAt, hostUserId = visit.hostUserId))
                api.ask(visit.id, BUSINESS, businessId, body).close()
            }

        private fun zone(): String = ZoneId.systemDefault().id

        private companion object {
            const val BUSINESS = SchedulingOwner.OWNER_TYPE_BUSINESS
        }
    }
