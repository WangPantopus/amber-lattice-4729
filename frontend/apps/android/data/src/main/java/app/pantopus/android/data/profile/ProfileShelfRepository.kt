package app.pantopus.android.data.profile

import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ProfilePageApi
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import app.pantopus.android.ui.screens.profile.sources.ShelfObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** A picture just uploaded for the shelf: its file id (a shelf object's id) and where it is served. */
data class ShelfUpload(
    val fileId: String,
    val url: String,
)

/**
 * The owner's shelf (CONTRACT P3.1, `backend/services/profilePage/shelf.js`): up to five things, each a picture and
 * a caption. Pictures go through today's `POST /api/files/upload` with `file_type=profile_shelf` (a kind the public
 * portfolio grid never lists); the whole shelf is saved at once, so a picture left out is deleted by the server.
 */
@Singleton
class ProfileShelfRepository
    @Inject
    constructor(
        private val api: ProfilePageApi,
        private val files: FilesRepository,
        private val tabs: ProfileTabsRepository,
        private val store: ScreenStore,
    ) {
        /** `GET /me/shelf`: what stands on the shelf now, in order. */
        suspend fun mine(): NetworkResult<List<ShelfObject>> =
            when (val result = safeApiCall { api.myShelf() }) {
                is NetworkResult.Success -> NetworkResult.Success(objectsOf(result.data))
                is NetworkResult.Failure -> result
            }

        /** `PUT /me/shelf`: the whole shelf as (file id, caption) pairs, in order. */
        suspend fun save(objects: List<Pair<String, String>>): NetworkResult<List<ShelfObject>> {
            val list = JSONArray(objects.map { (fileId, caption) -> JSONObject().put("file_id", fileId).put("caption", caption) })
            val body = JSONObject().put("objects", list).toString().toRequestBody(JSON)
            return when (val result = safeApiCall { api.saveShelf(body) }) {
                is NetworkResult.Success -> {
                    store.markEdited(StoreTopics.PROFILE_ME)
                    NetworkResult.Success(objectsOf(result.data))
                }
                is NetworkResult.Failure -> result
            }
        }

        /** Uploads one picture for the shelf; it stands on the shelf only once a save names it. */
        suspend fun upload(
            filename: String,
            mimeType: String,
            bytes: ByteArray,
        ): NetworkResult<ShelfUpload> =
            when (
                val result =
                    files.uploadFile(filename = filename, mimeType = mimeType, bytes = bytes, fileType = FILE_TYPE, visibility = "public")
            ) {
                is NetworkResult.Success -> NetworkResult.Success(ShelfUpload(result.data.file.id, result.data.file.url))
                is NetworkResult.Failure -> result
            }

        /** Deletes a picture uploaded here and never saved (quietly: the file is unlisted anyway). */
        suspend fun drop(fileId: String) {
            tabs.deleteFile(fileId)
        }

        @Suppress("UNCHECKED_CAST")
        private fun objectsOf(map: Map<String, Any?>): List<ShelfObject> =
            (map["objects"] as? List<*>).orEmpty().mapNotNull { it as? Map<String, Any?> }.mapNotNull { o ->
                val id = (o["id"] as? String)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                val url = (o["picture_url"] as? String)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                ShelfObject(id, url, (o["caption"] as? String).orEmpty())
            }

        companion object {
            const val FILE_TYPE = "profile_shelf"
            const val MOST = 5
            const val CAPTION_MOST = 40
            private val JSON = "application/json; charset=utf-8".toMediaType()
        }
    }
