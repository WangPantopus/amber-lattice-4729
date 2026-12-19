@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.catalog.importer

import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.CatalogImportJobDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.CatalogImportFile
import app.pantopus.android.data.businesses.CatalogImportRepository
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.ui.screens.businesses.catalog.BUSINESS_CATALOG_BUSINESS_ID_KEY
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import javax.inject.Inject

/**
 * A catalog in a minute: reads a website, photos, a file or a trade pack, then shows everything it found on one screen to
 * keep, change or drop, and publishes it in one go. The read's id is kept, so an app that was closed meanwhile comes back
 * to its review.
 */
@HiltViewModel
class CatalogImportViewModel
    @Inject
    constructor(
        private val imports: CatalogImportRepository,
        private val saved: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = saved.get<String>(BUSINESS_CATALOG_BUSINESS_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(CatalogImportUi())
        val ui: StateFlow<CatalogImportUi> = _ui.asStateFlow()

        private var job: Job? = null

        init {
            saved.get<String>(KEY_JOB)?.let { id ->
                _ui.update { it.copy(working = true, open = true) }
                job = viewModelScope.launch { follow(id) }
            }
        }

        /** Opens the ways in, on [lane] and with a website's address when there is one to start from. */
        fun open(
            lane: ImportLane = ImportLane.Website,
            url: String? = null,
        ) {
            _ui.update { it.copy(open = true, choosing = false, lane = lane, url = url ?: it.url, problem = null) }
            if (lane == ImportLane.Files) readTemplates()
        }

        /** Opens the sheet on the list of ways in. */
        fun openChoices() = _ui.update { it.copy(open = true, choosing = true, problem = null) }

        fun close() {
            job?.cancel()
            saved.remove<String>(KEY_JOB)
            _ui.update { it.copy(open = false, working = false, progress = null, problem = null) }
        }

        fun choose(lane: ImportLane) {
            if (_ui.value.working) return
            _ui.update { it.copy(lane = lane, choosing = false, problem = null) }
            if (lane == ImportLane.Files) readTemplates()
        }

        fun setUrl(text: String) = _ui.update { it.copy(url = text, problem = null) }

        fun readWebsite() {
            val url = _ui.value.url.trim()
            if (url.isEmpty()) return
            start("Opening your website…") { imports.fromUrl(businessId, url) }
        }

        // ---- photos and files ----

        fun addPhotos(uris: List<Uri>) {
            if (uris.isEmpty()) return
            _ui.update { it.copy(addingPhotos = true, problem = null) }
            viewModelScope.launch {
                val room = CatalogImportUi.MAX_PHOTOS - _ui.value.photos.size
                val read = uris.take(room).map { imports.photo(it) }
                _ui.update {
                    it.copy(
                        photos = it.photos + read.filterNotNull(),
                        addingPhotos = false,
                        problem = if (read.any { photo -> photo == null }) problem("One of those photos couldn't be opened.") else null,
                    )
                }
            }
        }

        /** A picture just taken: read, and its file erased. */
        fun addShot(file: File) {
            _ui.update { it.copy(addingPhotos = true, problem = null) }
            viewModelScope.launch {
                val photo = imports.photo(Uri.fromFile(file))
                file.delete()
                _ui.update {
                    it.copy(
                        photos = (it.photos + listOfNotNull(photo)).take(CatalogImportUi.MAX_PHOTOS),
                        addingPhotos = false,
                        problem = if (photo == null) problem("That photo couldn't be opened. Take it again.") else null,
                    )
                }
            }
        }

        fun removePhoto(photo: CatalogImportFile) = _ui.update { it.copy(photos = it.photos - photo) }

        fun readPhotos() {
            val photos = _ui.value.photos
            if (photos.isEmpty()) return
            start(if (photos.size == 1) "Reading your photo…" else "Reading your photos…") { imports.fromPhotos(businessId, photos) }
        }

        /** A picked document: a PDF is read like photos are, anything else as a spreadsheet. */
        fun readDocument(
            uri: Uri,
            wantsPdf: Boolean,
        ) {
            start(if (wantsPdf) "Reading your PDF…" else "Reading your file…") {
                val file = imports.document(uri, if (wantsPdf) MAX_PDF else MAX_CSV)
                when {
                    file == null -> refusal(if (wantsPdf) "That PDF couldn't be opened, or is over 10 MB." else CSV_REFUSED)
                    wantsPdf && file.mimeType != "application/pdf" -> refusal("Choose a PDF file.")
                    wantsPdf -> imports.fromPhotos(businessId, listOf(file))
                    file.mimeType == "application/pdf" -> imports.fromPhotos(businessId, listOf(file))
                    else -> imports.fromCsv(businessId, file)
                }
            }
        }

        private fun refusal(words: String): NetworkResult.Failure =
            NetworkResult.Failure(NetworkError.ClientError(UNREADABLE, JSONObject().put("error", words).toString()))

        /** The catalog came up for a person who may add to it. */
        fun check() = readTemplates()

        private fun readTemplates() {
            if (_ui.value.templates != null) return
            _ui.update { it.copy(templatesFailed = false) }
            viewModelScope.launch {
                when (val result = imports.templates(businessId)) {
                    is NetworkResult.Success -> _ui.update { it.copy(templates = result.data, available = true) }
                    is NetworkResult.Failure -> _ui.update { it.copy(templatesFailed = true) }
                }
            }
        }

        fun retryTemplates() = readTemplates()

        fun useTemplate(key: String) = start("Opening your trade pack…") { imports.fromTemplate(businessId, key) }

        // ---- reading ----

        private fun start(
            words: String,
            call: suspend () -> NetworkResult<CatalogImportJobDto>,
        ) {
            if (_ui.value.working) return
            _ui.update { it.copy(working = true, progress = words, problem = null) }
            job?.cancel()
            job =
                viewModelScope.launch {
                    when (val result = call()) {
                        is NetworkResult.Failure -> failed(result.error)
                        is NetworkResult.Success -> {
                            saved[KEY_JOB] = result.data.id
                            if (!settled(result.data)) follow(result.data.id)
                        }
                    }
                }
        }

        /** Asks again until the read is done; the server finishes or fails each one within a minute. */
        private suspend fun follow(jobId: String) {
            val giveUpAt = System.currentTimeMillis() + GIVE_UP_MS
            while (true) {
                delay(POLL_MS)
                when (val result = imports.job(businessId, jobId)) {
                    is NetworkResult.Success -> if (settled(result.data)) return
                    // One lost poll isn't the end of the read.
                    is NetworkResult.Failure -> if (result.error.refuses) return failed(result.error)
                }
                if (System.currentTimeMillis() > giveUpAt) {
                    return stop(
                        "This is taking too long. Try again, or pick another way.",
                        emptyList(),
                    )
                }
            }
        }

        private val NetworkError.refuses: Boolean get() = code in REFUSALS

        /** True when the read has ended, one way or the other. */
        private fun settled(read: CatalogImportJobDto): Boolean {
            when (read.status) {
                "ready_for_review" ->
                    _ui.update {
                        it.copy(working = false, progress = null, open = false, photos = emptyList(), review = ImportReview(read))
                    }
                "failed" -> stop(read.errorMessage ?: FAILED, lanes(read.suggestedLanes))
                "published", "expired" -> {
                    saved.remove<String>(KEY_JOB)
                    _ui.update { it.copy(working = false, progress = null, open = false) }
                }
                else -> {
                    _ui.update { it.copy(progress = read.progressMessage ?: it.progress) }
                    return false
                }
            }
            return true
        }

        private fun failed(error: NetworkError) {
            val problem = error.commerceProblem(FAILED)
            val body = (error as? NetworkError.ClientError)?.body ?: (error as? NetworkError.Server)?.body
            val suggested =
                runCatching {
                    val array = JSONObject(body.orEmpty()).getJSONObject("details").getJSONArray("suggested_lanes")
                    (0 until array.length()).map { array.getString(it) }
                }.getOrNull()
            stop(problem.message, lanes(suggested))
        }

        private fun stop(
            message: String,
            suggested: List<ImportLane>,
        ) {
            saved.remove<String>(KEY_JOB)
            _ui.update { it.copy(working = false, progress = null, open = true, problem = ImportProblem(message, suggested - it.lane)) }
        }

        private fun lanes(keys: List<String>?): List<ImportLane> = keys.orEmpty().mapNotNull(ImportLane::of).distinct()

        private fun problem(message: String) = ImportProblem(message, emptyList())

        // ---- the review ----

        private fun change(edit: (ImportReview) -> ImportReview) = _ui.update { it.copy(review = it.review?.let(edit)) }

        private fun line(
            tempId: String,
            edit: (ImportLine) -> ImportLine,
        ) = change { review -> review.copy(lines = review.lines.map { if (it.tempId == tempId) edit(it) else it }, error = null) }

        fun keep(
            tempId: String,
            kept: Boolean,
        ) = line(tempId) { it.copy(kept = kept) }

        fun keepAll(kept: Boolean) = change { review -> review.copy(lines = review.lines.map { it.copy(kept = kept) }) }

        fun setName(
            tempId: String,
            name: String,
        ) = line(tempId) { it.copy(name = name.take(MAX_NAME)) }

        /** A price typed over a printed range is one price now. */
        fun setPrice(
            tempId: String,
            text: String,
        ) = line(tempId) {
            it.copy(
                priceText =
                    text.filter {
                            c ->
                        c.isDigit() || c == '.' || c == ','
                    }.take(MAX_PRICE),
                priceMaxCents = null,
            )
        }

        fun setKind(
            tempId: String,
            kind: String,
        ) = line(tempId) { it.copy(kind = kind) }

        fun setTakeOrders(on: Boolean) = change { it.copy(takeOrders = on) }

        fun setTakeBookings(on: Boolean) = change { it.copy(takeBookings = on) }

        /** Leaves the review without publishing; nothing on the page changes. */
        fun drop() {
            saved.remove<String>(KEY_JOB)
            _ui.update { it.copy(review = null) }
        }

        fun publish(onPublished: () -> Unit) {
            val review = _ui.value.review?.takeIf { it.canPublish } ?: return
            change { it.copy(publishing = true, error = null) }
            viewModelScope.launch {
                when (val result = imports.publish(businessId, review.jobId, review.request())) {
                    is NetworkResult.Success -> {
                        saved.remove<String>(KEY_JOB)
                        _ui.update { it.copy(review = null, published = result.data) }
                        onPublished()
                    }
                    is NetworkResult.Failure ->
                        change { it.copy(publishing = false, error = result.error.commerceProblem("Couldn't publish. Try again.").message) }
                }
            }
        }

        fun publishedRead() = _ui.update { it.copy(published = null) }

        private companion object {
            const val KEY_JOB = "catalogImport.job"
            const val POLL_MS = 1_500L
            const val GIVE_UP_MS = 75_000L
            const val MAX_PDF = 10 * 1024 * 1024
            const val MAX_CSV = 5 * 1024 * 1024
            const val MAX_NAME = 120
            const val MAX_PRICE = 12
            const val UNREADABLE = 422
            const val CSV_REFUSED = "That file couldn't be opened, or is over 5 MB. Choose a .csv file."
            const val FAILED = "We couldn't read that. Try again, or pick another way."
            val REFUSALS = setOf(403, 404, 422)
        }
    }
