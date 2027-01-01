package app.pantopus.android.ui.screens.root

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.MyBusinessesResponse
import app.pantopus.android.data.api.models.homes.MyHomesResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.ui.components.BusinessOrdersNow
import app.pantopus.android.ui.components.NavigationDrawerAccess
import app.pantopus.android.ui.components.NavigationDrawerAccessReader
import app.pantopus.android.ui.components.NavigationDrawerContext
import app.pantopus.android.ui.components.NavigationDrawerSwitchChoice
import app.pantopus.android.ui.components.NavigationDrawerSwitchTarget
import app.pantopus.android.ui.screens.place.PlaceSwitcherRow
import app.pantopus.android.ui.screens.place.placeSwitcherRows
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What the side menu's switcher shows: the picked context, the person's Homes and Businesses. */
data class NavigationDrawerSwitcherState(
    /** The picked context; a Personal pick is drawn with the person's name by the host. */
    val context: NavigationDrawerContext = NavigationDrawerContext.Personal(name = ""),
    val homes: List<NavigationDrawerSwitchTarget> = emptyList(),
    val businesses: List<NavigationDrawerSwitchTarget> = emptyList(),
    /** Each list was read once: until then the switcher shows no "Add" row for it. */
    val homesLoaded: Boolean = false,
    val businessesLoaded: Boolean = false,
    /** No Home to open yet, but one is waiting or in review: My Homes keeps its name and opens the list that says so. */
    val homeInReview: Boolean = false,
    /** What the person may open in each Home or Business, by [accessKey]; read when the menu opens. */
    val access: Map<String, NavigationDrawerAccess> = emptyMap(),
    /** Those whose last read failed (no answer, not a refusal). */
    val accessFailed: Set<String> = emptySet(),
) {
    /** No Home and none on its way: My Homes reads "Add your home" and opens that. */
    val hasNoHome: Boolean get() = homesLoaded && homes.isEmpty() && !homeInReview

    /** What the person may open where the menu is (null until read). */
    val contextAccess: NavigationDrawerAccess? get() = context.accessKey()?.let { access[it] }

    /** The read of [contextAccess] failed and nothing is known yet: a Business Mode tab offers to try again. */
    val contextAccessFailed: Boolean get() = contextAccess == null && context.accessKey() in accessFailed
}

/** The key of a Home's or Business's access: `home:<id>`, `business:<id>`; null for Personal. */
internal fun NavigationDrawerContext.accessKey(): String? =
    when (this) {
        is NavigationDrawerContext.Personal -> null
        is NavigationDrawerContext.Home -> "home:$id"
        is NavigationDrawerContext.Business -> "business:$id"
    }

/**
 * The side menu's switcher (founder, 2026-12-03; the original design's "Switcher expanded" frame): Personal, each of
 * the person's Homes and Businesses, kept per account on the device so the menu opens on the same one after a
 * relaunch. Mirrors iOS `NavigationDrawerViewModel`.
 */
@HiltViewModel
class NavigationDrawerSwitcherViewModel
    @Inject
    constructor(
        authRepository: AuthRepository,
        private val homesRepository: HomesRepository,
        private val businessesRepository: BusinessesRepository,
        private val accessReader: NavigationDrawerAccessReader,
        orders: StorefrontOrdersRepository,
        @ApplicationContext context: Context,
    ) : ViewModel() {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        private val _state = MutableStateFlow(NavigationDrawerSwitcherState())
        val state: StateFlow<NavigationDrawerSwitcherState> = _state.asStateFlow()
        private var account: String? = null

        /** The Homes and Businesses are being read. */
        private val reading = MutableStateFlow(false)

        init {
            viewModelScope.launch {
                authRepository.state
                    .map { (it as? AuthRepository.State.SignedIn)?.user?.id }
                    .distinctUntilChanged()
                    .collectLatest { signedIn ->
                        account = signedIn
                        _state.value = NavigationDrawerSwitcherState()
                        if (signedIn != null) load()
                    }
            }
            // Orders paused or taken again here: the line under the business's name says so before its next read.
            viewModelScope.launch {
                orders.savedSettings.collect { (businessId, saved) ->
                    val key = "business:$businessId"
                    val state = _state.value
                    val known = state.access[key] ?: return@collect
                    _state.value = state.copy(access = state.access + (key to known.copy(ordersNow = BusinessOrdersNow.of(saved))))
                }
            }
        }

        /** Reads the person's Homes (the shared store copy) and Businesses; a failed read keeps what was shown. */
        fun refresh() {
            if (account == null) return
            viewModelScope.launch { load() }
        }

        /**
         * Reads them again while one of the two hasn't answered yet: a start without a connection, or a read that failed.
         * Nothing is asked twice while a read is under way, so a normal start asks once.
         */
        fun readMissing() {
            val state = _state.value
            if (!reading.value && !(state.homesLoaded && state.businessesLoaded)) refresh()
        }

        /** [readMissing] once a read that is under way has ended: it may fail as well. */
        suspend fun readMissingNext() {
            reading.first { !it }
            readMissing()
        }

        private suspend fun load() {
            reading.value = true
            try {
                readLists()
            } finally {
                reading.value = false
            }
        }

        private suspend fun readLists() {
            homesRepository.myHomesCopy()?.let { copy ->
                if (!_state.value.homesLoaded) _state.value = _state.value.copy(homes = homeTargets(copy))
            }
            // Each list applies as it answers: a business link that opens a closed app waits for the Businesses only.
            coroutineScope {
                launch {
                    val response = homesRepository.myHomesStored(force = true).data ?: return@launch
                    val homes = homeTargets(response)
                    val waiting = homes.isEmpty() && homeInReview(response)
                    _state.value = _state.value.copy(homes = homes, homeInReview = waiting, homesLoaded = true)
                    restoreOrDropContext()
                }
                launch {
                    val businesses = (businessesRepository.myBusinesses() as? NetworkResult.Success)?.data ?: return@launch
                    _state.value = _state.value.copy(businesses = businessTargets(businesses), businessesLoaded = true)
                    restoreOrDropContext()
                }
            }
        }

        /** One is waiting in the list, or as a claim in review; when the claims can't be read, My Homes says why. */
        private suspend fun homeInReview(response: MyHomesResponse): Boolean {
            if (placeSwitcherRows(response).any { it.kind == PlaceSwitcherRow.Kind.PENDING }) return true
            val claims = homesRepository.myClaimsStored().data?.claims
            return claims == null || claims.any { it.isInReview }
        }

        /**
         * Reads the person's access in the Home or Business the menu is on, so its rows follow what they may open there.
         * A failed read keeps what the menu showed; a read overtaken by another pick is dropped.
         */
        fun loadAccess() {
            if (account == null) return
            val context = _state.value.context
            val key = context.accessKey() ?: return
            _state.value = _state.value.copy(accessFailed = _state.value.accessFailed - key)
            viewModelScope.launch {
                val read = accessReader.read(context)
                val state = _state.value
                if (state.context.accessKey() != key) return@launch
                _state.value =
                    if (read == null) {
                        state.copy(accessFailed = state.accessFailed + key)
                    } else {
                        state.copy(access = state.access + (key to read))
                    }
            }
        }

        /** Picks a context from the switcher and keeps it for this account. */
        fun pick(choice: NavigationDrawerSwitchChoice) {
            val next =
                when (choice) {
                    NavigationDrawerSwitchChoice.Personal -> NavigationDrawerContext.Personal(name = "")
                    is NavigationDrawerSwitchChoice.Home ->
                        NavigationDrawerContext.Home(choice.target.id, choice.target.title, choice.target.subtitle)
                    is NavigationDrawerSwitchChoice.Business ->
                        NavigationDrawerContext.Business(choice.target.id, choice.target.title, choice.target.subtitle)
                    NavigationDrawerSwitchChoice.AddHome, NavigationDrawerSwitchChoice.AddBusiness -> return
                }
            _state.value = _state.value.copy(context = next)
            save(next)
        }

        /** This account's menu was kept on a business, read again or not. */
        fun keptOnBusiness(): Boolean = key()?.let { prefs.getString(it, null) }?.startsWith("business:") == true

        private fun key(): String? = account?.let { "context.$it" }

        private fun save(context: NavigationDrawerContext) {
            val key = key() ?: return
            prefs.edit().apply {
                when (context) {
                    is NavigationDrawerContext.Personal -> remove(key)
                    is NavigationDrawerContext.Home -> putString(key, "home:${context.id}")
                    is NavigationDrawerContext.Business -> putString(key, "business:${context.id}")
                }
            }.apply()
        }

        /** Back on the kept Home or Business, with its current name; one the person no longer has goes to Personal. */
        private fun restoreOrDropContext() {
            val key = key() ?: return
            val kept = prefs.getString(key, null) ?: return
            val kind = kept.substringBefore(':')
            val id = kept.substringAfter(':')
            val state = _state.value
            val (list, loaded) =
                when (kind) {
                    "home" -> state.homes to state.homesLoaded
                    "business" -> state.businesses to state.businessesLoaded
                    else -> return
                }
            if (!loaded) return
            val target = list.firstOrNull { it.id == id }
            val context =
                when {
                    target == null -> null
                    kind == "home" -> NavigationDrawerContext.Home(target.id, target.title, target.subtitle)
                    else -> NavigationDrawerContext.Business(target.id, target.title, target.subtitle)
                }
            if (context == null) {
                prefs.edit().remove(key).apply()
                _state.value = state.copy(context = NavigationDrawerContext.Personal(name = ""))
            } else {
                _state.value = state.copy(context = context)
            }
        }

        private companion object {
            const val PREFS = "nav_drawer_switcher"
        }
    }

/** The Homes the person can open, as the Place switcher lists them. */
internal fun homeTargets(response: MyHomesResponse): List<NavigationDrawerSwitchTarget> =
    placeSwitcherRows(response)
        .filter { it.kind == PlaceSwitcherRow.Kind.HOME }
        .map { NavigationDrawerSwitchTarget(it.id, it.line1, it.subtitle) }

/** Every business the person has a seat in: its name and "City, ST", or "Business" while no place is set. */
internal fun businessTargets(response: MyBusinessesResponse): List<NavigationDrawerSwitchTarget> =
    response.businesses.map { m ->
        val name =
            m.business.name?.takeIf { it.isNotEmpty() }
                ?: m.business.username?.takeIf { it.isNotEmpty() }
                ?: "Untitled business"
        val place = listOfNotNull(m.business.city, m.business.state).filter { it.isNotEmpty() }.joinToString(", ")
        NavigationDrawerSwitchTarget(
            id = m.businessUserId,
            title = name,
            subtitle = place.ifEmpty { "Business" },
            categories = m.profile?.categories.orEmpty(),
            pictureUrl = m.business.profilePictureUrl?.takeIf { it.isNotBlank() },
            isPublished = m.profile?.isPublished,
        )
    }
