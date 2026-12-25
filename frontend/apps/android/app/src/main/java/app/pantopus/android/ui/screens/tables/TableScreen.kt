package app.pantopus.android.ui.screens.tables

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.tables.TableActionDto
import app.pantopus.android.data.api.models.tables.TableRequestDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.tables.TableRequestsRepository
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionCard
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.autopilot.WarningNote
import app.pantopus.android.ui.screens.place.today.NeedsPlanWays
import app.pantopus.android.ui.screens.place.today.TellAsk
import app.pantopus.android.ui.screens.place.today.restsAfterAChange
import app.pantopus.android.ui.screens.settings.rules.CareEmpty
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

const val TABLE_ID_KEY = "tableRequestId"

data class TableUi(
    val request: TableRequestDto? = null,
    val failed: Boolean = false,
    val isGone: Boolean = false,
    val reading: Boolean = false,
    /** The button that is at work. */
    val busy: String? = null,
    val problem: String? = null,
    val now: Long = System.currentTimeMillis(),
) {
    /** Past its end a hold isn't shown as one, whatever this page last read. */
    val hasEnded: Boolean get() = request?.waits == true && (instantOf(request.endsAt)?.toEpochMilli() ?: Long.MAX_VALUE) <= now
}

/**
 * One table asked for at a café (`table_requests`; docs/product/autopilot-v2/15-friends-and-plans-contract.md, section
 * 6.3), from the person's side. "Held" is the café's word, never ours.
 */
@HiltViewModel
class TableViewModel
    @Inject
    constructor(
        private val tables: TableRequestsRepository,
        network: NetworkMonitor,
        private val saved: SavedStateHandle,
    ) : ViewModel() {
        /** Another one takes its place once the café was asked for the plan's new time. */
        private var id = saved.get<String>(TABLE_ID_KEY).orEmpty()

        /** The number of a request that may have arrived, by the table it stands in for and its time: it goes again as it was. */
        private var again: Pair<String, String>? = null
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(TableUi())
        val ui: StateFlow<TableUi> = _ui.asStateFlow()
        private var reading: Job? = null
        private var changedAt = 0L

        init {
            tables.justAsked(id)?.let(::show)
            // "Let it go" was answered in the question over this page.
            viewModelScope.launch { tables.changed.collect { if (it.id == id) show(it) } }
        }

        fun justChanged(): Boolean = android.os.SystemClock.uptimeMillis() - changedAt < REST_MS

        fun read() {
            _ui.update { it.copy(now = System.currentTimeMillis()) }
            if (reading?.isActive == true || _ui.value.busy != null) return
            _ui.update { it.copy(reading = true) }
            reading =
                viewModelScope.launch {
                    val result = tables.one(id)
                    val request = (result as? NetworkResult.Success)?.data
                    val gone = (result as? NetworkResult.Failure)?.error == NetworkError.NotFound
                    if (request != null) show(request)
                    _ui.update { it.copy(reading = false, isGone = gone, failed = request == null && !gone) }
                }
        }

        private fun show(request: TableRequestDto) {
            val before = _ui.value.request
            // Also when only the plan moved: "Ask for noon instead" takes the place of "Take it".
            if (before != null && before.looks != request.looks) {
                changedAt = android.os.SystemClock.uptimeMillis()
            }
            _ui.update {
                // Once it is known what came of it, "We don't know yet" isn't true any more.
                val problem = it.problem.takeIf { _ -> before == null || before.looks == request.looks }
                it.copy(request = request, problem = problem, now = System.currentTimeMillis())
            }
        }

        private val TableRequestDto.looks get() = listOf(id, state, title, moved, actions)

        /** Another request on this same page: "See it", on one that was replaced. */
        fun turnTo(other: String) {
            if (other == id || _ui.value.busy != null) return
            reading?.cancel()
            id = other
            saved[TABLE_ID_KEY] = other
            _ui.value = TableUi()
            read()
        }

        fun press(
            kind: String,
            change: String? = null,
        ) {
            if (_ui.value.busy != null || !online.value) return
            reading?.cancel()
            _ui.update { it.copy(busy = kind, problem = null, reading = false) }
            viewModelScope.launch {
                val moved = tables.move(id, kind, change)
                moved.request?.let(::show)
                _ui.update { it.copy(busy = null, problem = moved.problem.takeUnless { moved.asks }) }
            }
        }

        /** "Ask for noon instead": the new request takes this page over, and the old table goes back with it. */
        fun askAgain(action: TableActionDto) {
            val at = action.at ?: return
            if (_ui.value.busy != null || !online.value) return
            reading?.cancel()
            _ui.update { it.copy(busy = action.kind, problem = null, reading = false) }
            val which = "$id|$at"
            val before = again?.takeIf { it.first == which }?.second
            val number = before ?: UUID.randomUUID().toString()
            again = which to number
            viewModelScope.launch {
                val moved = tables.askAgain(id, at, number)
                // Known now: only one that may have arrived is sent again under the same number, also after a no to its second try.
                val known = moved.problem == null || (before == null && moved.problem != TableRequestsRepository.MAYBE_SENT)
                if (known) again = null
                moved.request?.let { now ->
                    id = now.id
                    saved[TABLE_ID_KEY] = now.id
                    show(now)
                }
                _ui.update { it.copy(busy = null, problem = moved.problem) }
            }
        }

        /** "Keep it", though the plan has moved. */
        fun keep(action: TableActionDto) {
            val change = action.change ?: return
            if (_ui.value.busy != null || !online.value) return
            reading?.cancel()
            _ui.update { it.copy(busy = action.kind, problem = null, reading = false) }
            viewModelScope.launch {
                val moved = tables.keep(id, change)
                moved.request?.let(::show)
                _ui.update { it.copy(busy = null, problem = moved.problem) }
            }
        }

        fun remember(action: TableActionDto) = tables.remember(action)

        private companion object {
            const val REST_MS = 500L
        }
    }

/** What the page opens. */
class TableRoutes(
    val onBack: () -> Unit,
    val onOpenLink: (String) -> Unit,
    val plan: NeedsPlanWays,
    /** "Ask somewhere else": where businesses are found. */
    val onElsewhere: () -> Unit,
)

private const val LET_GO = "table_let_go"
private const val TELL = "plan_tell_open"
private const val CHANGE = "plan_change"
private const val ELSEWHERE = "table_elsewhere"
private const val OPEN = "open"
private const val ASK_AGAIN = "table_ask_again"

/** What opens another page goes there; the rest is an answer to the café. */
private fun TableRoutes.follow(
    action: TableActionDto,
    viewModel: TableViewModel,
) {
    when (action.kind) {
        TELL -> action.planId?.let { plan.onTell(TellAsk(it, action.about ?: "table", action.requestId)) }
        CHANGE -> action.planId?.let { plan.onChange(it, action.startsAt, action.place) }
        ELSEWHERE -> {
            viewModel.remember(action)
            onElsewhere()
        }
        OPEN ->
            action.link?.let { link ->
                val table = (DeepLinkRouter.resolveString(link) as? DeepLinkRouter.Destination.Table)?.requestId
                if (table != null) viewModel.turnTo(table) else onOpenLink(link)
            }
        ASK_AGAIN -> viewModel.askAgain(action)
        TableRequestsRepository.KEEP -> viewModel.keep(action)
        else -> viewModel.press(action.kind, action.change)
    }
}

@Composable
fun TableScreen(
    routes: TableRoutes,
    viewModel: TableViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var asks by remember { mutableStateOf<TableQuestion?>(null) }
    LifecycleResumeEffect(viewModel) {
        viewModel.read()
        onPauseOrDispose {}
    }
    LookAgain(ui.request?.endsAt, soon = ui.hasEnded, look = viewModel::read)
    asks?.let { AskFirst(it, onClose = { asks = null }) }
    val request = ui.request
    val place = request?.location?.name?.takeIf { it != request.business?.name }
    CarePage(
        request?.business?.name?.let { "Table at $it" } ?: "Your table",
        onBack = routes.onBack,
        subtitle = place,
        modifier = Modifier.testTag("table.screen").restsAfterAChange(viewModel, viewModel::justChanged),
    ) {
        when {
            ui.isGone -> GoneWords("This request isn't here any more.")
            request != null -> {
                request.moved?.line?.takeIf { it.isNotBlank() }?.let {
                    WarningNote(DecisionFact(PantopusIcon.Clock, it), Modifier.testTag("table.moved"))
                }
                DecisionCard(
                    tableUi(request, ui, online),
                    onButton = { button ->
                        val action = request.actions.firstOrNull { it.kind == button.key }
                        when {
                            action == null -> Unit
                            action.kind == LET_GO -> asks = letGoQuestion(request.state == "other_time") { viewModel.press(LET_GO) }
                            else -> routes.follow(action, viewModel)
                        }
                    },
                    modifier = Modifier.testTag("table.${request.state}"),
                )
            }
            ui.failed ->
                CareEmpty(
                    PantopusIcon.CloudOff,
                    "Couldn't load your table",
                    "It may be your connection, or it may be us. Nothing has changed.",
                    "Try again",
                    viewModel::read,
                    Modifier.testTag("table.error"),
                    violet = false,
                    busy = ui.reading,
                )
            else -> CareRowsPlaceholder(rows = 2)
        }
    }
}

@Composable
internal fun GoneWords(words: String) =
    Text(words, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText, modifier = Modifier.testTag("table.gone"))

private fun TableActionDto.isKnown(): Boolean =
    when (kind) {
        TELL, CHANGE -> planId != null
        ELSEWHERE -> true
        OPEN -> link?.let(DeepLinkRouter::canRoute) == true
        ASK_AGAIN -> at != null
        TableRequestsRepository.KEEP -> change != null
        else -> TableRequestsRepository.isMove(kind)
    }

private fun tableUi(
    request: TableRequestDto,
    ui: TableUi,
    online: Boolean,
): DecisionUi {
    val warning =
        when {
            !online -> DecisionFact(PantopusIcon.WifiOff, OFFLINE_LOOK)
            // "The hold ended today at 10:43 AM" is the page's own title already.
            else ->
                ui.problem
                    ?.takeUnless { it.trimEnd('.') == request.title.trimEnd('.') }
                    ?.let { DecisionFact(PantopusIcon.AlertCircle, it) }
        }
    if (ui.hasEnded) {
        return DecisionUi(
            PantopusIcon.Clock,
            CareTone.Muted,
            "The time for this has passed",
            request.line,
            facts = listOf(DecisionFact(PantopusIcon.Clock, "We're checking what came of it")),
            warning = warning,
        )
    }
    return standsUi(request, ui, online, warning)
}

private fun standsUi(
    request: TableRequestDto,
    ui: TableUi,
    online: Boolean,
    warning: DecisionFact?,
): DecisionUi {
    val (icon, tone) =
        when (request.state) {
            "taken" -> PantopusIcon.Check to CareTone.Home
            "fell_through" -> PantopusIcon.Users to CareTone.Amber
            "asked", "held", "other_time" -> PantopusIcon.Store to CareTone.Sky
            else -> PantopusIcon.Clock to CareTone.Muted
        }
    val known = request.actions.filter { it.isKnown() }
    val first = known.firstOrNull { it.style == "filled" } ?: known.firstOrNull()

    fun button(action: TableActionDto): DecisionButton {
        val sends = action.kind in setOf(ASK_AGAIN, TableRequestsRepository.KEEP) || TableRequestsRepository.isMove(action.kind)
        val busy = ui.busy == action.kind
        return DecisionButton(
            if (busy) "Saving…" else action.label,
            action.kind,
            busy = busy,
            enabled = (online || !sends) && (ui.busy == null || busy),
        )
    }
    return DecisionUi(
        icon,
        tone,
        request.title,
        request.line,
        facts =
            request.facts.mapIndexed { index, words ->
                DecisionFact(if (request.waits && index == 0) PantopusIcon.Clock else PantopusIcon.Info, words)
            },
        warning = warning,
        primary = first?.takeIf { it.style == "filled" }?.let(::button),
        underPrimary = request.moved?.note,
        outlined = first?.takeIf { it.style != "filled" }?.let(::button),
        quiet = known.filter { it !== first }.map(::button),
    )
}
