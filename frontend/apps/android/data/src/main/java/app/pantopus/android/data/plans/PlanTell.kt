package app.pantopus.android.data.plans

import app.pantopus.android.data.api.models.chats.SendChatMessageBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.PlansApi
import app.pantopus.android.data.chats.ChatRepository
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/*
 * Telling a plan's group (`plan_messages`; docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 4). Every
 * word is the server's; the message itself goes out as an ordinary chat message.
 */

/** `GET /api/plans/:id/tell`: it sends nothing. */
@JsonClass(generateAdapter = true)
data class PlanTellDto(
    /** They were told of this already: said first, above everything else. */
    val told: PlanTellLineDto? = null,
    /** "Tell your walking group?" */
    val title: String = "",
    /** "70% chance of rain on Saturday at 9:00 AM". */
    val line: String? = null,
    /** The message, which the host can change; empty when there is nothing to start from. */
    val text: String = "",
    @Json(name = "goes_to") val goesTo: PlanTellReachDto? = null,
    /** Friends who answered without an account. */
    @Json(name = "not_reached") val notReached: PlanTellLineDto? = null,
    @Json(name = "nothing_line") val nothingLine: String? = null,
    @Json(name = "better_time") val betterTime: PlanTellTimeDto? = null,
    val actions: List<PlanTellActionDto> = emptyList(),
) {
    /** "Send to 6 people"; none while nobody is in yet. */
    val send: PlanTellActionDto? get() = actions.firstOrNull { it.kind == "plan_tell" && it.roomId != null && it.clientMessageId != null }
    val change: PlanTellActionDto? get() = actions.firstOrNull { it.kind == "plan_change" }
}

@JsonClass(generateAdapter = true)
data class PlanTellReachDto(
    val count: Int = 0,
    /** "Goes to 6 people in the plan's chat". */
    val line: String = "",
    val names: String? = null,
)

@JsonClass(generateAdapter = true)
data class PlanTellLineDto(
    val line: String = "",
)

@JsonClass(generateAdapter = true)
data class PlanTellTimeDto(
    /** "Dry on Sunday at 9:00 AM". */
    val line: String = "",
    @Json(name = "starts_at") val startsAt: String? = null,
)

/** A button; a [kind] this build doesn't know is left out. */
@JsonClass(generateAdapter = true)
data class PlanTellActionDto(
    val kind: String = "",
    val label: String = "",
    val style: String? = null,
    @Json(name = "plan_id") val planId: String? = null,
    /** With `plan_tell`: the plan's chat, and the id that makes a second tap the same message. */
    @Json(name = "room_id") val roomId: String? = null,
    @Json(name = "client_message_id") val clientMessageId: String? = null,
    /** With `plan_change`: the time to fill in, or its list of places. */
    @Json(name = "starts_at") val startsAt: String? = null,
    val place: Boolean = false,
)

/** A message as it was sent: the same [id] again is the same message, so it can never arrive twice or as two. */
data class SentTell(
    val text: String,
    val roomId: String,
    val id: String,
)

sealed interface TellResult {
    data object Sent : TellResult

    /** The server said no, in words. */
    data class Refused(val words: String?) : TellResult

    /** It may have arrived all the same. */
    data object Unsure : TellResult
}

@Singleton
class PlanTellRepository
    @Inject
    constructor(
        private val api: PlansApi,
        private val chats: ChatRepository,
        private val store: ScreenStore,
    ) {
        /** What a closed sheet still knows, for as long as the app runs: the host's own words, and a message that may have arrived. */
        class Draft(
            val words: String?,
            val unsure: SentTell?,
        )

        private val drafts = mutableMapOf<String, Draft>()

        fun draft(name: String): Draft? = drafts[name]

        /** Signing out: nothing the last person wrote stays. */
        fun clear() = drafts.clear()

        fun keep(
            name: String,
            draft: Draft?,
        ) {
            if (draft == null || (draft.words == null && draft.unsure == null)) drafts.remove(name) else drafts[name] = draft
        }

        suspend fun read(
            planId: String,
            about: String,
            requestId: String?,
        ): NetworkResult<PlanTellDto> =
            safeApiCall(surfaceForbiddenBody = true, surfaceNotFoundBody = true) {
                api.tell(planId, about, requestId, ZoneId.systemDefault().id)
            }

        suspend fun send(message: SentTell): TellResult {
            val body = SendChatMessageBody(roomId = message.roomId, messageText = message.text, clientMessageId = message.id)
            return when (val result = chats.sendMessage(body)) {
                is NetworkResult.Success -> {
                    // Needs you and Taken care of name it: they are read again when they are next on show.
                    store.markStale(StoreTopics.TAKEN_CARE)
                    TellResult.Sent
                }
                is NetworkResult.Failure -> if (result.error.isRefusal) TellResult.Refused(result.error.message) else TellResult.Unsure
            }
        }

        private val NetworkError.isRefusal: Boolean get() = (code ?: 0) in REFUSALS && code != TIMED_OUT

        private companion object {
            val REFUSALS = 400..499
            const val TIMED_OUT = 408
        }
    }
