package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayRowDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonActionBody
import app.pantopus.android.data.api.models.crewday.CrewSeasonAllowanceDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonCreditBody
import app.pantopus.android.data.api.models.crewday.CrewSeasonCycleDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonLineDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonPlanDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonStatementDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.loaded
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.text.Normalizer
import javax.inject.Inject

private const val PLAN_VERSION = 181
internal const val MAX_HOMES = 100

internal val CrewDayListDto.creditDays: List<CrewDayRowDto>
    get() = if (canEdit) (active + needsYou).filter { it.id.isNotBlank() }.distinctBy { it.id } else emptyList()

private val spaces = Regex("[\\s\\p{Z}]+")

private fun CrewSeasonLineDto.placeName(): String =
    Normalizer.normalize(label.orEmpty(), Normalizer.Form.NFKC)
        .filterNot { it.category == CharCategory.FORMAT }
        .replace(spaces, " ")
        .trim()
        .lowercase()

/** The location must be unique both on the wire and in the words the person can see. */
internal fun CrewSeasonPlanDto.location(id: String): CrewSeasonLineDto? {
    val line = plans.singleOrNull { it.locationId == id } ?: return null
    val name = line.placeName()
    return line.takeIf { name.isNotEmpty() && plans.count { it.placeName() == name } == 1 }
}

internal fun CrewSeasonPlanDto.hasMonth(id: String): Boolean = id.isNotBlank() && cycles.singleOrNull { it.id == id } != null

private val CrewSeasonLineDto.bound: Boolean
    get() {
        val terms = revision == PLAN_VERSION && !planRevision.isNullOrBlank() && (priceCents ?: 0) > 0
        return terms && locationId.isNotBlank() && !label.isNullOrBlank()
    }

internal val CrewSeasonLineDto.takesCredits: Boolean
    get() = bound && status == "active" && can?.credits == true

internal data class CrewSeasonReview(
    val line: CrewSeasonLineDto,
    val text: String,
    val pause: Boolean? = null,
    val day: CrewDayRowDto? = null,
    val cycle: CrewSeasonCycleDto? = null,
    val allowance: CrewSeasonAllowanceDto? = null,
)

internal fun CrewSeasonLineDto.action(): CrewSeasonReview? {
    if (!bound) return null
    val pause = status == "active" && can?.pause == true
    val resume = status in setOf("paused", "ending", "ended") && can?.resume == true
    val text =
        when {
            pause -> pauseText
            resume -> resumeText
            else -> null
        }
    return text?.takeIf { it.isNotBlank() }?.let { CrewSeasonReview(this, it, pause) }
}

/** An explicitly selected day needs exactly one current, authorized location, plan and paid month. */
private fun CrewSeasonPlanDto.target(day: CrewDayRowDto): CrewSeasonReview? {
    val target = creditTarget?.takeIf { it.crewDayId == day.id && it.cycleId.isNotBlank() } ?: return null
    val line = location(target.locationId)?.takeIf { it.takesCredits } ?: return null
    val cycle =
        cycles.singleOrNull { it.id == target.cycleId }
            ?.takeIf { it.locationId == line.locationId && it.priceCents == line.priceCents && !it.over && it.refundedCents == 0 }
            ?: return null
    val allowed =
        credits?.takeIf { it.canEdit }?.cycles?.singleOrNull { it.cycleId == cycle.id }
            ?.takeIf { it.locationId == line.locationId }
    return allowed?.text?.takeIf(String::isNotBlank)?.let {
        CrewSeasonReview(line, it, day = day, cycle = cycle, allowance = allowed)
    }
}

@HiltViewModel
internal class CrewSeasonViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        private val auth: AuthRepository,
        kept: SavedStateHandle,
    ) : ViewModel() {
        private val business = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()
        val people = auth.state.map { it as? AuthRepository.State.SignedIn }
        private var person: AuthRepository.State.SignedIn? = null
        private var current by mutableStateOf<Any?>(null)
        val busy: Boolean get() = current != null
        var page by mutableStateOf<CrewDayUiState<CrewSeasonPlanDto>>(CrewDayUiState.Loading)
            private set
        var review by mutableStateOf<CrewSeasonReview?>(null)
            private set
        var statement by mutableStateOf<CrewSeasonStatementDto?>(null)
            private set
        var problem by mutableStateOf<String?>(null)
            private set

        fun enter(actor: AuthRepository.State.SignedIn?) {
            leave()
            if (actor == null || actor !== auth.state.value || business.isBlank()) return
            person = actor
            reload()
        }

        fun leave() {
            current = null
            person = null
            page = CrewDayUiState.Loading
            dismiss()
        }

        fun dismiss() {
            review = null
            statement = null
            problem = null
        }

        private fun ask(call: suspend Read.() -> Unit) {
            if (busy || person == null || person !== auth.state.value) return
            problem = null
            val read = Read()
            current = read
            viewModelScope.launch {
                try {
                    if (read.present) read.call()
                } finally {
                    if (current === read) current = null
                }
            }
        }

        fun reload() =
            ask {
                dismiss()
                page = CrewDayUiState.Loading
                load()
            }

        fun openMonth(id: String) =
            ask {
                if (page.loaded?.hasMonth(id) != true) return@ask
                statement = null
                val month = value(repository.seasonStatement(business, id)) ?: return@ask
                if (month.id == id) statement = month else problem = "The statement changed. Open the month again."
            }

        fun csv(
            month: CrewSeasonStatementDto,
            save: suspend (String) -> Unit,
        ) = ask {
            if (showing(month)) {
                value(repository.seasonCsv(business, month.id))?.let { if (showing(month)) save(it) }
            }
        }

        fun showing(month: CrewSeasonStatementDto): Boolean =
            statement === month && person === auth.state.value && page.loaded?.hasMonth(month.id) == true

        fun pick(action: CrewSeasonReview) {
            val currentLine = page.loaded?.location(action.line.locationId)
            if (!busy && currentLine?.action() == action && person === auth.state.value) {
                problem = null
                review = action
            }
        }

        fun pickDay(day: CrewDayRowDto) =
            ask {
                val plan = load(day.id) ?: return@ask
                review = plan.target(day)
                if (review == null) problem = "Credits aren't available for that day."
            }

        /** Never queue or restore a consent. Any failed answer consumes it, even if the server may have acted. */
        fun confirm(
            choice: CrewSeasonReview,
            homes: Int?,
        ) {
            if (review !== choice || busy) return
            if (choice.day != null && (homes == null || homes !in 0..MAX_HOMES)) return
            dismiss()
            ask {
                if (!matches(choice)) return@ask
                val line = choice.line
                val price = requireNotNull(line.priceCents)
                val revision = requireNotNull(line.planRevision)
                val answer =
                    if (choice.day != null) {
                        val body =
                            CrewSeasonCreditBody(line.locationId, requireNotNull(choice.cycle).id, price, revision, requireNotNull(homes))
                        repository.seasonCredits(business, choice.day.id, body)
                    } else {
                        repository.changeSeason(
                            business,
                            CrewSeasonActionBody(line.locationId, price, revision),
                            requireNotNull(choice.pause),
                        )
                    }
                val updated = value(answer)
                if (updated != null) {
                    page = CrewDayUiState.Loaded(updated)
                } else if (present && page.loaded != null) {
                    load()
                }
            }
        }

        private inner class Read {
            val present: Boolean get() = current === this && person === auth.state.value

            fun <T> value(answer: NetworkResult<T>): T? {
                if (!present) return null
                return when (answer) {
                    is NetworkResult.Success -> answer.data
                    is NetworkResult.Failure -> {
                        problem = answer.error.crewDayMessage
                        val error = CrewDayUiState.Error(answer.error)
                        if (error.closed || answer.error.code == UNAUTHORIZED) {
                            page = error
                            statement = null
                            review = null
                        }
                        null
                    }
                }
            }

            suspend fun load(dayId: String? = null): CrewSeasonPlanDto? {
                val answer = repository.seasonPlan(business, dayId)
                if (!present) return null
                page =
                    when (answer) {
                        is NetworkResult.Success -> CrewDayUiState.Loaded(answer.data)
                        is NetworkResult.Failure -> CrewDayUiState.Error(answer.error)
                    }
                return page.loaded
            }

            suspend fun matches(choice: CrewSeasonReview): Boolean {
                val day = choice.day
                val latest = if (day == null) null else value(repository.list(business))?.creditDays?.singleOrNull { it.id == day.id }
                if (!present || page.loaded == null) return false
                val plan = load(day?.id) ?: return false
                val fresh =
                    if (day == null) {
                        plan.location(choice.line.locationId)?.action()
                    } else {
                        latest?.let { plan.target(it) }
                    }
                if (fresh == choice) return true
                if (problem == null) problem = "The plan or day changed. Check the latest details before choosing again."
                return false
            }
        }

        private companion object {
            const val UNAUTHORIZED = 401
        }
    }
