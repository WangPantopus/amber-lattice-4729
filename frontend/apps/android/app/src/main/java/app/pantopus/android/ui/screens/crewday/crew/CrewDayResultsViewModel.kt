package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayGuestRatingsDto
import app.pantopus.android.data.api.models.crewday.CrewDayOwnCostsBody
import app.pantopus.android.data.api.models.crewday.CrewDayResultDto
import app.pantopus.android.data.api.models.crewday.CrewDayResultsDto
import app.pantopus.android.data.api.models.crewday.CrewDaySeasonsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.loaded
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Finished days, the newest first, with the one the page was opened for, which may not be over yet. */
data class CrewDayResultsUi(
    val days: List<CrewDayResultDto>,
    /** Asks for earlier ones; null when there are none. */
    val next: String?,
    val text: String,
    /** The day that was asked for isn't one of this crew's. */
    val missing: Boolean = false,
    /** Null until read, and with an older server. */
    val seasons: CrewDaySeasonsDto? = null,
    /** What guests without an account said; null until read, and with an older server. */
    val guests: CrewDayGuestRatingsDto? = null,
) {
    fun with(day: CrewDayResultDto): CrewDayResultsUi =
        copy(days = if (days.any { it.id == day.id }) days.map { if (it.id == day.id) day else it } else listOf(day) + days)
}

/** How a crew's days went, and what they cost it by its own word. */
@HiltViewModel
class CrewDayResultsViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        private val loss: CrewDayMoneyLoss,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayResultsUi>() {
        private val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()

        /** The day the page was opened for. */
        val wanted: String? = kept.get<String>(CrewDayBoardViewModel.DAY_ID_KEY)?.takeIf { it.isNotBlank() }

        /** Costs are being typed: a read must not change what stands under them. */
        var typing: Boolean = false

        override val mayRefresh: Boolean get() = super.mayRefresh && !typing

        /** Also while costs are typed: the form goes with the page once the server refuses it. */
        override val mayAsk: Boolean get() = super.mayRefresh

        /** Somebody who may not see money any more: what was open before goes too. */
        override val leavesWhenClosed: Boolean get() = true

        override fun hasLeft() {
            forget()
            loss.tell(businessId)
        }

        private fun forget() {
            seasons = null
            guests = null
        }

        init {
            viewModelScope.launch {
                loss.refused.collect { refused ->
                    if (refused != businessId || state.value.loaded == null) return@collect
                    hide()
                    forget()
                    refresh(quiet = false)
                }
            }
        }

        override suspend fun read(): NetworkResult<CrewDayResultsUi> {
            readSeasons()
            guests = repository.guestRatings(businessId).orKept(guests)
            // Refused alone they go at once, also while costs are typed.
            if (guests == null) without { it.copy(guests = null) }
            val list =
                when (val result = repository.results(businessId, null)) {
                    is NetworkResult.Success -> result.data
                    is NetworkResult.Failure -> return result
                }
            val one = wanted?.takeIf { id -> list.days.none { it.id == id } } ?: return NetworkResult.Success(merged(list, null, false))
            return when (val result = repository.result(one)) {
                is NetworkResult.Success -> {
                    val ours = result.data.businessUserId.let { it == null || it == businessId }
                    NetworkResult.Success(merged(list, result.data.takeIf { ours }, !ours))
                }
                is NetworkResult.Failure -> if (result.error.code == MISSING) NetworkResult.Success(merged(list, null, true)) else result
            }
        }

        private var seasons: CrewDaySeasonsDto? = null

        /** As the seasons: beside the days, and never in their way. */
        private var guests: CrewDayGuestRatingsDto? = null

        /** Beside the days, and never in their way: without an answer the page is the same but for them. */
        private suspend fun readSeasons() {
            seasons = repository.seasons(businessId).orKept(seasons)
        }

        /** What was read before stays while there is no answer, and goes once the server refuses it. */
        private fun <T> NetworkResult<T>.orKept(before: T?): T? =
            when (this) {
                is NetworkResult.Success -> data
                is NetworkResult.Failure -> before.takeUnless { CrewDayUiState.Error(error).closed }
            }

        /** Earlier days that were opened stay; what is read again takes the place of what stood there. */
        private fun merged(
            list: CrewDayResultsDto,
            one: CrewDayResultDto?,
            missing: Boolean,
        ): CrewDayResultsUi {
            val before = state.value.loaded
            val read = listOfNotNull(one) + list.days
            val ids = read.map { it.id }.toSet()
            val days = read + before?.days.orEmpty().filter { it.id !in ids }
            return CrewDayResultsUi(days, if (before == null) list.nextBefore else before.next, list.text, missing, seasons, guests)
        }

        fun earlier() {
            val now = state.value.loaded ?: return
            val before = now.next ?: return
            step(EARLIER) {
                when (val result = repository.results(businessId, before)) {
                    is NetworkResult.Success -> {
                        val had = now.days.map { it.id }.toSet()
                        val more = result.data.days.filter { it.id !in had }
                        NetworkResult.Success(now.copy(days = now.days + more, next = result.data.nextBefore, guests = guests))
                    }
                    is NetworkResult.Failure -> result
                }
            }
        }

        /** The costs are saved all at once, so their form opens on what stands there now: somebody else may have added to it. */
        fun openCosts(dayId: String) = onDay(OPEN, null) { repository.result(dayId) }

        /** An empty [costs] takes them away for good. */
        fun saveCosts(
            dayId: String,
            costs: CrewDayOwnCostsBody,
        ) = onDay(SAVE, if (costs == CrewDayOwnCostsBody()) "Taken away." else "Saved. Only people who see money here can read it.") {
            repository.setOwnCosts(dayId, costs)
        }

        private fun onDay(
            key: String,
            notice: String?,
            call: suspend () -> NetworkResult<CrewDayResultDto>,
        ) {
            val now = state.value.loaded ?: return
            step(key, notice) {
                when (val result = call()) {
                    is NetworkResult.Success -> {
                        // What a day cost is in its season too.
                        if (key == SAVE) readSeasons()
                        NetworkResult.Success(now.with(result.data).copy(seasons = seasons, guests = guests))
                    }
                    is NetworkResult.Failure -> result
                }
            }
        }

        companion object {
            const val EARLIER = "earlier"
            const val OPEN = "open_costs"
            const val SAVE = "save_costs"
            private const val MISSING = 404
        }
    }
