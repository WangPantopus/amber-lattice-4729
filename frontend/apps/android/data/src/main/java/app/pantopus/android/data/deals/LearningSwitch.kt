package app.pantopus.android.data.deals

import android.content.Context
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.MomentsApi
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * `deal_learning` (docs/product/deal-agent/10-learning-contract.md, section 1), beside the deal agent's own switches: learning
 * from what was done, "Repeat this" and "Plan my weekend". Read when the deal agent turns on for an account and whenever a page
 * that needs it opens, with the last answer kept per account. No answer, an error or an unknown name mean off.
 */
@Singleton
class LearningSwitch
    @Inject
    constructor(
        private val api: MomentsApi,
        private val auth: AuthRepository,
        private val switches: DealSwitches,
        @ApplicationContext context: Context,
    ) {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        private val jobs = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val said = MutableStateFlow(false)

        @Volatile private var reading: Job? = null

        @Volatile private var userId: String? = null

        val on: StateFlow<Boolean> =
            combine(said, switches.anyDealOn) { learning, deals -> learning && deals }.stateIn(jobs, SharingStarted.Eagerly, false)

        init {
            if (LaunchFeatures.openGigs || LaunchFeatures.marketplace) {
                jobs.launch {
                    combine(auth.state, switches.anyDealOn) { state, deals ->
                        (state as? AuthRepository.State.SignedIn)?.user?.id to deals
                    }.collect { (id, deals) ->
                        if (id != userId) {
                            reading?.cancel()
                            userId = id
                            said.value = id != null && prefs.getBoolean(id, false)
                        }
                        if (deals) refresh()
                    }
                }
            }
        }

        /** Reads it now, beside whatever the phone remembers. */
        fun refresh() {
            val id = userId ?: return
            if (reading?.isActive == true) return
            reading =
                jobs.launch {
                    val answer = (safeApiCall { api.flag(FLAG) } as? NetworkResult.Success)?.data?.enabled ?: return@launch
                    if (userId != id) return@launch
                    said.value = answer
                    prefs.edit().putBoolean(id, answer).apply()
                }
        }

        /** A link leads to one of these pages, or one was refused: the newest answer there is. */
        suspend fun checkAgain(): Boolean {
            refresh()
            reading?.join()
            return switches.checkAgain(DealSwitches.Need.AnyDeal) && said.value
        }

        private companion object {
            const val FLAG = "deal_learning"
            const val PREFS = "pantopus.dealLearning.flag"
        }
    }
