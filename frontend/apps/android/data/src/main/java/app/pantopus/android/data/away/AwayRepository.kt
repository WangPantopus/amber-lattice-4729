package app.pantopus.android.data.away

import app.pantopus.android.data.api.models.away.AwayPageDto
import app.pantopus.android.data.api.models.away.AwayTapBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.AwayApi
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/** The page and its taps. Nothing of it is kept here or in the screens' store: it lives only as long as its page is open. */
@Singleton
class AwayRepository
    @Inject
    constructor(
        private val api: AwayApi,
    ) {
        private val zone: String get() = ZoneId.systemDefault().id

        suspend fun page(): NetworkResult<AwayPageDto> = safeApiCall { api.page(zone) }

        /** Sends the message that was on the screen, if it is still true. */
        suspend fun ask(
            id: String,
            rowId: String,
            userId: String,
        ) = tap("ask", AwayTapBody(id, rowId = rowId, userId = userId))

        /** "It can wait": the task stays as it is. */
        suspend fun hide(
            id: String,
            rowId: String,
        ) = tap("hide", AwayTapBody(id, rowId = rowId))

        suspend fun show(
            id: String,
            rowId: String,
        ) = tap("show", AwayTapBody(id, rowId = rowId))

        /** Paused until the person turns it on again; they are reminded when they are back. */
        suspend fun pause(
            id: String,
            ruleId: String,
        ) = tap("pause", AwayTapBody(id, ruleId = ruleId))

        /** "Leave them off". */
        suspend fun leaveOff(id: String) = tap("done", AwayTapBody(id))

        private suspend fun tap(
            what: String,
            body: AwayTapBody,
        ): NetworkResult<AwayPageDto> = safeApiCall { api.tap(what, zone, body) }
    }
