package app.pantopus.android.data.deals

import android.content.Context
import android.content.SharedPreferences
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.MomentsApi
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.takencare.TakenCareFeature
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The deal agent's switches (docs/product/deal-agent/02-pilot-contract.md, section 1), read the way `taken_care_of` is: at
 * launch, when the app comes back and on a change of account, with the last answer kept per account. No answer, an error or
 * a server that doesn't know the name mean off. The tasks' own also need this build's `open_gigs` and the items' its
 * `marketplace`; without either none is asked for.
 *
 * - [scopeOn] (`gig_scope`): what a job must include, the answers in a bid, the take-home estimate and Compare bids.
 * - [dealsOn] (`deal_agent`): the instructions, the searches and the recommendation, beside `gig_scope` and `taken_care_of`.
 * - [talksOn] (`deal_negotiation`, 05-negotiation-contract.md): offers for discussion, beside `gig_scope`. "Negotiate for me"
 *   needs [dealsOn] as well.
 * - [itemsOn] (`deal_items`, 07-items-contract.md): what a seller confirms about an item, when it changes hands, offers with a
 *   day and an hour. [itemDealsOn] and [itemTalksOn] are the two switches above for items: `gig_scope` isn't asked for them.
 * - [privateOn] (`deal_private`, 08-private-matches-contract.md): private matches beside listings, and one inbox for both.
 */
@Singleton
class DealSwitches
    @Inject
    constructor(
        private val api: MomentsApi,
        auth: AuthRepository,
        private val takenCare: TakenCareFeature,
        @ApplicationContext context: Context,
    ) {
        private data class Said(
            val scope: Boolean = false,
            val deals: Boolean = false,
            val talks: Boolean = false,
            val items: Boolean = false,
            val privates: Boolean = false,
        )

        private val prefs: SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        private val jobs = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val said = MutableStateFlow(Said())

        @Volatile private var reading: Job? = null

        @Volatile private var userId: String? = null

        val scopeOn: StateFlow<Boolean> =
            said.map { it.scope }.stateIn(jobs, SharingStarted.Eagerly, false)

        val dealsOn: StateFlow<Boolean> =
            combine(said, takenCare.on) { now, simpler -> now.scope && now.deals && simpler }
                .stateIn(jobs, SharingStarted.Eagerly, false)

        val talksOn: StateFlow<Boolean> =
            said.map { it.scope && it.talks }.stateIn(jobs, SharingStarted.Eagerly, false)

        val itemsOn: StateFlow<Boolean> =
            said.map { it.items }.stateIn(jobs, SharingStarted.Eagerly, false)

        val itemDealsOn: StateFlow<Boolean> =
            combine(said, takenCare.on) { now, simpler -> now.items && now.deals && simpler }
                .stateIn(jobs, SharingStarted.Eagerly, false)

        val itemTalksOn: StateFlow<Boolean> =
            said.map { it.items && it.talks }.stateIn(jobs, SharingStarted.Eagerly, false)

        val privateOn: StateFlow<Boolean> =
            said.map { it.items && it.privates }.stateIn(jobs, SharingStarted.Eagerly, false)

        /** A goal's own page: a task's, a search's, a buyer's or a seller's. */
        val anyDealOn: StateFlow<Boolean> =
            combine(dealsOn, itemDealsOn) { tasks, items -> tasks || items }.stateIn(jobs, SharingStarted.Eagerly, false)

        /** The signed-in account: an unsent bid is kept for it alone. */
        val account: String? get() = userId

        init {
            jobs.launch { said.collect { now -> isScopeOn = now.scope.also { isItemsOn = now.items } } }
            if (LaunchFeatures.openGigs || LaunchFeatures.marketplace) {
                jobs.launch {
                    auth.state.collect { state ->
                        val id = (state as? AuthRepository.State.SignedIn)?.user?.id
                        if (id == userId) return@collect
                        reading?.cancel()
                        userId = id
                        said.value =
                            if (id == null) {
                                Said()
                            } else {
                                val kept = { name: String -> prefs.getBoolean(id + name, false) }
                                Said(
                                    scope = kept(SCOPE) && LaunchFeatures.openGigs,
                                    deals = kept(DEALS),
                                    talks = kept(TALKS),
                                    items = kept(ITEMS) && LaunchFeatures.marketplace,
                                    privates = kept(PRIVATES),
                                )
                            }
                        refresh()
                    }
                }
            }
        }

        /** The app came to the foreground: read them again. */
        fun refresh() {
            val id = userId ?: return
            if (reading?.isActive == true) return
            reading =
                jobs.launch {
                    val now = readAll() ?: return@launch
                    if (userId != id) return@launch
                    said.value = now
                    keep(id, now)
                }
        }

        /** Each as the server says it now, or as it was where it can't be read; null when nothing could be. */
        private suspend fun readAll(): Said? {
            val was = said.value
            val scope = if (LaunchFeatures.openGigs) read(GIG_SCOPE) else false
            val items = if (LaunchFeatures.marketplace) read(DEAL_ITEMS) else false
            if (scope == null && items == null) return null
            val base = was.copy(scope = scope ?: was.scope, items = items ?: was.items)
            // The others count only beside one of these two.
            val either = base.scope || base.items
            return base.copy(
                deals = beside(either, DEAL_AGENT) ?: was.deals,
                talks = beside(either, DEAL_NEGOTIATION) ?: was.talks,
                privates = beside(base.items, DEAL_PRIVATE) ?: was.privates,
            )
        }

        private suspend fun beside(
            on: Boolean,
            flag: String,
        ): Boolean? = if (on) read(flag) else false

        private fun keep(
            id: String,
            now: Said,
        ) = prefs
            .edit()
            .putBoolean(id + SCOPE, now.scope)
            .putBoolean(id + DEALS, now.deals)
            .putBoolean(id + TALKS, now.talks)
            .putBoolean(id + ITEMS, now.items)
            .putBoolean(id + PRIVATES, now.privates)
            .apply()

        private suspend fun read(flag: String): Boolean? = (safeApiCall { api.flag(flag) } as? NetworkResult.Success)?.data?.enabled

        /** What a page of the deal agent's stands on. */
        enum class Need {
            /** A task's own part. */
            Scope,

            /** The instructions and the searches about tasks. */
            Deals,

            /** An item's facts, hours and offers. */
            Items,

            /** The goals about items. */
            ItemDeals,

            /** Private matches beside listings, and the one inbox. */
            Private,

            /** The page of a goal, whatever it is about. */
            AnyDeal,
        }

        /** The switches as they are now, for [need]. */
        fun isOn(need: Need): Boolean {
            val now = said.value
            val deals = now.deals && takenCare.on.value
            return when (need) {
                Need.Scope -> now.scope
                Need.Deals -> now.scope && deals
                Need.Items -> now.items
                Need.ItemDeals -> now.items && deals
                Need.Private -> now.items && now.privates
                Need.AnyDeal -> (now.scope || now.items) && deals
            }
        }

        fun on(need: Need): StateFlow<Boolean> =
            when (need) {
                Need.Scope -> scopeOn
                Need.Deals -> dealsOn
                Need.Items -> itemsOn
                Need.ItemDeals -> itemDealsOn
                Need.Private -> privateOn
                Need.AnyDeal -> anyDealOn
            }

        /**
         * Something from the server leads to one of these pages, or a page was refused: read once more before it is drawn or
         * left. The newest answer, or what the phone remembers when it can't be read.
         */
        suspend fun checkAgain(need: Need): Boolean {
            refresh()
            reading?.join()
            if (need !in WITHOUT_GOALS) takenCare.saidOn()
            return isOn(need)
        }

        companion object {
            private const val PREFS = "pantopus.deals.flags"
            private const val GIG_SCOPE = "gig_scope"
            private const val DEAL_AGENT = "deal_agent"
            private const val DEAL_NEGOTIATION = "deal_negotiation"
            private const val DEAL_ITEMS = "deal_items"
            private const val DEAL_PRIVATE = "deal_private"
            private const val SCOPE = ".scope"
            private const val DEALS = ".deals"
            private const val TALKS = ".talks"
            private const val ITEMS = ".items"
            private const val PRIVATES = ".privates"

            /** These stand without `taken_care_of`. */
            private val WITHOUT_GOALS = setOf(Need.Scope, Need.Items, Need.Private)

            /** [scopeOn] as it is now, for the words of a list's rows ("2 bids" or "2 quotes"). */
            @Volatile var isScopeOn: Boolean = false
                private set

            /** [itemsOn] as it is now, for where a link leads. */
            @Volatile var isItemsOn: Boolean = false
                private set
        }
    }
