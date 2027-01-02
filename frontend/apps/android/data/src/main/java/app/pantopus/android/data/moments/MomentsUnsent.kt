package app.pantopus.android.data.moments

import android.content.Context
import android.location.Location
import app.pantopus.android.data.api.models.moments.CreateMomentBody
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.pulse.TogetherRepository
import com.squareup.moshi.Moshi
import com.squareup.moshi.Types
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/** What Post was about to send: its requests in order (a longer video has one for each part), each with its files. */
data class UnsentMoment(
    /** The Post tap's own id. */
    val id: String,
    val account: String,
    val created: Long,
    val parts: List<Part>,
    /** The Studio's recorded sound isn't kept: the card says so. */
    val losesSound: Boolean = false,
) {
    data class Part(
        /** The create request, as it goes out. */
        val body: Map<String, Any?>,
        val photo: File? = null,
        val video: PreparedVideo? = null,
    ) {
        val hasFile: Boolean get() = photo != null || video != null

        internal val files: List<File> get() = listOfNotNull(photo) + video?.let { listOf(it.video, it.poster) + it.frames }.orEmpty()
    }

    /** Its caption, or a text card's words. */
    val words: String?
        get() = listOf("caption", "text").firstNotNullOfOrNull { key -> (parts.firstOrNull()?.body?.get(key) as? String)?.ifBlank { null } }

    /** The photo, or the video's poster; null for a text card. */
    val picture: File? get() = parts.firstOrNull()?.let { it.photo ?: it.video?.poster }
}

/**
 * A Moment that never left. Post makes it on the server first; from then on its file goes up by itself, also after the
 * app was closed ([MomentsPosting]). With no connection that first step fails: the composer stays and says so, but
 * closing the app then lost the photo and its words. So what Post sends is written down before it goes, and forgotten once
 * the server has it or the person lets it go. What is left is offered again for a day, as on the website
 * (`momentOutbox.ts`), in a card over Pulse's list. It pins where it was made, never where the person is by then.
 */
@Singleton
class MomentsUnsent
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val repository: TogetherRepository,
        private val posting: MomentsPosting,
        moshi: Moshi,
    ) {
        private val requests = moshi.adapter(CreateMomentBody::class.java)
        private val json =
            moshi.adapter<Map<String, Any?>>(
                Types.newParameterizedType(Map::class.java, String::class.java, Any::class.java),
            )

        /** In a composer now: not offered over the list. */
        private val out = ConcurrentHashMap.newKeySet<String>()
        private val keptIds = ConcurrentHashMap.newKeySet<String>()
        private val sendingIds = ConcurrentHashMap.newKeySet<String>()
        private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        private val _waiting = MutableStateFlow<List<UnsentMoment>>(emptyList())

        /** The account's, from the last day, oldest first. */
        val waiting: StateFlow<List<UnsentMoment>> = _waiting.asStateFlow()

        private fun folder(): File = File(context.filesDir, FOLDER).apply { mkdirs() }

        private fun file(id: String): File = File(folder(), "$id.json")

        /** [body] as it goes out, with the keys the Studio adds; a key today's request leaves out stays out. */
        fun request(
            body: CreateMomentBody,
            extra: Map<String, Any>,
        ): Map<String, Any?> =
            (requests.toJsonValue(body) as? Map<*, *>)
                .orEmpty()
                .entries
                .filter { it.value != null }
                .associate { it.key.toString() to it.value } + extra

        /** Written down before its first request goes. The same Post again replaces it. */
        suspend fun keep(moment: UnsentMoment) =
            withContext(Dispatchers.IO) {
                out += moment.id
                keptIds += moment.id
                runCatching { file(moment.id).writeText(write(moment)) }
                    .onFailure {
                        keptIds -= moment.id
                        timber.log.Timber.tag("Moments").w(it, "couldn't keep the Moment")
                    }
                Unit
            }

        fun holds(id: String): Boolean = id in keptIds

        /** The server has it, or the person let it go. Its files are not this list's to remove. */
        fun forget(id: String) {
            out -= id
            keptIds -= id
            _waiting.value = _waiting.value.filterNot { it.id == id }
            ioScope.launch { runCatching { file(id).delete() } }
        }

        /** The composer that held it is gone without an answer to "Discard this Moment?": it is offered over the list. */
        fun release(id: String) {
            out -= id
        }

        /** Reads what [account] has waiting; what is older than a day goes, with its files. */
        suspend fun load(account: String) =
            withContext(Dispatchers.IO) {
                val kept =
                    folder().listFiles().orEmpty().mapNotNull { candidate ->
                        runCatching { read(candidate.readText()) }.getOrNull() ?: run {
                            runCatching { candidate.delete() }
                            null
                        }
                    }
                val now = System.currentTimeMillis()
                val (fresh, old) = kept.partition { now - it.created <= MomentMedia.LIBRARY_WINDOW_MS }
                old.forEach(::discard)
                fresh.forEach { keptIds += it.id }
                _waiting.value =
                    fresh
                        .filter { it.account == account && it.id !in out && it.parts.all { part -> part.files.all(File::exists) } }
                        .sortedBy { it.created }
            }

        fun discard(moment: UnsentMoment) {
            forget(moment.id)
            val files = moment.parts.flatMap { it.files }
            ioScope.launch { files.forEach { runCatching { it.delete() } } }
        }

        /**
         * "Continue sharing": the Moment is made now, and its file goes up as any other's. Null when it is on its way, else
         * what to tell the person. [here] is asked only for words, which pin where the person is.
         */
        suspend fun send(
            moment: UnsentMoment,
            here: suspend () -> Triple<Double, Double, Instant>?,
        ): String? {
            if (!sendingIds.add(moment.id)) return null
            try {
                val made = mutableListOf<MomentDto>()
                for (part in moment.parts) {
                    when (val answer = make(part, here)) {
                        is Made.Yes -> made += answer.moment
                        is Made.No -> return answer.why
                    }
                }
                forget(moment.id)
                made.zip(moment.parts).forEach { (dto, part) ->
                    posting.madeFromPulse(dto.id)
                    val video = part.video
                    val photo = part.photo
                    when {
                        video != null -> {
                            val file = MomentMediaFile.Video(video.video, video.durationMs, recordedHere = true)
                            posting.start(dto, file, dto.latitude, dto.longitude, video, account = moment.account)
                        }
                        photo != null -> {
                            val file = MomentMediaFile.Photo(photo)
                            posting.start(dto, file, dto.latitude, dto.longitude, account = moment.account)
                        }
                        else -> posting.posted(dto)
                    }
                }
                return null
            } finally {
                sendingIds.remove(moment.id)
            }
        }

        private sealed interface Made {
            data class Yes(
                val moment: MomentDto,
            ) : Made

            data class No(
                val why: String,
            ) : Made
        }

        /**
         * Its own request first: one whose answer was lost comes back as the Moment it made. A fix that is out of date by now,
         * or a time to share that has passed, is put right once.
         */
        private suspend fun make(
            part: UnsentMoment.Part,
            here: suspend () -> Triple<Double, Double, Instant>?,
        ): Made {
            var body = part.body
            repeat(TRIES) {
                when (val result = repository.createMoment(body)) {
                    is NetworkResult.Success -> return Made.Yes(result.data)
                    is NetworkResult.Failure ->
                        when (result.error.serverCode) {
                            "LOCATION_TOO_OLD" ->
                                when (val placed = placed(body, part.hasFile, here)) {
                                    is Placed.At -> body = placed.body
                                    is Placed.No -> return Made.No(placed.why)
                                }
                            "SHARE_TIME_PASSED" -> body = body + ("share_later" to "1h")
                            else -> return Made.No(result.error.words())
                        }
                }
            }
            return Made.No(FAILED)
        }

        private sealed interface Placed {
            data class At(
                val body: Map<String, Any?>,
            ) : Placed

            data class No(
                val why: String,
            ) : Placed
        }

        /**
         * The request with a place the server takes today. A photo or video pins where it was made, as one from the album
         * does; what only a shot sent at once can say (the Live mark, the weather, where the camera pointed) goes. Words pin
         * where the person is, so they go again only from the same spot.
         */
        private suspend fun placed(
            old: Map<String, Any?>,
            hasFile: Boolean,
            here: suspend () -> Triple<Double, Double, Instant>?,
        ): Placed {
            val place = old["location"] as? Map<*, *>
            val latitude = (place?.get("latitude") as? Number)?.toDouble()
            val longitude = (place?.get("longitude") as? Number)?.toDouble()
            if (place == null || latitude == null || longitude == null) return Placed.No(FAILED)
            val body = old - listOf("taken_here", "show_weather", "heading")
            if (!hasFile) return placedWords(body, latitude, longitude, here())
            val at = old["taken_at"] ?: place["fix_at"] ?: Instant.now().toString()
            val pin = mapOf("source" to "capture", "latitude" to latitude, "longitude" to longitude, "taken_at" to at)
            return Placed.At(body - "taken_at" + ("location" to pin))
        }

        private fun placedWords(
            body: Map<String, Any?>,
            latitude: Double,
            longitude: Double,
            now: Triple<Double, Double, Instant>?,
        ): Placed {
            if (now == null) return Placed.No(NEEDS_LOCATION)
            val away = FloatArray(1)
            Location.distanceBetween(now.first, now.second, latitude, longitude, away)
            if (away[0] > SAME_SPOT_METERS) return Placed.No(ELSEWHERE)
            val pin = mapOf("source" to "gps", "latitude" to now.first, "longitude" to now.second, "fix_at" to now.third.toString())
            return Placed.At(body + ("location" to pin))
        }

        private fun write(moment: UnsentMoment): String =
            JSONObject()
                .put("id", moment.id)
                .put("account", moment.account)
                .put("created", moment.created)
                .put("losesSound", moment.losesSound)
                .put(
                    "parts",
                    JSONArray(
                        moment.parts.map { part ->
                            JSONObject()
                                .put("body", json.toJson(part.body))
                                .put("photo", part.photo?.path)
                                .put("video", part.video?.video?.path)
                                .put("poster", part.video?.poster?.path)
                                .put("frames", JSONArray(part.video?.frames.orEmpty().map { it.path }))
                                .put("durationMs", part.video?.durationMs ?: 0L)
                        },
                    ),
                ).toString()

        private fun read(text: String): UnsentMoment {
            val saved = JSONObject(text)
            val parts = saved.getJSONArray("parts")
            return UnsentMoment(
                id = saved.getString("id"),
                account = saved.getString("account"),
                created = saved.getLong("created"),
                losesSound = saved.optBoolean("losesSound"),
                parts =
                    (0 until parts.length()).map { at ->
                        val part = parts.getJSONObject(at)
                        val frames = part.getJSONArray("frames")
                        UnsentMoment.Part(
                            body = json.fromJson(part.getString("body")).orEmpty(),
                            photo = part.path("photo"),
                            video =
                                part.path("video")?.let { video ->
                                    PreparedVideo(
                                        video = video,
                                        poster = File(part.getString("poster")),
                                        frames = (0 until frames.length()).map { File(frames.getString(it)) },
                                        durationMs = part.getLong("durationMs"),
                                    )
                                },
                        )
                    },
            )
        }

        private fun JSONObject.path(key: String): File? = if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }?.let(::File)

        internal companion object {
            /** Under the app's own files; sign-out empties it ([MomentMedia.clear]). */
            const val FOLDER = "moments-unsent"
            private const val TRIES = 3

            /** Words go again only from about the same spot (as on the website). */
            private const val SAME_SPOT_METERS = 50f
            private const val FAILED = "Couldn't share your Moment. Try again in a moment."
            private const val NEEDS_LOCATION = "Turn on location to share this Moment."
            private const val ELSEWHERE = "This Moment belongs to the place you wrote it. Go back there to share it, or discard it."
        }
    }

/** What the card says when the server or the connection said no. */
private fun NetworkError.words(): String =
    when (this) {
        is NetworkError.Transport, NetworkError.RetriesExhausted -> "Can't reach Pantopus. Check your connection."
        else -> message.ifBlank { "Couldn't share your Moment. Try again in a moment." }
    }
