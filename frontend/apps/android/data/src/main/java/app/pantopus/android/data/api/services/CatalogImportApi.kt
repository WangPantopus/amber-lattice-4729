package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.CatalogImportJobResponse
import app.pantopus.android.data.api.models.businesses.CatalogImportTemplateRequest
import app.pantopus.android.data.api.models.businesses.CatalogImportUrlRequest
import app.pantopus.android.data.api.models.businesses.CatalogPublishResultDto
import app.pantopus.android.data.api.models.businesses.CatalogTemplatesResponse
import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.POST
import retrofit2.http.Part
import retrofit2.http.Path

/** Wave D catalog importer (`backend/routes/businessCatalogImport.js`), all `catalog.edit`. */
interface CatalogImportApi {
    @POST("api/businesses/{businessId}/catalog/import/url")
    suspend fun fromUrl(
        @Path("businessId") businessId: String,
        @Body body: CatalogImportUrlRequest,
    ): CatalogImportJobResponse

    /** 1 to 6 pictures, or one PDF, each a part named `files`. */
    @Multipart
    @POST("api/businesses/{businessId}/catalog/import/photos")
    suspend fun fromPhotos(
        @Path("businessId") businessId: String,
        @Part files: List<MultipartBody.Part>,
    ): CatalogImportJobResponse

    @Multipart
    @POST("api/businesses/{businessId}/catalog/import/csv")
    suspend fun fromCsv(
        @Path("businessId") businessId: String,
        @Part file: MultipartBody.Part,
    ): CatalogImportJobResponse

    @GET("api/businesses/{businessId}/catalog/import/templates")
    suspend fun templates(
        @Path("businessId") businessId: String,
    ): CatalogTemplatesResponse

    @POST("api/businesses/{businessId}/catalog/import/template")
    suspend fun fromTemplate(
        @Path("businessId") businessId: String,
        @Body body: CatalogImportTemplateRequest,
    ): CatalogImportJobResponse

    @GET("api/businesses/{businessId}/catalog/import/jobs/{jobId}")
    suspend fun job(
        @Path("businessId") businessId: String,
        @Path("jobId") jobId: String,
    ): CatalogImportJobResponse

    @POST("api/businesses/{businessId}/catalog/import/jobs/{jobId}/publish")
    suspend fun publish(
        @Path("businessId") businessId: String,
        @Path("jobId") jobId: String,
        @Body body: RequestBody,
    ): CatalogPublishResultDto
}
