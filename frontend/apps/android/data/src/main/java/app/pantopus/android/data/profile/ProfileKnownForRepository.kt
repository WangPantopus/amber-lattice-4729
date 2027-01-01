package app.pantopus.android.data.profile

import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ProfilePageApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import app.pantopus.android.ui.screens.profile.sources.KnownForLine
import app.pantopus.android.ui.screens.profile.sources.mapKnownForLine
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** Why the writer may write (P3.2): "You can, because you went to Maria's plan Fix-it Saturday in September." */
data class KnownForReason(
    val kind: String,
    val id: String?,
    val text: String,
)

/** The writer's sheet (`GET …/known-for/write`). */
data class KnownForSheet(
    val reasons: List<KnownForReason>,
    val leftThisYear: Int?,
    val of: Int?,
    val maxChars: Int,
)

/** Every line about the person, for the person (`GET /me/known-for`). */
data class MyKnownFor(
    val lines: List<KnownForLine>,
    val onTop: List<String>,
)

/**
 * Known for (CONTRACT P3.2): a line about someone, written by someone who shares a record with them, shown only once
 * the person says so. Reads and writes for the writer, the person, and anyone the `known_for` part reaches.
 */
@Singleton
class ProfileKnownForRepository
    @Inject
    constructor(
        private val api: ProfilePageApi,
        private val store: ScreenStore,
    ) {
        /** Every line this viewer may read about [userId] (shown ones; the writer's own too). */
        suspend fun lines(
            userId: String,
            audience: String? = null,
        ): NetworkResult<List<KnownForLine>> =
            when (val result = safeApiCall { api.knownFor(userId, audience) }) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.lines())
                is NetworkResult.Failure -> result
            }

        /** The writer's sheet; [NetworkError.NotFound] is the one answer "You can't write a line here." */
        suspend fun sheet(username: String): NetworkResult<KnownForSheet> =
            when (val result = safeApiCall { api.knownForWrite(username) }) {
                is NetworkResult.Success -> {
                    val d = result.data
                    NetworkResult.Success(
                        KnownForSheet(
                            reasons =
                                (d["reasons"] as? List<*>).orEmpty().mapNotNull { r ->
                                    val m = r as? Map<*, *> ?: return@mapNotNull null
                                    val kind = m["kind"] as? String ?: return@mapNotNull null
                                    val text = m["text"] as? String ?: return@mapNotNull null
                                    KnownForReason(kind, m["id"] as? String, text)
                                },
                            leftThisYear = (d["left_this_year"] as? Number)?.toInt(),
                            of = (d["of"] as? Number)?.toInt(),
                            maxChars = (d["max_chars"] as? Number)?.toInt() ?: MAX_CHARS,
                        ),
                    )
                }
                is NetworkResult.Failure -> result
            }

        suspend fun write(
            username: String,
            text: String,
            reason: KnownForReason,
            showNameOnLinks: Boolean,
        ): NetworkResult<Unit> {
            val body =
                JSONObject()
                    .put("text", text)
                    .put("reason", JSONObject().put("kind", reason.kind).put("id", reason.id ?: JSONObject.NULL))
                    .put("show_name_on_links", showNameOnLinks)
            return done { api.writeKnownFor(username, body.toBody()) }
        }

        suspend fun takeBack(lineId: String): NetworkResult<Unit> = done { api.takeBackLine(lineId) }

        suspend fun mine(): NetworkResult<MyKnownFor> =
            when (val result = safeApiCall { api.myKnownFor() }) {
                is NetworkResult.Success ->
                    NetworkResult.Success(
                        MyKnownFor(result.data.lines(), (result.data["on_top"] as? List<*>).orEmpty().filterIsInstance<String>()),
                    )
                is NetworkResult.Failure -> result
            }

        suspend fun setShown(
            lineId: String,
            shown: Boolean,
        ): NetworkResult<Unit> = done { api.setKnownForShown(lineId, if (shown) "show" else "hide") }

        suspend fun setOnTop(ids: List<String>): NetworkResult<Unit> =
            done { api.setKnownForOnTop(JSONObject().put("ids", JSONArray(ids)).toBody()) }

        private suspend fun done(call: suspend () -> Map<String, Any?>): NetworkResult<Unit> =
            when (val result = safeApiCall { call() }) {
                is NetworkResult.Success -> {
                    store.markEdited(StoreTopics.PROFILE_ME)
                    NetworkResult.Success(Unit)
                }
                is NetworkResult.Failure -> result
            }

        @Suppress("UNCHECKED_CAST")
        private fun Map<String, Any?>.lines(): List<KnownForLine> =
            (this["lines"] as? List<*>).orEmpty().mapNotNull { (it as? Map<String, Any?>)?.let(::mapKnownForLine) }

        private fun JSONObject.toBody() = toString().toRequestBody("application/json".toMediaType())

        private companion object {
            const val MAX_CHARS = 120
        }
    }
