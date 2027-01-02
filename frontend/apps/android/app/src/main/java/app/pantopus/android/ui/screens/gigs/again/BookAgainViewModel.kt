package app.pantopus.android.ui.screens.gigs.again

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.gigs.BookAgainPageDto
import app.pantopus.android.data.api.models.gigs.VisitAskBody
import app.pantopus.android.data.api.models.gigs.VisitCardDto
import app.pantopus.android.data.api.models.gigs.VisitSumsDto
import app.pantopus.android.data.api.models.gigs.VisitTermsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.gigs.VisitRequestRepository
import app.pantopus.android.data.gigs.VisitWent
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import app.pantopus.android.ui.screens.gigs.gigInstant
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.temporal.ChronoUnit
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
    /** In dollars, as typed. Nothing is asked about it until a visit can have a price. */
    val price: String = "",
    val firstPrice: String = "",
    /** Null: their default one. */
    val cardId: String? = null,
    /** The choice of a card stands over the form. */
    val choosesCard: Boolean = false,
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
            val writes = note.isNotEmpty() || title != from.title || words != from.description.orEmpty()
            return writes || start != null || price != firstPrice
        }

    /** What a new public task doesn't take along. */
    val hasPriceOrNote: Boolean get() = note.isNotBlank() || price != firstPrice

    /** The work as it stands here, for a new public task. */
    val publicTask: PublicTaskStart
        get() {
            val from = page?.startFrom
            return PublicTaskStart(title, words, from?.category, from?.includes, minutes, PublicTaskStart.ahead(startsAt?.toString()))
        }

    val canHavePrice: Boolean get() = page?.paid?.allowed == true

    /** 0 for a free visit; null for what is no price. */
    val amount: Double? get() = if (canHavePrice) VisitMoneyWords.amount(price) else 0.0

    /** The cards that are still good, the default one first. */
    private val cards: List<VisitCardDto> get() = page?.paid?.cards.orEmpty().filter { !it.expired }

    /** What the money is held on. */
    val card: VisitCardDto? get() = if (cardId == null) cards.firstOrNull() else cards.firstOrNull { it.id == cardId }

    /** A price needs a card, and there is none that can be used: that comes before everything else. */
    val needsCard: Boolean get() = canHavePrice && cards.isEmpty()

    /** The one they had, where all of them have expired. */
    val expiredCard: VisitCardDto? get() = page?.paid?.cards?.firstOrNull()?.takeIf { needsCard }

    /** What the price comes to, once the server said it of this very price. */
    val sums: VisitSumsDto? get() = page?.sums?.takeIf { it.total == amount && it.total > 0 }

    /** The visit as it is filled in, once a day is chosen. */
    val terms: VisitTermsDto? get() = startsAt?.let { VisitTermsDto(it.toString(), minutes, amount ?: 0.0) }

    /** No day is offered that the card won't last for. */
    fun furthestDays(now: Instant = Instant.now()): Int {
        val furthest = page?.rules?.furthestDays ?: 0
        val good = gigInstant(card?.goodUntil)?.takeIf { (amount ?: 0.0) > 0 } ?: return furthest
        val zone = visitZone(page?.timeZone)
        val last = good.minus(Duration.ofMinutes(minutes.toLong())).atZone(zone).toLocalDate()
        return ChronoUnit.DAYS.between(now.atZone(zone).toLocalDate(), last).coerceIn(0, furthest.toLong()).toInt()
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
            else -> missingMoney()
        }
    }

    private fun missingMoney(): String? {
        val price = amount
        val held = card
        return when {
            price == null -> VisitMoneyWords.ENTER_PRICE
            price == 0.0 -> null
            held == null -> VisitMoneyWords.CHOOSE_CARD
            terms?.let { VisitMoneyWords.lasts(held, it) } == false -> VisitMoneyWords.ENDS_FIRST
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
        private var reading: Job? = null

        fun load() = read(afterMs = 0)

        /** [afterMs]: a moment after the last key, for the sums of another price. */
        private fun read(afterMs: Long) {
            if (_ui.value.sending) return
            reading?.cancel()
            _ui.update { it.copy(loading = true) }
            reading =
                viewModelScope.launch {
                    delay(afterMs)
                    val asked = _ui.value.let { now -> now.amount.takeIf { now.canHavePrice } }
                    when (val result = visits.page(gigId, asked)) {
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

        fun setPrice(typed: String) {
            change { it.copy(price = typed) }
            val now = _ui.value
            if ((now.amount ?: 0.0) > 0 && now.sums == null) read(afterMs = LAST_KEY_MS)
        }

        fun chooseCard(opens: Boolean) = _ui.update { it.copy(choosesCard = opens, refusal = null) }

        /** Chosen or just added: what the page knows of it is read where it doesn't know it yet. */
        fun choose(card: VisitCardDto) {
            _ui.update { it.copy(cardId = card.id, choosesCard = false, refusal = null) }
            if (_ui.value.card == null) load()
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
                    price = if (first) typedDollars(page.startFrom.price ?: 0.0) else it.price,
                    firstPrice = if (first) typedDollars(page.startFrom.price ?: 0.0) else it.firstPrice,
                    // One waits already: that is the page to be on.
                    openRequest = page.requestId ?: it.openRequest,
                )
            }
        }

        fun change(edit: (BookAgainUi) -> BookAgainUi) = _ui.update { edit(it).copy(refusal = null) }

        fun send() {
            val now = _ui.value
            val at = now.startsAt ?: return
            val price = now.amount ?: return
            if (now.sending || now.missing() != null) return
            reading?.cancel()
            _ui.update { it.copy(sending = true, loading = false, refusal = null) }
            val body =
                VisitAskBody(
                    requestId = sent?.requestId.orEmpty(),
                    start = at.toString(),
                    minutes = now.minutes,
                    price = price,
                    title = now.title.trim(),
                    description = now.words.trim().ifEmpty { null },
                    note = now.note.trim().ifEmpty { null },
                    cardId = now.card?.id.takeIf { price > 0 },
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
                    // Because of the card: another one is chosen next.
                    val wantsCard = VisitMoneyWords.isAboutCard(went.code)
                    _ui.update { it.copy(refusal = VisitWords.refusal(went), gone = went.isGone, choosesCard = wantsCard) }
                    if (wantsCard || went.code == UNAVAILABLE) load()
                }
            }
        }

        companion object {
            const val GIG_KEY = "gigId"
            private const val UNAVAILABLE = "UNAVAILABLE"
            private const val LAST_KEY_MS = 500L
        }
    }
