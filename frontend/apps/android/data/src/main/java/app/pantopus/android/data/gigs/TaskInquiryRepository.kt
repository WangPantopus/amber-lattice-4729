package app.pantopus.android.data.gigs

import app.pantopus.android.data.api.models.gigs.TaskBusinessChoicesDto
import app.pantopus.android.data.api.models.gigs.TaskInquiryMessageBody
import app.pantopus.android.data.api.models.gigs.TaskInquiryReceiptDto
import app.pantopus.android.data.api.models.gigs.TaskInquiryReplyDto
import app.pantopus.android.data.api.models.gigs.TaskInquiryRoomBody
import app.pantopus.android.data.api.models.gigs.TaskInquiryRoomDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.TaskInquiryApi
import javax.inject.Inject
import javax.inject.Singleton

/** Asking a local business about one's own open task. Nothing is kept here; an unsent question is in [TaskInquiryStore]. */
@Singleton
open class TaskInquiryRepository
    @Inject
    constructor(
        private val api: TaskInquiryApi,
    ) {
        /** A 404 keeps its body: its code can say that somebody has offered (`TASK_NOT_ASKING`). */
        open suspend fun businesses(gigId: String): NetworkResult<TaskBusinessChoicesDto> =
            safeApiCall(surfaceNotFoundBody = true) { api.businesses(gigId) }

        open suspend fun room(businessId: String): NetworkResult<TaskInquiryRoomDto> =
            safeApiCall { api.room(businessId, TaskInquiryRoomBody()) }

        open suspend fun ask(message: TaskInquiryMessageBody): NetworkResult<TaskInquiryReplyDto> = safeApiCall { api.ask(message) }

        open suspend fun receipt(message: TaskInquiryMessageBody): NetworkResult<TaskInquiryReceiptDto> {
            val about = message.quoteRequest
            return safeApiCall {
                api.receipt(message.roomId, message.clientMessageId, about.gigId, about.scopeVersion, about.businessUserId)
            }
        }
    }
