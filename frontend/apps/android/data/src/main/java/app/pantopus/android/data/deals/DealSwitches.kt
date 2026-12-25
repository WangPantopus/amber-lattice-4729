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
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The deal agent's two switches (docs/product/deal-agent/02-pilot-contract.md, section 1), read the way `taken_care_of` is: at
 * launch, when the app comes back and on a change of account, with the last answer kept per account. No answer, an error or
 * a server that doesn't know the name mean off. Both also need this build's `open_gigs`, and without it neither is asked for.
 *
 * - [scopeOn] (`gig_scope`): what a job must include, the answers in a bid, the take-home estimate and Compare bids.
 * - [dealsOn] (`deal_agent`): the instructions, the searches and the recommendation, beside `gig_scope` and `taken_care_of`.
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

        /** The signed-in account: an unsent bid is kept for it alone. */
        val account: String? get() = userId

        init {
            jobs.launch { said.collect { isScopeOn = it.scope } }
            if (LaunchFeatures.openGigs) {
                jobs.launch {
                    auth.state.collect { state ->
                        val id = (state as? AuthRepository.State.SignedIn)?.user?.id
                        if (id == userId) return@collect
                        reading?.cancel()
                        userId = id
                        said.value =
                            if (id == null) Said() else Said(prefs.getBoolean(id + SCOPE, false), prefs.getBoolean(id + DEALS, false))
                        refresh()
                    }
                }
            }
        }

        /** The app came to the foreground: read both again. */
        fun refresh() {
            val id = userId ?: return
            if (reading?.isActive == true) return
            reading =
                jobs.launch {
                    val scope = read(GIG_SCOPE) ?: return@launch
                    // The second counts only beside the first.
                    val deals = if (scope) read(DEAL_AGENT) else false
                    if (userId != id) return@launch
                    said.update { Said(scope, deals ?: it.deals) }
                    prefs.edit().putBoolean(id + SCOPE, scope).putBoolean(id + DEALS, said.value.deals).apply()
                }
        }

        private suspend fun read(flag: String): Boolean? = (safeApiCall { api.flag(flag) } as? NetworkResult.Success)?.data?.enabled

        /**
         * Something from the server leads to one of these pages, or a page was refused: read once more before it is drawn or
         * left. The newest answer, or what the phone remembers when it can't be read.
         */
        suspend fun checkAgain(deals: Boolean): Boolean {
            refresh()
            reading?.join()
            if (deals) takenCare.saidOn()
            return if (deals) said.value.let { it.scope && it.deals } && takenCare.on.value else said.value.scope
        }

        companion object {
            private const val PREFS = "pantopus.deals.flags"
            private const val GIG_SCOPE = "gig_scope"
            private const val DEAL_AGENT = "deal_agent"
            private const val SCOPE = ".scope"
            private const val DEALS = ".deals"

            /** [scopeOn] as it is now, for the words of a list's rows ("2 bids" or "2 quotes"). */
            @Volatile var isScopeOn: Boolean = false
                private set
        }
    }
