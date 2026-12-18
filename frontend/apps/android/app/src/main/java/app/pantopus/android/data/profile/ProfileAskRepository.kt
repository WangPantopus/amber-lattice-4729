package app.pantopus.android.data.profile

import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ProfilePageApi
import app.pantopus.android.ui.screens.profile.sources.ProfileLine
import app.pantopus.android.ui.screens.profile.sources.mapLine
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** The box (board 16, `GET …/ask`): the server's intro, placeholder, suggested questions and how many are left. */
data class AskBox(
    val intro: String?,
    val placeholder: String?,
    val suggestions: List<String>,
    val leftToday: Int?,
    val of: Int?,
    val maxChars: Int,
)

/** One part of an answer: the server's sentence and the lines it used, exactly as the page shows them. */
data class AskSection(
    val text: String,
    val lines: List<ProfileLine>,
)

/** An answer (`POST …/ask`): its sections, a note (Said lines left out), the day it was answered, questions left. */
data class AskAnswer(
    val sections: List<AskSection>,
    val note: String?,
    /** `YYYY-MM-DD` */
    val answeredOn: String?,
    val leftToday: Int?,
    val of: Int?,
)

/**
 * Ask the record (CONTRACT P5.3, `backend/services/profilePage/ask.js`): Pantopus AI answers a signed-in viewer's
 * question only from the lines that viewer's page shows them, and shows every line it used. Nothing is kept here.
 */
@Singleton
class ProfileAskRepository
    @Inject
    constructor(
        private val api: ProfilePageApi,
    ) {
        /** The box for [userId]'s record; a [app.pantopus.android.data.api.net.NetworkError.NotFound] is the one refusal. */
        suspend fun box(userId: String): NetworkResult<AskBox> =
            when (val result = safeApiCall { api.askBox(userId) }) {
                is NetworkResult.Success -> {
                    val map = result.data
                    NetworkResult.Success(
                        AskBox(
                            intro = map.str("intro"),
                            placeholder = map.str("placeholder"),
                            suggestions =
                                (map["suggestions"] as? List<*>).orEmpty().mapNotNull {
                                    (it as? String)?.trim()?.takeIf(
                                        String::isNotEmpty,
                                    )
                                },
                            leftToday = (map["left_today"] as? Number)?.toInt(),
                            of = (map["of"] as? Number)?.toInt(),
                            maxChars = (map["max_chars"] as? Number)?.toInt() ?: MAX_CHARS,
                        ),
                    )
                }
                is NetworkResult.Failure -> result
            }

        /** Asks one question; [includeSaid] brings the person's own words back too, marked Said. */
        suspend fun ask(
            userId: String,
            question: String,
            includeSaid: Boolean,
        ): NetworkResult<AskAnswer> {
            val body = JSONObject().put("question", question).put("include_said", includeSaid).toString().toRequestBody(JSON)
            return when (val result = safeApiCall { api.ask(userId, body) }) {
                is NetworkResult.Success -> {
                    val map = result.data

                    @Suppress("UNCHECKED_CAST")
                    val sections =
                        (map["sections"] as? List<*>).orEmpty().mapNotNull { it as? Map<String, Any?> }.mapNotNull { s ->
                            val text = s.str("text") ?: return@mapNotNull null
                            val lines = (s["lines"] as? List<*>).orEmpty().mapNotNull { mapLine(it as? Map<String, Any?>) }
                            AskSection(text, lines)
                        }
                    NetworkResult.Success(
                        AskAnswer(
                            sections = sections,
                            note = map.str("note"),
                            answeredOn = map.str("answered_on"),
                            leftToday = (map["left_today"] as? Number)?.toInt(),
                            of = (map["of"] as? Number)?.toInt(),
                        ),
                    )
                }
                is NetworkResult.Failure -> result
            }
        }

        private fun Map<String, Any?>.str(key: String): String? = (this[key] as? String)?.trim()?.takeIf { it.isNotEmpty() }

        companion object {
            const val MAX_CHARS = 200
            private val JSON = "application/json; charset=utf-8".toMediaType()
        }
    }
