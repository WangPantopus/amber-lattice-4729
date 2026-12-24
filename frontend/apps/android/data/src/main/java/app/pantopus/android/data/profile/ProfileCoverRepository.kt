package app.pantopus.android.data.profile

import app.pantopus.android.data.api.models.profile.ProfileCoverAnswerDto
import app.pantopus.android.data.api.models.profile.ProfileCoverFrameDto
import app.pantopus.android.data.api.models.profile.ProfileCoverMoveBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ProfilePageApi
import app.pantopus.android.data.api.services.UploadApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import app.pantopus.android.ui.screens.profile.sources.ProfileCover
import app.pantopus.android.ui.screens.profile.sources.ProfileCoverPart
import app.pantopus.android.ui.screens.profile.sources.mapProfileCover
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The picture at the top of your own profile (`backend/services/profilePage/cover.js`): the whole picture is kept, with
 * the part of it that shows. Each call answers with what the top holds now; null is the sky.
 */
@Singleton
class ProfileCoverRepository
    @Inject
    constructor(
        private val uploads: UploadApi,
        private val api: ProfilePageApi,
        private val store: ScreenStore,
    ) {
        /** A new picture, whole, as a JPEG, and the part of it to show. */
        suspend fun save(
            jpeg: ByteArray,
            part: ProfileCoverPart,
        ): NetworkResult<ProfileCover?> {
            val file = MultipartBody.Part.createFormData("file", "cover.jpg", jpeg.toRequestBody("image/jpeg".toMediaType()))
            val frame =
                JSONObject()
                    .put("x", part.x.toDouble())
                    .put("y", part.y.toDouble())
                    .put("width", part.width.toDouble())
                    .put("height", part.height.toDouble())
            return answer { uploads.uploadProfileCover(file, frame.toString().toRequestBody("text/plain".toMediaType())) }
        }

        /** Another part of the picture that is there. */
        suspend fun move(part: ProfileCoverPart): NetworkResult<ProfileCover?> =
            answer { api.moveCover(ProfileCoverMoveBody(ProfileCoverFrameDto(part.x, part.y, part.width, part.height))) }

        suspend fun remove(): NetworkResult<ProfileCover?> = answer { api.removeCover() }

        private suspend fun answer(call: suspend () -> ProfileCoverAnswerDto): NetworkResult<ProfileCover?> =
            when (val result = safeApiCall { call() }) {
                is NetworkResult.Success -> {
                    store.markEdited(StoreTopics.PROFILE_ME)
                    NetworkResult.Success(mapProfileCover(result.data.cover))
                }
                is NetworkResult.Failure -> result
            }
    }
