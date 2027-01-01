@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.listings.ShopWatchDto
import app.pantopus.android.data.api.models.listings.ShopWatchListDto
import app.pantopus.android.data.api.models.listings.StartShopWatchBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.listings.ShopWatchesRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject

/** Why a change didn't go through; [about]: the watch, or one of [ShopWatchesViewModel]'s two. */
data class ShopWatchProblem(
    val about: String,
    val text: String,
)

data class ShopWatchesState(
    val list: ShopWatchListDto? = null,
    /** They couldn't be read, which isn't the same as none. */
    val unread: Boolean = false,
    /** What is being changed; one thing at a time. */
    val busy: String? = null,
    val problem: ShopWatchProblem? = null,
)

/**
 * A person's shop watches, read and changed: for an item's sheet, for "Watch for this" and for "Your watches". The same as web's
 * `ShopWatches.tsx` and iOS's.
 */
@HiltViewModel
class ShopWatchesViewModel
    @Inject
    constructor(
        private val watches: ShopWatchesRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(ShopWatchesState())
        val state: StateFlow<ShopWatchesState> = _state.asStateFlow()

        fun read() {
            viewModelScope.launch { readNow() }
        }

        /** [onStarted] hears whether they had this watch already, so that it was changed. */
        fun start(
            body: StartShopWatchBody,
            onStarted: (updated: Boolean) -> Unit,
        ) = change(STARTING) {
            when (val answer = watches.start(body)) {
                is NetworkResult.Failure -> answer.error
                is NetworkResult.Success -> null.also { onStarted(answer.data.updated) }
            }
        }

        fun pause(
            watch: ShopWatchDto,
            paused: Boolean,
        ) = change(watch.id) { watches.pause(watch.id, paused).problem() }

        /** For 30 days from now: one that runs goes on longer, one that is over runs again. */
        fun renew(watch: ShopWatchDto) = change(watch.id) { watches.renew(watch.id, SHOP_WATCH_DAYS).problem() }

        fun stop(watch: ShopWatchDto) =
            change(watch.id) {
                watches.stop(watch.id).problem().also { restsUntil = System.nanoTime() + REST_NANOS }
            }

        fun pauseAll(paused: Boolean) = change(ALL) { watches.pauseAll(paused).problem() }

        fun forget(about: String) = _state.update { if (it.problem?.about == about) it.copy(problem = null) else it }

        /** The next watch moves up under the finger that stopped one: a second quick tap isn't meant for it. */
        private var restsUntil = Long.MIN_VALUE

        private suspend fun readNow() {
            val answer = watches.all()
            _state.update {
                when (answer) {
                    is NetworkResult.Success -> it.copy(list = answer.data, unread = false)
                    is NetworkResult.Failure -> it.copy(unread = true)
                }
            }
        }

        private fun change(
            about: String,
            ask: suspend () -> NetworkError?,
        ) {
            if (_state.value.busy != null || System.nanoTime() < restsUntil) return
            _state.update { it.copy(busy = about, problem = null) }
            viewModelScope.launch {
                val error = ask()
                // Read again also after a refusal: it may have been stopped on another phone.
                readNow()
                _state.update { it.copy(busy = null, problem = error?.let { why -> ShopWatchProblem(about, words(why)) }) }
            }
        }

        private fun words(error: NetworkError): String =
            when {
                error is NetworkError.NotFound -> "This watch isn't there any more."
                isFullOfWatches(error) -> WATCHES_FULL
                error.code == BAD_REQUEST -> error.message
                else -> "That didn't work. Try again."
            }

        companion object {
            const val STARTING = "start"
            const val ALL = "all"
            private const val BAD_REQUEST = 400
            private const val REST_NANOS = 1_000_000_000L
        }
    }

private fun NetworkResult<*>.problem(): NetworkError? = (this as? NetworkResult.Failure)?.error

internal const val SHOP_WATCH_DAYS = 30

/** At ten the server refuses another one: here it is said with the button that helps. */
internal const val WATCHES_FULL = "You're watching 10 things already. Stop one of your watches first."

internal fun isFullOfWatches(error: NetworkError): Boolean = (error as? NetworkError.ClientError)?.body?.contains("WATCH_LIMIT") == true

// ─── Words ─────────────────────────────────────────────────────────────────

private val DAY = DateTimeFormatter.ofPattern("MMM d", Locale.US)
private val TIME = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

private fun instantOf(text: String?): Instant? = text?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

private fun dayOf(at: Instant): String = DAY.format(at.atZone(ZoneId.systemDefault()))

internal val ShopWatchDto.isOver: Boolean get() = state == "told" || state == "ended"
internal val ShopWatchDto.isPaused: Boolean get() = state == "paused"
internal val ShopWatchDto.isForWords: Boolean get() = kind == "words"

/** Starting it again now would have it go on longer, by a day at least. A pickup day can't be watched longer than it lasts. */
internal fun ShopWatchDto.canGoOnLonger(now: Instant = Instant.now()): Boolean =
    when {
        pickupDay != null || isPaused -> false
        isOver -> true
        else -> instantOf(endsAt)?.isBefore(now.plus(Duration.ofDays(SHOP_WATCH_DAYS - 1L))) != false
    }

/** "Jan 28". A watch for a pickup day ends as that day does. */
private val ShopWatchDto.lastDay: String
    get() =
        pickupDay?.let { day -> runCatching { DAY.format(LocalDate.parse(day)) }.getOrNull() }
            ?: instantOf(endsAt)?.let(::dayOf).orEmpty()

internal fun ShopWatchDto.stateWords(now: Instant = Instant.now()): String =
    when (if (resting) "resting" else state) {
        "resting" ->
            "Everything is paused, so this watch rests too. Resume in Taken care of. " +
                "It ends $lastDay either way."
        "told" -> "We told you${instantOf(toldAt)?.let { " on ${dayOf(it)}" }.orEmpty()}, so this watch is over."
        "ended" -> "Ended $lastDay."
        "paused" -> "Paused. It ends $lastDay either way."
        else -> listOfNotNull("Watching until $lastDay.", alreadyWords(), checkedWords(now)).joinToString(" ")
    }

private fun ShopWatchDto.alreadyWords(): String? =
    when (wish.takeIf { soAlready }) {
        "stock" -> "It's in stock now, so we'll tell you the next time it comes back."
        "price" -> "It costs that now, so we'll tell you the next time it does."
        "pickup" -> "A time is open now, so we'll tell you the next time one opens."
        else -> null
    }

private fun ShopWatchDto.checkedWords(now: Instant): String {
    val at = instantOf(checkedAt) ?: return if (checkLate) "We haven't been able to check yet." else "Not checked yet."
    val time = TIME.format(at.atZone(ZoneId.systemDefault()))
    val isToday = at.atZone(ZoneId.systemDefault()).toLocalDate() == now.atZone(ZoneId.systemDefault()).toLocalDate()
    val said = if (isToday) time else "${dayOf(at)}, $time"
    return if (checkLate) "We couldn't check since $said, so things may have changed." else "Last checked $said."
}

/** What it is for; [named]: with the shop, which its own item's sheet says already. */
internal fun ShopWatchDto.about(named: Boolean): String {
    val wishWords = if (isForWords) "From shops or people${radiusMiles?.let { " within ${it.toInt()} mi" }.orEmpty()}" else wishText
    return listOfNotNull(optionsText, wishWords, businessName.takeIf { named }, locationName).joinToString(" · ")
}

private val PRICE = Regex("\\d{1,5}(\\.\\d{1,2})?")

/** "7", "7.5", "$7.50", and "7,50" as some keypads have it, in cents; null for what is no price. */
internal fun centsOf(typed: String): Int? {
    val bare = typed.filterNot { it.isWhitespace() || it == '$' }
    val plain = if ('.' in bare) bare.replace(",", "") else bare.replace(',', '.')
    return plain.takeIf(PRICE::matches)?.toBigDecimal()?.movePointRight(2)?.toInt()
}
