package app.pantopus.android.data.upload

import app.pantopus.android.data.api.models.ai.AIPostSuggestionResponse
import app.pantopus.android.data.api.models.ai.AIRadonReportResponse
import app.pantopus.android.data.api.models.audience.PersonaMediaUploadResponse
import app.pantopus.android.data.api.models.businesses.BusinessMediaUploadResponse
import app.pantopus.android.data.api.models.chats.AIMediaUploadResponse
import app.pantopus.android.data.api.models.chats.ChatMediaUploadResponse
import app.pantopus.android.data.api.models.listings.ListingMediaUploadResponse
import app.pantopus.android.data.api.models.posts.PostMediaUploadResponse
import app.pantopus.android.data.api.models.users.ProfilePictureUploadResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.UploadApi
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import javax.inject.Inject
import javax.inject.Singleton

/** Wraps post-media multipart uploads in the [NetworkResult] taxonomy. */
@Singleton
class UploadRepository
    @Inject
    constructor(
        private val uploadApi: UploadApi,
    ) {
        suspend fun uploadPostMedia(
            postId: String,
            photoBytes: List<ByteArray>,
        ): NetworkResult<PostMediaUploadResponse> =
            safeApiCall {
                val parts =
                    photoBytes.mapIndexed { index, bytes ->
                        val (filename, mimeType) = photoMimeInfo(bytes, index)
                        MultipartBody.Part.createFormData(
                            name = "files",
                            filename = filename,
                            body = bytes.toRequestBody(mimeType.toMediaTypeOrNull()),
                        )
                    }
                uploadApi.uploadPostMedia(postId, parts)
            }

        suspend fun uploadChatMedia(
            roomId: String,
            files: List<UploadFile>,
            clientRequestId: String? = null,
            onProgress: ((Float) -> Unit)? = null,
        ): NetworkResult<ChatMediaUploadResponse> =
            safeApiCall {
                val meter = onProgress?.let { UploadMeter(files.sumOf { file -> file.contentLength() }, it) }
                val parts =
                    files.map { file ->
                        val body = file.streamingBody ?: file.bytes.toRequestBody(file.mimeType.toMediaTypeOrNull())
                        MultipartBody.Part.createFormData(name = "files", filename = file.filename, body = meter?.counting(body) ?: body)
                    }
                // A video's still follows the files, named by its place: the server keeps it with the video.
                val posters = files.mapIndexedNotNull { index, file -> file.poster?.let { index to it } }
                val stills =
                    posters.map { (index, bytes) ->
                        val still = bytes.toRequestBody("image/jpeg".toMediaTypeOrNull())
                        MultipartBody.Part.createFormData("files", "poster-$index.jpg", still)
                    }
                val slots =
                    files.indices.joinToString(",", "[", "]") { index ->
                        val still = posters.indexOfFirst { it.first == index }
                        if (still < 0) "{\"fileIndex\":$index}" else "{\"fileIndex\":$index,\"posterIndex\":${files.size + still}}"
                    }
                val text = "text/plain".toMediaTypeOrNull()
                uploadApi.uploadChatMedia(
                    roomId,
                    parts + stills,
                    clientRequestId?.toRequestBody(text),
                    slots.takeIf { posters.isNotEmpty() }?.toRequestBody(text),
                )
            }

        suspend fun uploadAIMedia(files: List<UploadFile>): NetworkResult<AIMediaUploadResponse> =
            safeApiCall {
                val parts =
                    files.map { file ->
                        MultipartBody.Part.createFormData(
                            name = "files",
                            filename = file.filename,
                            body = file.bytes.toRequestBody(file.mimeType.toMediaTypeOrNull()),
                        )
                    }
                uploadApi.uploadAIMedia(parts)
            }

        /** One photo or PDF of a radon lab report, read for the Today radon sheet. Route `backend/routes/ai.js:281`. */
        suspend fun readRadonReport(file: UploadFile): NetworkResult<AIRadonReportResponse> =
            safeApiCall {
                uploadApi.readRadonReport(
                    MultipartBody.Part.createFormData(
                        name = "file",
                        filename = file.filename,
                        body = file.bytes.toRequestBody(file.mimeType.toMediaTypeOrNull()),
                    ),
                )
            }

        /**
         * The composer's AI assist: the photos (JPEGs) and the composer's fields for
         * `POST /api/ai/draft/post-suggestion`. Route `backend/routes/ai.js:333`.
         */
        suspend fun suggestPost(
            photos: List<UploadFile>,
            fields: Map<String, String>,
        ): NetworkResult<AIPostSuggestionResponse> =
            safeApiCall {
                uploadApi.suggestPost(
                    photos.map { photo ->
                        MultipartBody.Part.createFormData(
                            name = "photos",
                            filename = photo.filename,
                            body = photo.bytes.toRequestBody(photo.mimeType.toMediaTypeOrNull()),
                        )
                    },
                    fields.mapValues { (_, value) -> value.toRequestBody("text/plain; charset=utf-8".toMediaTypeOrNull()) },
                )
            }

        /**
         * T3 — replace the signed-in user's avatar via
         * `POST /api/upload/profile-picture`. Field name is `file`
         * (singular), unlike the `files` multi-part routes above.
         */
        suspend fun uploadProfilePicture(file: UploadFile): NetworkResult<ProfilePictureUploadResponse> =
            safeApiCall {
                uploadApi.uploadProfilePicture(
                    MultipartBody.Part.createFormData(
                        name = "file",
                        filename = file.filename,
                        body = file.bytes.toRequestBody(file.mimeType.toMediaTypeOrNull()),
                    ),
                )
            }

        /** Snap & Sell — attach local photos to a just-created/edited listing. */
        suspend fun uploadListingMedia(
            listingId: String,
            files: List<UploadFile>,
        ): NetworkResult<ListingMediaUploadResponse> =
            safeApiCall {
                val parts =
                    files.map { file ->
                        MultipartBody.Part.createFormData(
                            name = "files",
                            filename = file.filename,
                            body = file.bytes.toRequestBody(file.mimeType.toMediaTypeOrNull()),
                        )
                    }
                uploadApi.uploadListingMedia(listingId, parts)
            }

        /**
         * Beacon avatar / banner. Single part named `file` (singular) and a
         * `type` query param — `avatar` or `banner`. The server writes the URL
         * onto the persona row itself, so no follow-up PATCH is needed.
         * Route `backend/routes/upload.js:312`.
         */
        suspend fun uploadPersonaMedia(
            personaId: String,
            type: String,
            file: UploadFile,
        ): NetworkResult<PersonaMediaUploadResponse> =
            safeApiCall {
                uploadApi.uploadPersonaMedia(
                    personaId = personaId,
                    type = type,
                    file =
                        MultipartBody.Part.createFormData(
                            name = "file",
                            filename = file.filename,
                            body = file.bytes.toRequestBody(file.mimeType.toMediaTypeOrNull()),
                        ),
                )
            }

        /**
         * Business logo / banner. Single part named `file` (singular) and a
         * `type` query param — `logo` or `banner`. The server writes the URL
         * onto the business profile itself, so no follow-up PATCH is needed.
         * Route `backend/routes/upload.js:1679`.
         */
        suspend fun uploadBusinessMedia(
            businessId: String,
            type: String,
            file: UploadFile,
        ): NetworkResult<BusinessMediaUploadResponse> =
            safeApiCall {
                uploadApi.uploadBusinessMedia(
                    businessId = businessId,
                    type = type,
                    file =
                        MultipartBody.Part.createFormData(
                            name = "file",
                            filename = file.filename,
                            body = file.bytes.toRequestBody(file.mimeType.toMediaTypeOrNull()),
                        ),
                )
            }

        /** Attach broadcast/post media given raw [UploadFile]s (image or video). */
        suspend fun uploadPostMediaFiles(
            postId: String,
            files: List<UploadFile>,
        ): NetworkResult<PostMediaUploadResponse> =
            safeApiCall {
                val parts =
                    files.map { file ->
                        MultipartBody.Part.createFormData(
                            name = "files",
                            filename = file.filename,
                            body = file.bytes.toRequestBody(file.mimeType.toMediaTypeOrNull()),
                        )
                    }
                uploadApi.uploadPostMedia(postId, parts)
            }
    }

data class UploadFile(
    val filename: String,
    val mimeType: String,
    val bytes: ByteArray = byteArrayOf(),
    /** The durable chat queue decrypts a bounded chunk directly to the network, without a full plaintext buffer. */
    val streamingBody: RequestBody? = null,
    /** A video's still (a JPEG), for the others in the chat to see before it plays. */
    val poster: ByteArray? = null,
) {
    internal fun contentLength(): Long = streamingBody?.contentLength() ?: bytes.size.toLong()

    override fun equals(other: Any?): Boolean =
        this === other ||
            (
                other is UploadFile &&
                    filename == other.filename &&
                    mimeType == other.mimeType &&
                    bytes.contentEquals(other.bytes) && streamingBody === other.streamingBody
            )

    override fun hashCode(): Int {
        var result = filename.hashCode()
        result = 31 * result + mimeType.hashCode()
        result = 31 * result + bytes.contentHashCode()
        result = 31 * result + (streamingBody?.hashCode() ?: 0)
        return result
    }
}

private fun photoMimeInfo(
    bytes: ByteArray,
    index: Int,
): Pair<String, String> = photoFile(bytes, "photo-$index")

/**
 * A picked photo as the kind its first bytes say it is ([name] with that ending, and its MIME type): a screenshot is a
 * PNG, and the server refuses a file whose bytes aren't of the kind its upload names. A JPEG when they don't say.
 */
fun photoFile(
    bytes: ByteArray,
    name: String,
): Pair<String, String> {
    fun has(
        text: String,
        at: Int = 0,
    ) = bytes.size >= at + text.length && text.indices.all { bytes[at + it] == text[it].code.toByte() }
    return when {
        has("PNG", 1) -> "$name.png" to "image/png"
        has("GIF8") -> "$name.gif" to "image/gif"
        has("RIFF") && has("WEBP", 8) -> "$name.webp" to "image/webp"
        has("ftypavi", 4) -> "$name.avif" to "image/avif"
        has("ftyp", 4) -> "$name.heic" to "image/heic"
        else -> "$name.jpg" to "image/jpeg"
    }
}
