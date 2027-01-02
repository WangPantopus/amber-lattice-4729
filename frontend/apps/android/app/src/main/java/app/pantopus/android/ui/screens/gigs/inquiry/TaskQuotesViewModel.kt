@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.gigs.inquiry

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteDetailDto
import app.pantopus.android.data.api.models.businessquotes.MyBusinessQuoteDto
import app.pantopus.android.data.api.models.gigs.TaskBusinessDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.OffsetDateTime
import javax.inject.Inject

/** An open quote from a business that was asked about the task. */
@Immutable
data class TaskQuote(
    val sent: MyBusinessQuoteDto,
    val detail: BusinessQuoteDetailDto,
)

@Immutable
data class TaskQuotesUi(
    /** Null until they have been read once. */
    val quotes: List<TaskQuote>? = null,
    val failed: Boolean = false,
    val isOpen: Boolean = false,
) {
    val count: String
        get() = quotes.orEmpty().size.let { if (it == 1) "1 quote" else "$it quotes" }
}

/**
 * On a person's own task: the quotes the businesses they asked have sent. Accepting stays on the quote itself, in its
 * conversation; nobody is ranked or marked as the best.
 */
@HiltViewModel
class TaskQuotesViewModel
    @Inject
    constructor(
        private val repo: BusinessQuotesRepository,
        private val auth: AuthRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(TaskQuotesUi())
        val ui: StateFlow<TaskQuotesUi> = _ui.asStateFlow()
        private var source: TaskInquirySource? = null
        private var reading: Job? = null

        /** Another task, version or person: what was read for the one before goes. */
        fun follow(next: TaskInquirySource?) {
            if (next == source) return
            source = next
            reading?.cancel()
            _ui.value = TaskQuotesUi()
        }

        fun open(isOpen: Boolean) = _ui.update { it.copy(isOpen = isOpen) }

        /** The open quotes sent since each business was asked, oldest first. What was read before stays when this can't be. */
        fun load(asked: List<TaskBusinessDto>) {
            val about = source ?: return
            val since = asked.mapNotNull { business -> instant(business.sentAt)?.let { business.businessId to it } }.toMap()
            if (since.isEmpty()) return
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    val quotes = sentSince(since)?.let { details(it) }
                    val isSame = source == about && (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id == about.actorId
                    if (!isSame) return@launch
                    _ui.update { if (quotes == null) it.copy(failed = true) else it.copy(quotes = quotes, failed = false) }
                }
        }

        private suspend fun sentSince(since: Map<String, Instant>): List<MyBusinessQuoteDto>? {
            val found = mutableListOf<MyBusinessQuoteDto>()
            var cursor: String? = null
            repeat(PAGES) {
                val page = (repo.mineOpen(cursor) as? NetworkResult.Success)?.data ?: return null
                found +=
                    page.quotes.filter { quote ->
                        val asked = since[quote.business?.id]
                        val sent = instant(quote.createdAt)
                        asked != null && sent != null && !sent.isBefore(asked)
                    }
                cursor = page.nextCursor ?: return found.asReversed()
            }
            return found.asReversed()
        }

        private suspend fun details(sent: List<MyBusinessQuoteDto>): List<TaskQuote>? =
            sent.map { quote ->
                val detail = (repo.quote(quote.id) as? NetworkResult.Success)?.data ?: return null
                TaskQuote(quote, detail)
            }

        private fun instant(value: String?): Instant? =
            value?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

        private companion object {
            const val PAGES = 4
        }
    }
