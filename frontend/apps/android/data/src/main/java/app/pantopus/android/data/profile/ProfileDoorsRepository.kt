package app.pantopus.android.data.profile

import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ProfilePageApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import app.pantopus.android.ui.screens.profile.sources.ProfileCard
import app.pantopus.android.ui.screens.profile.sources.mapCards
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** One of the person's own doors as their editor reads and saves it: `hire`, `ask`, `borrow`, `invite`, `send_card`. */
data class DoorSetting(
    val key: String,
    /** The end of the sentence in the person's words ("carpentry and repairs"); none for Send a card. */
    val end: String,
    /** anyone | connections */
    val openTo: String,
)

/** The "Leave your card" sheet (`GET …/:username/card`): the visitor as the person will see them. */
data class CardSheet(
    val name: String?,
    val portraitUrl: String?,
    val seenAs: String?,
    /** The day a card was left this month (`YYYY-MM-DD`), when there is one. */
    val leftAt: String?,
    val maxChars: Int,
)

/**
 * Doors and cards (CONTRACT P3.3, `backend/services/profilePage/doors.js`): the person's own doors, "Leave your card"
 * on someone's page, and the person's "Cards left for you" with write back and remove.
 */
@Singleton
class ProfileDoorsRepository
    @Inject
    constructor(
        private val api: ProfilePageApi,
        private val store: ScreenStore,
    ) {
        /** `GET /me/doors`: the person's doors in their order. */
        suspend fun mine(): NetworkResult<List<DoorSetting>> =
            when (val result = safeApiCall { api.myDoors() }) {
                is NetworkResult.Success -> NetworkResult.Success(doorsOf(result.data))
                is NetworkResult.Failure -> result
            }

        /** `PUT /me/doors`: the whole list, in order. */
        suspend fun save(doors: List<DoorSetting>): NetworkResult<Unit> {
            val list =
                JSONArray(
                    doors.map { d ->
                        JSONObject()
                            .put("key", d.key)
                            .put("end", if (d.key == SEND_CARD) JSONObject.NULL else d.end)
                            .put("open_to", d.openTo)
                    },
                )
            return done { api.saveDoors(JSONObject().put("doors", list).toString().toRequestBody(JSON)) }
        }

        /** The Leave your card sheet; a [app.pantopus.android.data.api.net.NetworkError.NotFound] is "You can't leave a card here." */
        suspend fun cardSheet(username: String): NetworkResult<CardSheet> =
            when (val result = safeApiCall { api.cardSheet(username) }) {
                is NetworkResult.Success -> {
                    val map = result.data

                    @Suppress("UNCHECKED_CAST")
                    val you = map["you"] as? Map<String, Any?>
                    NetworkResult.Success(
                        CardSheet(
                            name = (you?.get("name") as? String)?.trim()?.takeIf { it.isNotEmpty() },
                            portraitUrl = (you?.get("portrait_url") as? String)?.takeIf { it.isNotBlank() },
                            seenAs = (you?.get("seen_as") as? String)?.takeIf { it.isNotBlank() },
                            leftAt = (map["left_at"] as? String)?.takeIf { it.isNotBlank() },
                            maxChars = (map["max_chars"] as? Number)?.toInt() ?: NOTE_MOST,
                        ),
                    )
                }
                is NetworkResult.Failure -> result
            }

        /** `POST …/:username/card { text }`: a plain hello, with a few words if the visitor likes. */
        suspend fun leaveCard(
            username: String,
            text: String?,
        ): NetworkResult<Unit> {
            val body = JSONObject().put("text", text ?: JSONObject.NULL).toString().toRequestBody(JSON)
            return done { api.leaveCard(username, body) }
        }

        /** `GET /me/cards`: the person's cards, each with the visitor's line as their page shows them to the person. */
        suspend fun cards(): NetworkResult<List<ProfileCard>> =
            when (val result = safeApiCall { api.myCards() }) {
                is NetworkResult.Success -> NetworkResult.Success(mapCards(result.data))
                is NetworkResult.Failure -> result
            }

        /** `POST /me/cards/:id/write-back`: the person's one reply; the answer names who to message. */
        suspend fun writeBack(id: String): NetworkResult<String?> =
            when (val result = safeApiCall { api.writeBack(id) }) {
                is NetworkResult.Success -> {
                    store.markEdited(StoreTopics.PROFILE_ME)
                    @Suppress("UNCHECKED_CAST")
                    val link = result.data["link"] as? Map<String, Any?>
                    NetworkResult.Success((link?.get("user_id") as? String)?.takeIf { it.isNotBlank() })
                }
                is NetworkResult.Failure -> result
            }

        suspend fun removeCard(id: String): NetworkResult<Unit> = done { api.removeCard(id) }

        private suspend fun done(call: suspend () -> Map<String, Any?>): NetworkResult<Unit> =
            when (val result = safeApiCall { call() }) {
                is NetworkResult.Success -> {
                    store.markEdited(StoreTopics.PROFILE_ME)
                    NetworkResult.Success(Unit)
                }
                is NetworkResult.Failure -> result
            }

        @Suppress("UNCHECKED_CAST")
        private fun doorsOf(map: Map<String, Any?>): List<DoorSetting> =
            (map["doors"] as? List<*>).orEmpty().mapNotNull { it as? Map<String, Any?> }.mapNotNull { d ->
                val key = (d["key"] as? String)?.takeIf { it in KEYS } ?: return@mapNotNull null
                DoorSetting(key, (d["end"] as? String).orEmpty(), if (d["open_to"] == "connections") "connections" else "anyone")
            }

        companion object {
            const val SEND_CARD = "send_card"
            val KEYS = listOf("hire", "ask", "borrow", "invite", SEND_CARD)
            const val MOST = 5
            const val END_MOST = 60
            const val NOTE_MOST = 120
            private val JSON = "application/json; charset=utf-8".toMediaType()
        }
    }
