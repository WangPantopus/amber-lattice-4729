@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.catalog.importer

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.PosProviderDto
import app.pantopus.android.data.api.models.businesses.PosSettingsRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessPosRepository
import app.pantopus.android.data.businesses.PosReturn
import app.pantopus.android.data.orders.CommerceCode
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.ui.screens.businesses.catalog.BUSINESS_CATALOG_BUSINESS_ID_KEY
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Items somebody set to other places, which the shop is asked about before they move to the register's. */
data class PlaceMove(
    val provider: PosProviderDto,
    val placeId: String,
    val count: Int,
    val place: String,
    val words: String,
)

data class BusinessPosUi(
    val providers: List<PosProviderDto>? = null,
    val failed: String? = null,
    /** The provider something is being asked of. */
    val working: String? = null,
    val error: String? = null,
    /** A line about what just went well. */
    val note: String? = null,
    /** The provider's page just came back here: the panel comes up to say how it went. */
    val returned: Boolean = false,
    val placeMove: PlaceMove? = null,
) {
    val connected: List<PosProviderDto> get() = providers.orEmpty().filter { it.connected }
}

/**
 * Square, Shopify and Stripe Products for one business. Signing in happens on the provider's own page in a browser tab;
 * its page comes back to the app with a one-time ticket that only the person who began it can hand in.
 */
@HiltViewModel
class BusinessPosViewModel
    @Inject
    constructor(
        private val pos: BusinessPosRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = saved.get<String>(BUSINESS_CATALOG_BUSINESS_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(BusinessPosUi())
        val ui: StateFlow<BusinessPosUi> = _ui.asStateFlow()

        private val _pages = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** A provider's sign-in page to open in a browser tab. */
        val pages: SharedFlow<String> = _pages.asSharedFlow()

        private val _synced = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** A sync changed the catalog: its list reads again. */
        val synced: SharedFlow<Unit> = _synced.asSharedFlow()

        private var readJob: Job? = null

        init {
            viewModelScope.launch {
                pos.returns.filterNotNull().collect { if (it.businessId == businessId) cameBack(it) }
            }
        }

        fun refresh() {
            if (readJob?.isActive == true) return
            readJob = viewModelScope.launch { read() }
        }

        /** Reads the connections; while a first sync runs, again every two seconds until it has ended. */
        private suspend fun read() {
            val giveUpAt = System.currentTimeMillis() + SYNC_WATCH_MS
            var watched = false
            while (true) {
                when (val result = pos.connections(businessId)) {
                    is NetworkResult.Failure -> {
                        _ui.update {
                            it.copy(failed = if (it.providers == null) result.error.commerceProblem(READ_FAILED).message else null)
                        }
                        return
                    }
                    is NetworkResult.Success -> _ui.update { it.copy(providers = result.data, failed = null) }
                }
                val syncing = _ui.value.connected.any { it.lastSyncStatus == "syncing" }
                if (!syncing || System.currentTimeMillis() > giveUpAt) break
                watched = true
                delay(SYNC_POLL_MS)
            }
            if (watched) _synced.emit(Unit)
        }

        fun connect(
            provider: PosProviderDto,
            shopDomain: String? = null,
        ) = ask(provider.provider) {
            when (val result = pos.connect(businessId, provider.provider, shopDomain?.trim()?.ifEmpty { null })) {
                is NetworkResult.Success -> {
                    val page = result.data.authorizeUrl
                    if (page != null) {
                        _pages.emit(page)
                    } else {
                        val count = result.data.syncedItemsCount ?: 0
                        val items = if (count == 1) "1 item" else "$count items"
                        _ui.update { it.copy(note = "Brought in $items from ${provider.label}.") }
                        _synced.emit(Unit)
                        refresh()
                    }
                    null
                }
                is NetworkResult.Failure -> result.error
            }
        }

        private fun cameBack(answer: PosReturn) {
            pos.returnRead()
            _ui.update { it.copy(returned = true) }
            val ticket = answer.ticket
            if (!answer.connected || ticket == null) {
                _ui.update { it.copy(error = whyNot(answer), note = null) }
                refresh()
                return
            }
            ask(answer.provider) {
                when (val result = pos.finish(businessId, answer.provider, ticket)) {
                    is NetworkResult.Success -> {
                        put(result.data)
                        _ui.update { it.copy(note = "${result.data.label} is connected. Your items are on their way in.") }
                        refresh()
                        null
                    }
                    is NetworkResult.Failure -> result.error
                }
            }
        }

        /** The end of a sign-in that didn't connect, by its code (addendum S2). */
        private fun whyNot(answer: PosReturn): String {
            val name = if (answer.provider == "shopify") "Shopify" else "Square"
            return when (answer.code) {
                "POS_CONNECT_CANCELLED" -> "$name isn't connected. You can connect it any time."
                "POS_STATE_EXPIRED" -> "That took too long. Start connecting $name again."
                "POS_ACCOUNT_IN_USE" -> "That $name account is already connected to another business on Pantopus."
                CommerceCode.POS_NOT_CONFIGURED -> "Connecting $name isn't available yet."
                CommerceCode.POS_UNAVAILABLE -> "$name didn't answer. Try again in a few minutes."
                else -> "That didn't connect. Try again."
            }
        }

        fun sync(provider: PosProviderDto) =
            ask(provider.provider) {
                when (val result = pos.sync(businessId, provider.provider)) {
                    is NetworkResult.Success -> {
                        val changes = result.data.createdCount + result.data.updatedCount + result.data.archivedCount
                        val counted = if (changes == 1) "1 change" else "$changes changes"
                        _ui.update { it.copy(note = "Synced. $counted from ${provider.label}.") }
                        _synced.emit(Unit)
                        refresh()
                        null
                    }
                    is NetworkResult.Failure -> result.error
                }
            }

        fun change(
            provider: PosProviderDto,
            change: PosSettingsRequest,
        ) = ask(provider.provider) {
            when (val result = pos.update(businessId, provider.provider, change)) {
                is NetworkResult.Success -> {
                    put(result.data)
                    if (result.data.lastSyncStatus == "syncing") refresh()
                    null
                }
                is NetworkResult.Failure -> result.error
            }
        }

        /** Which of the shop's places the register is at. [seen]: how many items set to other places the shop said may move. */
        fun choosePlace(
            provider: PosProviderDto,
            placeId: String,
            seen: Int? = null,
        ) = ask(provider.provider) {
            _ui.update { it.copy(placeMove = null) }
            when (val result = pos.update(businessId, provider.provider, PosSettingsRequest(placeId = placeId, replacePlaces = seen))) {
                is NetworkResult.Success -> {
                    put(result.data)
                    _synced.emit(Unit)
                    null
                }
                is NetworkResult.Failure -> {
                    val problem = result.error.commerceProblem(FAILED)
                    val set = problem.placesSet?.takeIf { it.count != seen }
                    if (set == null) {
                        result.error
                    } else {
                        _ui.update { it.copy(placeMove = PlaceMove(provider, placeId, set.count, set.place, problem.message)) }
                        null
                    }
                }
            }
        }

        fun leavePlaces() = _ui.update { it.copy(placeMove = null) }

        fun disconnect(
            provider: PosProviderDto,
            keepItems: Boolean,
        ) = ask(provider.provider) {
            when (val result = pos.disconnect(businessId, provider.provider, keepItems)) {
                is NetworkResult.Success -> {
                    _ui.update { it.copy(note = "${provider.label} is disconnected.") }
                    _synced.emit(Unit)
                    refresh()
                    null
                }
                is NetworkResult.Failure -> result.error
            }
        }

        fun noteRead() = _ui.update { it.copy(note = null, error = null) }

        fun returnShown() = _ui.update { it.copy(returned = false) }

        private fun put(connection: PosProviderDto) =
            _ui.update { ui -> ui.copy(providers = ui.providers?.map { if (it.provider == connection.provider) connection else it }) }

        /** One thing at a time; [call] answers why it was refused, or null. */
        private fun ask(
            provider: String,
            call: suspend () -> NetworkError?,
        ) {
            if (_ui.value.working != null) return
            _ui.update { it.copy(working = provider, error = null, note = null) }
            viewModelScope.launch {
                val error = call()
                _ui.update { it.copy(working = null, error = error?.commerceProblem(FAILED)?.message) }
            }
        }

        private companion object {
            const val SYNC_POLL_MS = 2_000L
            const val SYNC_WATCH_MS = 60_000L
            const val READ_FAILED = "Couldn't read your connections. Check your connection and try again."
            const val FAILED = "That didn't go through. Try again."
        }
    }
