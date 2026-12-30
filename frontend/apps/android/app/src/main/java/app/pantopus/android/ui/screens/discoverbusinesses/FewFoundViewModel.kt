package app.pantopus.android.ui.screens.discoverbusinesses

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businessdiscovery.NearbyShopDto
import app.pantopus.android.data.api.models.listings.ItemSearchFiltersDto
import app.pantopus.android.data.api.models.listings.SaveItemSearchBody
import app.pantopus.android.data.api.models.listings.SavedItemSearchDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businessdiscovery.BusinessDiscoveryRepository
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.listings.ShopWatchesRepository
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.screens.business_profile.storefront.WATCHES_FULL
import app.pantopus.android.ui.screens.business_profile.storefront.isFullOfWatches
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import javax.inject.Inject
import kotlin.math.abs

/** What was looked for, and around where; no [near] is around the person's home. */
data class FewFoundAsk(val words: String, val near: ReinventedPoint?)

data class FewFoundState(
    val ask: FewFoundAsk? = null,
    val shops: List<NearbyShopDto> = emptyList(),
    val reading: Boolean = true,
    /** They couldn't be read, which isn't the same as none. */
    val unread: Boolean = false,
    /** Looked, and there is none. */
    val none: Boolean = false,
    /** The running watch for these words. */
    val watch: SavedItemSearchDto? = null,
    /** The watches were read: until then the button waits. */
    val knowsWatches: Boolean = false,
    /** They couldn't be: somebody may be watching already, so that is said, not "Watch for this". */
    val watchesUnread: Boolean = false,
    val changing: Boolean = false,
    val problem: String? = null,
) {
    /** A watch around another area looks there, not here; watching here moves it. */
    val elsewhere: Boolean
        get() {
            val here = ask?.near ?: return false
            val latitude = watch?.latitude ?: return false
            val longitude = watch.longitude ?: return false
            return abs(latitude - here.latitude) > MILE_DEGREES || abs(longitude - here.longitude) > MILE_DEGREES
        }

    val watchEnds: Instant? get() = watch?.ends()

    /** Its alerts are off: it tells nothing until it goes on. */
    val paused: Boolean get() = watch?.notify == false

    private companion object {
        const val MILE_DEGREES = 1.0 / 69
    }
}

/** A watch ends this many days after it was started, or started again. */
internal const val WATCH_DAYS = 30L
internal const val WATCH_MILES = 10.0

private fun SavedItemSearchDto.ends(): Instant? = instant(endsAt) ?: instant(createdAt)?.plus(Duration.ofDays(WATCH_DAYS))

private fun instant(text: String?): Instant? = text?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

/**
 * What follows an item search that finds little: a few shops near there that may carry the thing, and "Watch for this", a
 * private 30-day watch. The same as web's `FewFound.tsx` and iOS's.
 */
@HiltViewModel
class FewFoundViewModel
    @Inject
    constructor(
        private val businesses: BusinessDiscoveryRepository,
        private val listings: ListingsRepository,
        private val watches: ShopWatchesRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(FewFoundState())
        val state: StateFlow<FewFoundState> = _state.asStateFlow()

        private var shopsJob: Job? = null
        private var watchJob: Job? = null

        fun show(ask: FewFoundAsk) {
            if (_state.value.ask == ask) return
            _state.value = FewFoundState(ask = ask)
            readShops()
            readWatch()
        }

        fun readShops() {
            val ask = _state.value.ask ?: return
            shopsJob?.cancel()
            _state.update { it.copy(reading = true, unread = false, none = false) }
            shopsJob =
                viewModelScope.launch {
                    val answer = (businesses.shopsNear(ask.words, ask.near, WATCH_MILES) as? NetworkResult.Success)?.data
                    _state.update {
                        it.copy(
                            reading = false,
                            shops = answer?.shops.orEmpty(),
                            unread = answer == null || answer.shopsUnread == true,
                            none = answer?.shops?.isEmpty() == true,
                        )
                    }
                }
        }

        fun readWatch() {
            val ask = _state.value.ask ?: return
            watchJob?.cancel()
            _state.update { it.copy(watchesUnread = false) }
            watchJob =
                viewModelScope.launch {
                    val answer = (listings.shopWatches() as? NetworkResult.Success)?.data
                    val mine = answer?.searches?.firstOrNull { it.query.isSameAs(ask.words) && it.ends()?.isAfter(Instant.now()) == true }
                    _state.update { it.copy(watch = mine, knowsWatches = answer != null, watchesUnread = answer == null) }
                }
        }

        fun start() {
            val ask = _state.value.ask ?: return
            val body =
                SaveItemSearchBody(
                    query = ask.words,
                    filters = ItemSearchFiltersDto(shops = true),
                    latitude = ask.near?.latitude,
                    longitude = ask.near?.longitude,
                    radiusMiles = WATCH_MILES,
                    notify = true,
                )
            change("That didn't start. Try again.") {
                when (val answer = listings.saveItemSearch(body)) {
                    is NetworkResult.Failure -> answer.error
                    is NetworkResult.Success -> null.also { _state.update { it.copy(watch = answer.data.search) } }
                }
            }
        }

        fun stop() {
            val watch = _state.value.watch ?: return
            change("That didn't stop. Try again.") {
                when (val answer = listings.deleteItemSearch(watch.id)) {
                    is NetworkResult.Failure -> answer.error
                    is NetworkResult.Success -> null.also { _state.update { it.copy(watch = null) } }
                }
            }
        }

        fun goOn() {
            val watch = _state.value.watch ?: return
            change("That didn't go on. Try again.") {
                when (val answer = watches.pause(watch.id, paused = false)) {
                    is NetworkResult.Failure -> answer.error
                    is NetworkResult.Success -> null.also { _state.update { it.copy(watch = watch.copy(notify = true)) } }
                }
            }
        }

        private fun change(
            failed: String,
            ask: suspend () -> NetworkError?,
        ) {
            if (_state.value.changing) return
            _state.update { it.copy(changing = true, problem = null) }
            viewModelScope.launch {
                val error = ask()
                // At ten in this app's words, with "Your watches" under them; else the server's own, or ours.
                val problem =
                    error?.let { why ->
                        if (isFullOfWatches(why)) WATCHES_FULL else why.message.takeIf { why.code == BAD_REQUEST } ?: failed
                    }
                _state.update { it.copy(changing = false, problem = problem) }
            }
        }

        private fun String?.isSameAs(words: String): Boolean {
            fun plain(text: String) = text.trim().replace(APOSTROPHES, "'").split(Regex("\\s+")).joinToString(" ")
            return plain(orEmpty()).equals(plain(words), ignoreCase = true)
        }

        private companion object {
            const val BAD_REQUEST = 400

            /** A keyboard may type any of them; to the server too they are one (watchPlaces.js). */
            val APOSTROPHES = Regex("[’‘ʼ`´]")
        }
    }
