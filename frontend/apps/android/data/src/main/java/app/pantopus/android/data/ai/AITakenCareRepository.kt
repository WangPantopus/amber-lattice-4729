package app.pantopus.android.data.ai

import app.pantopus.android.data.api.models.ai.AICareEarlierResponse
import app.pantopus.android.data.api.models.ai.AINeedsTodayResponse
import app.pantopus.android.data.api.models.ai.AIRuleChangeBody
import app.pantopus.android.data.api.models.ai.AITakenCareResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.conditionalApiCall
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.AIApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreKeys
import app.pantopus.android.data.store.Stored
import app.pantopus.android.data.takencare.PausedAsk
import kotlinx.coroutines.flow.StateFlow
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The simpler Today's requests (`taken_care_of`; docs/product/autopilot-v2/10-first-part-contract.md): what needs the
 * person now, and what Pantopus takes care of for them. Both are read through the screens' store, in memory only: they
 * name other people, and a change of account clears them.
 */
@Singleton
@Suppress("TooManyFunctions") // one function per request
class AITakenCareRepository
    @Inject
    constructor(
        private val api: AIApi,
        private val store: ScreenStore,
        private val pausedAsk: PausedAsk,
    ) {
        /** The phone's own zone: the server writes times in it only for a person whose home or place it doesn't know. */
        private val zone: String get() = ZoneId.systemDefault().id

        /** Needs you for the home Today shows ([homeId]), limited to what this app can open ([opens]). */
        suspend fun needsToday(
            homeId: String?,
            opens: String,
            force: Boolean = false,
            /** What the screen shows first; it changes one line of the answer, so it isn't part of the copy's name. */
            kept: String? = null,
        ): Stored<AINeedsTodayResponse> =
            store.read(StoreKeys.needsToday(homeId, opens), force) { etag ->
                conditionalApiCall { api.needsToday(homeId, opens, kept, zone, etag) }
            }.also { stored -> stored.data?.takingCare?.let { pausedAsk.everythingPaused = it.paused } }

        fun needsTodayCopy(
            homeId: String?,
            opens: String,
        ): Stored<AINeedsTodayResponse> = store.peek(StoreKeys.needsToday(homeId, opens))

        /** The Taken care of page, live: its list and each thing's own page show the same copy. */
        fun pageState(): StateFlow<Stored<AITakenCareResponse>> = store.state(StoreKeys.takenCareOf)

        suspend fun page(force: Boolean): Stored<AITakenCareResponse> =
            store
                .read(StoreKeys.takenCareOf, force) { etag -> conditionalApiCall { api.takenCareOf(zone, etag) } }
                .also { stored -> stored.data?.let { pausedAsk.everythingPaused = it.paused != null } }

        suspend fun earlier(before: String?): NetworkResult<AICareEarlierResponse> = safeApiCall { api.takenCareEarlier(before, zone) }

        /** A thing's own page closes when it ends; what was done is said once on the list under it. */
        @Volatile private var words: String? = null

        fun sayOnTheList(said: String) {
            words = said
        }

        fun takeWords(): String? = words.also { words = null }

        /** Pause all; the answer is the page, already changed. */
        suspend fun pause(): NetworkResult<AITakenCareResponse> = keep(safeApiCall { api.pauseTakenCare(zone) })

        /** Everything back on; nothing is sent late. */
        suspend fun resume(): NetworkResult<AITakenCareResponse> = keep(safeApiCall { api.resumeTakenCare(zone) })

        private fun keep(result: NetworkResult<AITakenCareResponse>): NetworkResult<AITakenCareResponse> {
            if (result is NetworkResult.Success) {
                pausedAsk.everythingPaused = result.data.paused != null
                store.put(StoreKeys.takenCareOf, result.data)
            }
            return result
        }

        /** Pause one thing (off) or turn it on; turned on under a pause, the app asks whether to resume everything. */
        suspend fun setRuleOn(
            id: String,
            on: Boolean,
        ): NetworkResult<Unit> =
            safeApiCall {
                val answer = api.changeRule(id, AIRuleChangeBody(enabled = on))
                if (on) pausedAsk.turnedOn(answer.paused)
            }

        /** Twelve more weeks of a weekly plan. */
        suspend fun extendRule(id: String): NetworkResult<Unit> =
            safeApiCall {
                api.changeRule(id, AIRuleChangeBody(extend = true))
                Unit
            }

        suspend fun deleteRule(id: String): NetworkResult<Unit> = safeApiCall { api.deleteRule(id) }

        suspend fun leaveHomeSearch(id: String): NetworkResult<Unit> = safeApiCall { api.leaveHomeSearch(id) }

        suspend fun cancelCheckBack(id: String): NetworkResult<Unit> = safeApiCall { api.cancelFollowUp(id) }

        suspend fun deleteAlert(id: String): NetworkResult<Unit> = safeApiCall { api.forgetMemory(id) }
    }
