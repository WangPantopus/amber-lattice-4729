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
import app.pantopus.android.data.api.models.crewday.CrewSeasonTargetDto
import app.pantopus.android.data.api.net.NetworkError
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
private const val MAX_HOMES = 100
private const val MAX_PLACES = 500

internal val CrewDayListDto.creditDays: List<CrewDayRowDto>
    get() {
        if (!canEdit) return emptyList()
        val candidates = active + needsYou + drafts
        return candidates.filter { it.id.isNotBlank() }.distinct().groupBy { it.id }.values.mapNotNull { it.singleOrNull() }
    }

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
    val target: CrewSeasonTargetDto? = null,
    val maximum: Int = 0,
) {
    fun credits(homes: Int): CrewSeasonCreditBody {
        val shown = requireNotNull(target)
        return CrewSeasonCreditBody(
            line.locationId,
            shown.cycleId,
            requireNotNull(line.priceCents),
            requireNotNull(line.planRevision),
            homes,
            requireNotNull(shown.creditRevision),
            requireNotNull(shown.homeCents),
            requireNotNull(shown.capCents),
        )
    }
}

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

/** The cap buys whole places and cannot exceed this paid month. */
private fun CrewSeasonAllowanceDto.places(
    target: CrewSeasonTargetDto,
    price: Int,
): Int? {
    val each = target.homeCents?.takeIf { it > 0 && it == homeCents } ?: return null
    val cap = target.capCents?.takeIf { it in each..price && it == capCents } ?: return null
    if (target.creditRevision.isNullOrBlank() || cap % each != 0) return null
    return (cap / each).takeIf { it <= MAX_PLACES }
}

/** This day's current places count toward its new total. */
private fun CrewSeasonAllowanceDto.maximumFor(
    target: CrewSeasonTargetDto,
    price: Int,
): Int? {
    val places = places(target, price) ?: return null
    val left = homesLeft?.takeIf { it in 0..places } ?: return null
    val distinct = days.size <= places && days.distinctBy { it.crewDayId }.size == days.size
    val counts = days.all { it.homes in 0..MAX_HOMES && it.taken in 0..it.homes && it.used in 0..it.taken }
    val valid = distinct && counts && days.none { it.crewDayId.isBlank() }
    if (!valid || days.sumOf { it.homes } + left > places) return null
    val existing = days.singleOrNull { it.crewDayId == target.crewDayId }?.homes ?: 0
    return minOf(MAX_HOMES, existing + left)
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
    return allowed?.text?.takeIf(String::isNotBlank)?.let { text ->
        allowed.maximumFor(target, cycle.priceCents)?.let { maximum ->
            CrewSeasonReview(line, text, day = day, cycle = cycle, allowance = allowed, target = target, maximum = maximum)
        }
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

        /** Nothing here changes by itself, but it may stop being this person's: only a refusal counts, and not one from before the page. */
        suspend fun checkAccess() {
            val seen = page
            if (busy || person == null || seen.loaded == null) return
            val error = (repository.seasonPlan(business, null) as? NetworkResult.Failure)?.error ?: return
            val refusal = CrewDayUiState.Error(error)
            if (page !== seen || !(refusal.closed || error.code == UNAUTHORIZED)) return
            current = null
            dismiss()
            page = refusal
        }

        fun openMonth(id: String) =
            ask {
                if (page.loaded?.hasMonth(id) != true) return@ask
                statement = null
                val month = part(repository.seasonStatement(business, id)) ?: return@ask
                if (month.id == id) statement = month else problem = "The statement changed. Open the month again."
            }

        fun csv(
            month: CrewSeasonStatementDto,
            save: suspend (String) -> Unit,
        ) = ask {
            if (showing(month)) {
                part(repository.seasonCsv(business, month.id))?.let { if (showing(month)) save(it) }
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
                val latest = currentDay(day.id)
                if (!present || page.loaded == null) return@ask
                val plan = load(day.id) ?: return@ask
                review = latest?.let { plan.target(it) }
                if (review == null) problem = "Credits aren't available for that day."
            }

        /** Never queue or restore a consent. Any failed answer consumes it, even if the server may have acted. */
        fun confirm(
            choice: CrewSeasonReview,
            homes: Int?,
        ) {
            if (review !== choice || busy) return
            if (choice.day != null && (homes == null || homes !in 0..choice.maximum)) return
            dismiss()
            ask {
                if (!matches(choice)) return@ask
                val line = choice.line
                val answer =
                    if (choice.day != null) {
                        repository.seasonCredits(business, choice.day.id, choice.credits(requireNotNull(homes)))
                    } else {
                        repository.changeSeason(
                            business,
                            CrewSeasonActionBody(line.locationId, requireNotNull(line.priceCents), requireNotNull(line.planRevision)),
                            requireNotNull(choice.pause),
                        )
                    }
                val updated = part(answer)
                if (updated != null) {
                    page = CrewDayUiState.Loaded(updated)
                } else if (present && page.loaded != null) {
                    choice.day?.let { currentDay(it.id) }
                    if (present && page.loaded != null) load(choice.day?.id)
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

            /** One month or day that isn't there says nothing about the page: that is read anew, and its own answer decides. */
            suspend fun <T> part(answer: NetworkResult<T>): T? {
                val error = (answer as? NetworkResult.Failure)?.error
                if (error?.code != NetworkError.NotFound.code) return value(answer)
                if (!present) return null
                statement = null
                review = null
                problem = error?.crewDayMessage
                load()
                return null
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

            suspend fun currentDay(id: String): CrewDayRowDto? = value(repository.list(business))?.creditDays?.singleOrNull { it.id == id }

            suspend fun matches(choice: CrewSeasonReview): Boolean {
                val day = choice.day
                val latest = day?.let { currentDay(it.id) }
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
