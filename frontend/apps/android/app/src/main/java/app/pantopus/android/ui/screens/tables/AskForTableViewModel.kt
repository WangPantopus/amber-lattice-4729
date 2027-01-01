package app.pantopus.android.ui.screens.tables

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.plans.PlanDto
import app.pantopus.android.data.api.models.tables.PlanTableAskDto
import app.pantopus.android.data.api.models.tables.TableAsk
import app.pantopus.android.data.api.models.tables.TablePlaceDto
import app.pantopus.android.data.api.models.tables.TablePreviewDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.plans.PlansRepository
import app.pantopus.android.data.tables.TableRequestsRepository
import app.pantopus.android.data.tables.TableRequestsRepository.Companion.isRefusal
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.UUID
import javax.inject.Inject

/** What the sheet is about to ask, exactly as the café would get it. */
data class TableStep(
    val ask: TableAsk,
    /** The same id again is the same request. */
    val requestId: String,
    val page: TablePreviewDto,
)

data class AskForTableUi(
    /** Where this person may ask; none: the button isn't there. */
    val places: List<TablePlaceDto> = emptyList(),
    val open: Boolean = false,
    /** Their own plans that could still get a table: offered first, so nothing has to be typed twice. */
    val plans: List<PlanDto> = emptyList(),
    /** The plans are being read: one that was brought along isn't there yet. */
    val readingPlans: Boolean = false,
    /** They couldn't be read: one that was brought along goes with the request all the same. */
    val plansUnread: Boolean = false,
    /** The request that was made: its own page opens, once. */
    val askedId: String? = null,
    /** The plan it is for; null: another day or time. */
    val planId: String? = null,
    val placeId: String? = null,
    /** By the clock of the café's place. */
    val at: LocalDateTime? = null,
    val people: Int = FEWEST,
    val step: TableStep? = null,
    val busy: Boolean = false,
    /** Opened by the plan's own row, which knows the time and the number. */
    val fromPlan: Boolean = false,
    val problem: String? = null,
    /** It may have arrived: until that is known only the same request can go again. */
    val maybe: Boolean = false,
) {
    val place: TablePlaceDto? get() = places.firstOrNull { it.id == placeId } ?: places.firstOrNull()
    val plan: PlanDto? get() = plans.firstOrNull { it.id == planId }

    /** "Next" would leave out the plan they came with. */
    val waits: Boolean get() = readingPlans && planId != null && plan == null

    companion object {
        const val FEWEST = 2
        const val MOST = 20
    }
}

/** "Ask for a table" on a café's page (contract 15, section 6.2). Nothing goes to the café before the last tap. */
@HiltViewModel
class AskForTableViewModel
    @Inject
    constructor(
        private val tables: TableRequestsRepository,
        private val planList: PlansRepository,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(AskForTableUi())
        val ui: StateFlow<AskForTableUi> = _ui.asStateFlow()
        private var businessId = ""

        /** They chose something here already: a plan that comes in later doesn't take its place. */
        private var touched = false

        fun about(business: String) {
            if (business == businessId) return
            businessId = business
            viewModelScope.launch {
                val places = tables.places(business)
                _ui.update { it.copy(places = places) }
            }
        }

        fun open() {
            // After another café's no: the same day, time and group, unless something was chosen here already.
            val same = tables.wanted().takeUnless { touched }
            val zone = zoneOf(_ui.value.place)
            _ui.update {
                it.copy(
                    open = true,
                    people = same?.people ?: it.people,
                    planId = same?.planId ?: it.planId,
                    at = same?.let { wanted -> instantOf(wanted.at)?.atZone(zone)?.toLocalDateTime() } ?: it.at,
                )
            }
            if (same != null) touched = true
            readPlans(same?.planId)
        }

        /** From the plan's own page: everything is known, so the last sheet opens at once. */
        fun openFor(ask: PlanTableAskDto) {
            val now = _ui.value
            if (now.busy) return
            val wanted = TableAsk(ask.businessId, ask.locationId, ask.at, ask.people, ask.planId)
            // One that may have arrived is opened again as it was, while the plan still wants the same table.
            if (now.maybe && now.step?.ask?.let { it.at == wanted.at && it.locationId == wanted.locationId } == true) {
                return _ui.update { it.copy(open = true) }
            }
            businessId = ask.businessId
            touched = true
            _ui.update {
                AskForTableUi(
                    places = listOf(TablePlaceDto(ask.locationId, ask.businessName, ask.timeZone)),
                    open = true,
                    planId = ask.planId,
                    people = ask.people,
                    fromPlan = true,
                )
            }
            readPlans(ask.planId)
            preview(wanted)
        }

        fun askedOpened() = _ui.update { it.copy(askedId = null) }

        private fun readPlans(brought: String?) {
            _ui.update { it.copy(readingPlans = true) }
            viewModelScope.launch {
                val soon = Instant.now().plus(DAYS_AHEAD, ChronoUnit.DAYS)
                val read = planList.mine().data
                val mine =
                    read?.hosting.orEmpty().filter { plan ->
                        val at = instantOf(plan.startsAt)
                        plan.business == null && plan.state == "upcoming" && plan.placeKind == "public" &&
                            at != null && at.isAfter(Instant.now()) && at.isBefore(soon)
                    }
                val shown = (mine.filter { it.id == brought } + mine).distinctBy { it.id }.take(MOST_PLANS)
                _ui.update { ui ->
                    val first = shown.firstOrNull().takeUnless { touched }
                    ui.copy(
                        readingPlans = false,
                        plansUnread = read == null,
                        plans = shown,
                        planId = first?.id ?: ui.planId,
                        people = first?.let(::groupOf) ?: ui.people,
                    )
                }
            }
        }

        private fun groupOf(plan: PlanDto): Int = (plan.goingCount + 1).coerceIn(AskForTableUi.FEWEST, AskForTableUi.MOST)

        fun close() {
            if (_ui.value.busy) return
            // One that may have arrived stays as it is: opened again, only that one can go.
            _ui.update { it.copy(open = false, problem = null, step = it.step.takeIf { _ -> it.maybe }) }
        }

        private fun choose(change: (AskForTableUi) -> AskForTableUi) {
            touched = true
            _ui.update { change(it).copy(problem = null) }
        }

        fun forPlan(plan: PlanDto?) = choose { it.copy(planId = plan?.id, people = plan?.let(::groupOf) ?: it.people) }

        fun atPlace(id: String) = choose { it.copy(placeId = id) }

        fun at(time: LocalDateTime) = choose { it.copy(at = time) }

        fun people(count: Int) = choose { it.copy(people = count.coerceIn(AskForTableUi.FEWEST, AskForTableUi.MOST)) }

        /** Back to the day and the time. */
        fun change() = _ui.update { if (it.busy || it.maybe) it else it.copy(step = null, problem = null, fromPlan = false) }

        fun next() {
            val ui = _ui.value
            val place = ui.place ?: return
            if (ui.busy || ui.waits || !online.value) return
            val at = ui.plan?.startsAt ?: ui.at?.atZone(zoneOf(place))?.toInstant()?.toString()
            if (at == null) return _ui.update { it.copy(problem = "Choose a day and a time.") }
            preview(TableAsk(businessId, place.id, at, ui.people, ui.plan?.id ?: ui.planId.takeIf { ui.plansUnread }))
        }

        private fun preview(ask: TableAsk) {
            _ui.update { it.copy(busy = true, problem = null) }
            viewModelScope.launch {
                when (val result = tables.preview(ask)) {
                    is NetworkResult.Success ->
                        _ui.update { it.copy(busy = false, step = TableStep(ask, UUID.randomUUID().toString(), result.data)) }
                    is NetworkResult.Failure -> {
                        val words = result.error.message.takeIf { result.error.isRefusal && it.isNotBlank() }
                        _ui.update { it.copy(busy = false, problem = words ?: "We couldn't check that just now. Try again.") }
                    }
                }
            }
        }

        fun send() {
            val step = _ui.value.step ?: return
            if (_ui.value.busy || !online.value) return
            _ui.update { it.copy(busy = true, problem = null) }
            viewModelScope.launch {
                val result = withContext(NonCancellable) { tables.ask(step.ask, step.requestId) }
                val request = (result as? NetworkResult.Success)?.data
                val error = (result as? NetworkResult.Failure)?.error
                when {
                    request != null -> {
                        tables.forgetWanted()
                        touched = false
                        // Kept until it has been opened: the phone may be turned in this very moment.
                        _ui.update { AskForTableUi(places = it.places, askedId = request.id) }
                    }
                    // A no to the second try says nothing about the first, which may have arrived.
                    error?.isRefusal == true && _ui.value.maybe ->
                        _ui.update { it.copy(busy = false, problem = error.message.ifBlank { null }) }
                    // A clear no: back to the day and the time.
                    error?.isRefusal == true ->
                        _ui.update {
                            it.copy(
                                busy = false,
                                maybe = false,
                                step = null,
                                problem = error.message.ifBlank { TableRequestsRepository.NOT_SENT },
                            )
                        }
                    else -> _ui.update { it.copy(busy = false, maybe = true) }
                }
            }
        }

        internal companion object {
            const val DAYS_AHEAD = 30L
            const val MOST_PLANS = 3

            fun zoneOf(place: TablePlaceDto?): ZoneId =
                place?.timeZone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
        }
    }
