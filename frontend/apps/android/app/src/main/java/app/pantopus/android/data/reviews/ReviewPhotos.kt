package app.pantopus.android.data.reviews

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import app.pantopus.android.data.api.models.reviews.ReviewMediaResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ReviewsApi
import app.pantopus.android.data.moments.MomentMedia
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import javax.inject.Inject

/** A photo picked for a review: the bytes that are sent, kept as they are so sending again adds it once. */
class ReviewPhoto(
    val jpeg: ByteArray,
    val id: String = UUID.randomUUID().toString(),
)

/** The photos on a review of a business (Wave C): picked, made ready once, and added after the review is saved. */
open class ReviewPhotos
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val api: ReviewsApi,
    ) {
        /** The picked picture, upright and without where it was taken; null when the phone can't read it. */
        open suspend fun prepare(uri: Uri): ReviewPhoto? =
            withContext(Dispatchers.IO) {
                val folder = File(context.cacheDir, FOLDER).apply { mkdirs() }
                val picked = File(folder, "picked-${UUID.randomUUID()}")
                try {
                    context.contentResolver.openInputStream(uri)?.use { input -> FileOutputStream(picked).use { input.copyTo(it) } }
                        ?: return@withContext null
                    val bitmap = MomentMedia.decodeUpright(picked, LONG_SIDE) ?: return@withContext null
                    val out = ByteArrayOutputStream()
                    bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)
                    bitmap.recycle()
                    ReviewPhoto(out.toByteArray())
                } catch (_: Exception) {
                    null
                } finally {
                    picked.delete()
                }
            }

        open suspend fun add(
            reviewId: String,
            photos: List<ReviewPhoto>,
        ): NetworkResult<ReviewMediaResponse> =
            safeApiCall {
                val parts =
                    photos.mapIndexed { index, photo ->
                        MultipartBody.Part.createFormData("files", "photo-${index + 1}.jpg", photo.jpeg.toRequestBody(JPEG))
                    }
                api.addPhotos(reviewId, parts)
            }

        companion object {
            /** On one review, in all. */
            const val MAX = 5
            private const val FOLDER = "review-photos"
            private const val LONG_SIDE = 2048
            private const val QUALITY = 88
            private val JPEG = "image/jpeg".toMediaType()
        }
    }
