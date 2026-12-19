package app.pantopus.android.data.businesses

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.provider.OpenableColumns
import app.pantopus.android.data.api.models.businesses.CatalogImportJobDto
import app.pantopus.android.data.api.models.businesses.CatalogImportTemplateRequest
import app.pantopus.android.data.api.models.businesses.CatalogImportUrlRequest
import app.pantopus.android.data.api.models.businesses.CatalogPublishRequest
import app.pantopus.android.data.api.models.businesses.CatalogPublishResultDto
import app.pantopus.android.data.api.models.businesses.CatalogTemplatesResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.CatalogImportApi
import app.pantopus.android.data.moments.MomentMedia
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/** A file picked for an import, read once so a retry sends the same bytes. */
class CatalogImportFile(
    val bytes: ByteArray,
    val name: String,
    val mimeType: String,
)

/** Wave D: reads a catalog from a website, photos, a file or a trade pack, and publishes what the owner kept. */
@Singleton
open class CatalogImportRepository
    @Inject
    constructor(
        private val api: CatalogImportApi,
        @ApplicationContext private val context: Context,
    ) {
        open suspend fun fromUrl(
            businessId: String,
            url: String,
        ): NetworkResult<CatalogImportJobDto> = safeApiCall { api.fromUrl(businessId, CatalogImportUrlRequest(url)).job }

        /** Pictures of a menu or price list, or one PDF. The server reads them in memory and keeps none. */
        open suspend fun fromPhotos(
            businessId: String,
            files: List<CatalogImportFile>,
        ): NetworkResult<CatalogImportJobDto> =
            safeApiCall { api.fromPhotos(businessId, files.map { part("files", it) }).job }

        open suspend fun fromCsv(
            businessId: String,
            file: CatalogImportFile,
        ): NetworkResult<CatalogImportJobDto> = safeApiCall { api.fromCsv(businessId, part("file", file)).job }

        open suspend fun templates(businessId: String): NetworkResult<CatalogTemplatesResponse> =
            safeApiCall { api.templates(businessId) }

        open suspend fun fromTemplate(
            businessId: String,
            key: String,
        ): NetworkResult<CatalogImportJobDto> =
            safeApiCall { api.fromTemplate(businessId, CatalogImportTemplateRequest(key)).job }

        open suspend fun job(
            businessId: String,
            jobId: String,
        ): NetworkResult<CatalogImportJobDto> = safeApiCall { api.job(businessId, jobId).job }

        /** Sending the same publish again is safe: a published job answers with its first counts. */
        open suspend fun publish(
            businessId: String,
            jobId: String,
            request: CatalogPublishRequest,
        ): NetworkResult<CatalogPublishResultDto> =
            safeApiCall { api.publish(businessId, jobId, request.toJson().toString().toRequestBody(JSON)) }

        /** A picture upright, at most [LONG_SIDE] px and without where it was taken; null when the phone can't read it. */
        open suspend fun photo(uri: Uri): CatalogImportFile? =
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
                    CatalogImportFile(out.toByteArray(), "menu.jpg", "image/jpeg")
                } catch (_: Exception) {
                    null
                } finally {
                    picked.delete()
                }
            }

        /** A PDF or CSV as it is; null when it can't be read or is over [maxBytes]. */
        open suspend fun document(
            uri: Uri,
            maxBytes: Int,
        ): CatalogImportFile? =
            withContext(Dispatchers.IO) {
                runCatching {
                    val bytes =
                        context.contentResolver.openInputStream(uri)?.use { input ->
                            val out = ByteArrayOutputStream()
                            val buffer = ByteArray(BUFFER)
                            var read = input.read(buffer)
                            while (read >= 0 && out.size() <= maxBytes) {
                                out.write(buffer, 0, read)
                                read = input.read(buffer)
                            }
                            out.toByteArray()
                        } ?: return@runCatching null
                    if (bytes.isEmpty() || bytes.size > maxBytes) return@runCatching null
                    val name = fileName(uri) ?: "catalog"
                    val isPdf = bytes.size > PDF_MARK.length && String(bytes, 0, PDF_MARK.length, Charsets.US_ASCII) == PDF_MARK
                    CatalogImportFile(bytes, name, if (isPdf) "application/pdf" else "text/csv")
                }.getOrNull()
            }

        private fun fileName(uri: Uri): String? =
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0) else null
            }

        private fun part(
            field: String,
            file: CatalogImportFile,
        ): MultipartBody.Part = MultipartBody.Part.createFormData(field, file.name, file.bytes.toRequestBody(file.mimeType.toMediaType()))

        private companion object {
            const val FOLDER = "catalog-import"

            /** The server reads a picture at 1600 px; more only takes longer to send. */
            const val LONG_SIDE = 1600
            const val QUALITY = 88
            const val BUFFER = 64 * 1024
            const val PDF_MARK = "%PDF-"
            val JSON = "application/json; charset=utf-8".toMediaType()
        }
    }

/** The body as the server takes it; a price the owner cleared is an explicit null. */
internal fun CatalogPublishRequest.toJson(): JSONObject =
    JSONObject()
        .put(
            "categories",
            JSONArray(categories.map { JSONObject().put("temp_id", it.tempId).put("name", it.name).put("sort_order", it.sortOrder ?: 0) }),
        )
        .put(
            "items",
            JSONArray(
                items.map { item ->
                    JSONObject()
                        .put("temp_id", item.tempId)
                        .put("category_temp_id", item.categoryTempId ?: JSONObject.NULL)
                        .put("name", item.name)
                        .put("kind", item.kind)
                        .put("price_cents", item.priceCents ?: JSONObject.NULL)
                        .put("price_max_cents", item.priceMaxCents ?: JSONObject.NULL)
                        .put("price_unit", item.priceUnit ?: JSONObject.NULL)
                        .put("duration_minutes", item.durationMinutes ?: JSONObject.NULL)
                        .put("is_orderable", item.isOrderable)
                        .put("enable_booking", item.enableBooking)
                },
            ),
        )
        .put("auto_enable_booking", autoEnableBooking)
        .put("enable_ordering_now", enableOrderingNow)
        .put("replace_duplicates", replaceDuplicates)
