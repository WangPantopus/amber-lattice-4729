package app.pantopus.android.ui.screens.gigs.again

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.gigs.BookAgainPageDto
import app.pantopus.android.data.api.models.gigs.VisitAskBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.gigs.VisitRequestRepository
import app.pantopus.android.data.gigs.VisitWent
import app.pantopus.android.data.network.NetworkMonitor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDateTime
import java.util.UUID
import javax.inject.Inject

/** The form that asks a helper a person already had for one new visit. It holds what was changed until it was sent. */
data class BookAgainUi(
    val page: BookAgainPageDto? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    val gone: Boolean = false,
    val title: String = "",
    val words: String = "",
    /** By the clock where the visit is. Nobody guesses a day: it is chosen here. */
    val start: LocalDateTime? = null,
    val minutes: Int = 60,
    val note: String = "",
    val sending: Boolean = false,
    val refusal: String? = null,
    /** The request it became, or the one that waited already. */
    val openRequest: String? = null,
) {
    val name: String get() = page?.helper?.name ?: "your helper"

    val startsAt: Instant? get() = start?.atZone(visitZone(page?.timeZone))?.toInstant()

    val touched: Boolean
        get() {
            val from = page?.startFrom ?: return false
            return start != null || note.isNotEmpty() || title != from.title || words != from.description.orEmpty()
        }

    /** What is still missing, said under the button. */
    fun missing(now: Instant = Instant.now()): String? {
        val at = startsAt
        val describes = page?.startFrom?.description != null || words.isNotEmpty()
        return when {
            title.trim().length < SHORTEST_TITLE -> "Say what the work is, in 5 letters or more."
            describes && words.trim().length < SHORTEST_WORDS -> "Describe the work in a few more words."
            at == null -> "Choose a day and time."
            at <= now -> "Choose a time that is still ahead."
            else -> null
        }
    }

    private companion object {
        const val SHORTEST_TITLE = 5
        const val SHORTEST_WORDS = 10
    }
}

@HiltViewModel
class BookAgainViewModel
    @Inject
    constructor(
        private val visits: VisitRequestRepository,
        network: NetworkMonitor,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val gigId: String = checkNotNull(saved[GIG_KEY])
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(BookAgainUi())
        val ui: StateFlow<BookAgainUi> = _ui.asStateFlow()

        /** The form as it was last sent: the same one again is the same request. */
        private var sent: VisitAskBody? = null

        fun load() {
            if (_ui.value.sending) return
            _ui.update { it.copy(loading = true) }
            viewModelScope.launch {
                when (val result = visits.page(gigId)) {
                    is NetworkResult.Success -> show(result.data)
                    is NetworkResult.Failure ->
                        _ui.update {
                            val gone = result.error == NetworkError.NotFound
                            // Words that were typed stay through a failed read.
                            it.copy(loading = false, gone = gone, failed = !gone && it.page == null)
                        }
                }
            }
        }

        private fun show(page: BookAgainPageDto) {
            _ui.update {
                val first = it.page == null
                val rules = page.rules
                it.copy(
                    page = page,
                    loading = false,
                    failed = false,
                    gone = false,
                    title = if (first) page.startFrom.title else it.title,
                    words = if (first) page.startFrom.description.orEmpty() else it.words,
                    minutes =
                        if (first) {
                            (page.startFrom.minutes ?: it.minutes).coerceIn(rules.shortestMinutes, rules.longestMinutes)
                        } else {
                            it.minutes
                        },
                    // One waits already: that is the page to be on.
                    openRequest = page.requestId ?: it.openRequest,
                )
            }
        }

        fun change(edit: (BookAgainUi) -> BookAgainUi) = _ui.update { edit(it).copy(refusal = null) }

        fun send() {
            val now = _ui.value
            val at = now.startsAt
            if (now.sending || now.missing() != null || at == null) return
            _ui.update { it.copy(sending = true, refusal = null) }
            val body =
                VisitAskBody(
                    requestId = sent?.requestId.orEmpty(),
                    start = at.toString(),
                    minutes = now.minutes,
                    price = 0.0,
                    title = now.title.trim(),
                    description = now.words.trim().ifEmpty { null },
                    note = now.note.trim().ifEmpty { null },
                ).let { if (it == sent) it else it.copy(requestId = UUID.randomUUID().toString()) }
            sent = body
            viewModelScope.launch { settle(visits.ask(gigId, body)) }
        }

        private fun settle(went: VisitWent) {
            _ui.update { it.copy(sending = false) }
            when (went) {
                is VisitWent.Done -> _ui.update { it.copy(openRequest = went.request.id) }
                is VisitWent.Waiting -> _ui.update { it.copy(openRequest = went.id) }
                is VisitWent.Refused -> {
                    _ui.update { it.copy(refusal = VisitWords.refusal(went), gone = went.isGone) }
                    if (went.code == UNAVAILABLE) load()
                }
            }
        }

        companion object {
            const val GIG_KEY = "gigId"
            private const val UNAVAILABLE = "UNAVAILABLE"
        }
    }
