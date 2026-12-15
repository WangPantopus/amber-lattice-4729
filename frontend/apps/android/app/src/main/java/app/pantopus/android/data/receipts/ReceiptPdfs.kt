package app.pantopus.android.data.receipts

import android.content.Context
import android.net.Uri
import androidx.core.content.FileProvider
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ReceiptsApi
import app.pantopus.android.data.moments.serverCode
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

/** A receipt, invoice or quote as a PDF, put where the share sheet can hand it to another app (`cache/share`). */
@Singleton
class ReceiptPdfs
    @Inject
    constructor(
        private val api: ReceiptsApi,
        @ApplicationContext private val context: Context,
    ) {
        /** Gets the PDF at [path] (`/api/…`, as the server named it); [name] is what its file is called ("receipt-1A2B3C4D"). */
        suspend fun fetch(
            path: String,
            name: String,
        ): NetworkResult<Uri> {
            // Only the API's own papers: the session goes along with the request.
            if (!path.startsWith("/api/") || ".." in path) return NetworkResult.Failure(NetworkError.NotFound)
            return safeApiCall {
                val body = api.pdf(path.removePrefix("/"))
                withContext(Dispatchers.IO) {
                    val folder = File(context.cacheDir, "share").apply { mkdirs() }
                    // Earlier ones have been handed over: none stays on the phone for long.
                    folder.listFiles {
                            file ->
                        file.extension == "pdf" && file.lastModified() < System.currentTimeMillis() - KEPT_MS
                    }?.forEach { it.delete() }
                    val file = File(folder, name.replace(Regex("[^A-Za-z0-9-]"), "-") + ".pdf")
                    body.use { source -> file.outputStream().use { source.byteStream().copyTo(it) } }
                    if (file.length() == 0L) throw IOException("An empty receipt")
                    FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                }
            }
        }

        companion object {
            private const val KEPT_MS = 60 * 60 * 1000L

            fun invoice(invoiceId: String): String = "/api/invoices/$invoiceId/receipt.pdf"

            /** Why a paper couldn't be had, in words for a person. */
            fun message(error: NetworkError): String =
                when {
                    error.serverCode == "NOT_PAID" -> "There's a receipt once it's paid."
                    error is NetworkError.NotFound || error.serverCode == "NOT_FOUND" -> "This receipt isn't available."
                    else -> "Couldn't get the PDF. Check your connection and try again."
                }
        }
    }
