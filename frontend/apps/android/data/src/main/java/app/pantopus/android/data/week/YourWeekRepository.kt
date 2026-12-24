package app.pantopus.android.data.week

import app.pantopus.android.data.api.models.week.WeekAddBody
import app.pantopus.android.data.api.models.week.WeekAskBody
import app.pantopus.android.data.api.models.week.WeekDto
import app.pantopus.android.data.api.models.week.WeekMineBody
import app.pantopus.android.data.api.models.week.WeekNotNowBody
import app.pantopus.android.data.api.models.week.WeekUndoBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.conditionalApiCall
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.WeekApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreKeys
import app.pantopus.android.data.store.Stored
import app.pantopus.android.data.takencare.YourWeekFeature
import kotlinx.coroutines.flow.StateFlow
import java.io.IOException
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/**
 * "Your week" (`GET /api/ai/week` and its taps), kept in the screens' store, in memory only: it names other people. A tap
 * answers the whole page; a read that began before the tap can't put the older page back.
 */
@Singleton
class YourWeekRepository
    @Inject
    constructor(
        private val api: WeekApi,
        private val store: ScreenStore,
        private val feature: YourWeekFeature,
    ) {
        private val zone: String get() = ZoneId.systemDefault().id

        fun pageState(homeId: String?): StateFlow<Stored<WeekDto>> = store.state(StoreKeys.yourWeek(homeId))

        suspend fun page(
            homeId: String?,
            force: Boolean,
        ): Stored<WeekDto> =
            store.read(StoreKeys.yourWeek(homeId), force) { etag ->
                refusal()?.let { NetworkResult.Failure(it) } ?: conditionalApiCall { api.week(homeId, zone, etag) }
            }

        suspend fun add(
            homeId: String?,
            weekId: String,
            rowIds: List<String>,
        ): NetworkResult<WeekDto> = tap(homeId) { api.add(zone, WeekAddBody(weekId, rowIds)) }

        suspend fun undo(
            homeId: String?,
            weekId: String,
            addedId: String,
        ): NetworkResult<WeekDto> = tap(homeId) { api.undo(zone, WeekUndoBody(weekId, addedId)) }

        suspend fun ask(
            homeId: String?,
            weekId: String,
            questionId: String,
            userId: String,
        ): NetworkResult<WeekDto> = tap(homeId) { api.ask(zone, WeekAskBody(weekId, questionId, userId)) }

        suspend fun mine(
            homeId: String?,
            weekId: String,
            questionId: String,
        ): NetworkResult<WeekDto> = tap(homeId) { api.mine(zone, WeekMineBody(weekId, questionId)) }

        suspend fun notNow(weekId: String): NetworkResult<Unit> = safeApiCall { api.notNow(WeekNotNowBody(weekId)) }

        private suspend fun tap(
            homeId: String?,
            send: suspend () -> WeekDto,
        ): NetworkResult<WeekDto> {
            refusal()?.let { return NetworkResult.Failure(it) }
            val keep = store.writer(StoreKeys.yourWeek(homeId))
            return safeApiCall { send() }.also { if (it is NetworkResult.Success) keep(it.data) }
        }

        /** Both switches are asked first: the server's own routes know only `your_week`. */
        private suspend fun refusal(): NetworkError? =
            when (feature.mayAsk()) {
                true -> null
                false -> NetworkError.NotFound
                null -> NetworkError.Transport(IOException("The switches couldn't be read"))
            }
    }
