@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.RepeatPageResponse
import app.pantopus.android.data.api.models.deals.StartedByRepeatDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.data.deals.RepeatsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealTrail
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.work.DealControls
import app.pantopus.android.ui.screens.deals.work.DealViewModel
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** The buttons of something that repeats that open its form: to change it, or to read it again. */
private val READ_AGAIN = setOf("repeat_edit", "repeat_resume", "repeat_again")
private val DOES = setOf(DealControls.PAUSE, DealControls.END, DealControls.DELETE)

data class RepeatingUi(
    val page: RepeatPageResponse? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    val gone: Boolean = false,
    /** Deleted here: the page closes. */
    val closed: Boolean = false,
    val working: String? = null,
    val said: String? = null,
) {
    override fun toString(): String = "Repeating"
}

/** The page of something that repeats (docs/product/deal-agent/10-learning-contract.md, section 8). */
@HiltViewModel
class RepeatingViewModel
    @Inject
    constructor(
        private val repeats: RepeatsRepository,
        private val deals: DealsRepository,
        private val switch: LearningSwitch,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val dealId: String = checkNotNull(saved[DealViewModel.DEAL_KEY])

        /** Opened by "Review and start again" on its row: its form opens over it once, with what is saved. */
        val opensForm: Boolean get() = saved.get<Boolean>(DealViewModel.REVIEW_KEY) == true

        fun formOpened() {
            saved[DealViewModel.REVIEW_KEY] = false
        }

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(RepeatingUi())
        val ui: StateFlow<RepeatingUi> = _ui.asStateFlow()

        fun load() {
            if (_ui.value.working != null) return
            _ui.update { it.copy(loading = true) }
            viewModelScope.launch { read() }
        }

        private suspend fun read() {
            when (val result = repeats.page(dealId)) {
                is NetworkResult.Success -> _ui.update { it.copy(page = result.data, loading = false, failed = false, gone = false) }
                is NetworkResult.Failure -> {
                    val gone = result.error == NetworkError.NotFound
                    if (gone) switch.refresh()
                    _ui.update {
                        it.copy(
                            loading = false,
                            gone = gone,
                            failed = !gone,
                            page = if (gone) null else it.page,
                        )
                    }
                }
            }
        }

        fun run(control: AICareControlDto) {
            if (_ui.value.working != null) return
            _ui.update { it.copy(working = control.kind, said = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val result: NetworkResult<Any> =
                        when (control.kind) {
                            DealControls.PAUSE -> deals.pause(dealId)
                            DealControls.END -> deals.end(dealId)
                            else -> deals.delete(dealId)
                        }
                    val error = (result as? NetworkResult.Failure)?.error
                    val deleted = control.kind == DealControls.DELETE && (error == null || error == NetworkError.NotFound)
                    // Whatever the answer was, the page as it is now says what became of it.
                    if (!deleted) read()
                    _ui.update { it.copy(working = null, closed = deleted, said = error?.takeUnless { deleted }?.said(DealWords.UNHEARD)) }
                }
            }
        }
    }

/** Its clock and its caps, what runs now and what each one asks for (70A). What it started has pages of its own. */
@Composable
fun RepeatingScreen(
    onBack: () -> Unit,
    onOpenLink: (String) -> Unit,
    /** The form, with what is saved. */
    onEdit: (role: RepeatRole, dealId: String) -> Unit,
    viewModel: RepeatingViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var asks by rememberSaveable { mutableStateOf<String?>(null) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    LaunchedEffect(ui.closed) { if (ui.closed) onBack() }
    val page = ui.page
    LaunchedEffect(page) {
        if (page != null && viewModel.opensForm) {
            viewModel.formOpened()
            RepeatRole.of(page.role)?.takeIf { page.controls.any { one -> one.kind in READ_AGAIN } }?.let { onEdit(it, page.id) }
        }
    }
    CarePage(
        title = page?.title.orEmpty(),
        onBack = onBack,
        modifier = Modifier.testTag("repeating.page"),
        pull = rememberCarePull(ui.loading, viewModel::load),
    ) {
        ui.said?.let { DealSaid(it, Modifier.testTag("deal.said")) }
        when {
            page != null -> {
                if (ui.failed) {
                    DealSaid(
                        "This is from before. We couldn’t check it just now.",
                        Modifier.testTag("repeating.stale"),
                        DealAction(DealWords.TRY_AGAIN, viewModel::load, enabled = !ui.loading, tag = "repeating.again"),
                    )
                }
                RepeatingBody(page, onOpenLink)
                RepeatingControls(page, ui, online) { control ->
                    when {
                        control.kind in READ_AGAIN -> RepeatRole.of(page.role)?.let { onEdit(it, page.id) }
                        control.confirm != null -> asks = control.kind
                        else -> viewModel.run(control)
                    }
                }
                DealTrail(page.history, Modifier.testTag("deal.history"))
            }
            ui.gone ->
                DealGroup {
                    DealCard("This is no longer here", "It was deleted, or it has finished.", Modifier.testTag("deal.gone"))
                    CareButton("Back", onBack, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
                }
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 5)
        }
    }
    val asked = page?.controls?.firstOrNull { it.kind == asks }
    asked?.confirm?.let { words ->
        CareQuestion(
            words,
            onYes = {
                asks = null
                viewModel.run(asked)
            },
            onNo = { asks = null },
            destructive = asked.style == "destructive",
        )
    }
}

@Composable
private fun RepeatingBody(
    page: RepeatPageResponse,
    onOpenLink: (String) -> Unit,
) {
    // Paused with everything else: nothing on this page starts it again.
    val withAll = page.state == DealPageResponse.PAUSED && page.controls.none { it.kind == "repeat_resume" }
    DealGroup {
        page.statusLine?.let { DealLabel(it.lowercase().replaceFirstChar { c -> c.uppercase() }, Modifier.testTag("deal.status")) }
        page.line?.let {
            Text(
                it,
                fontSize = 17.sp,
                lineHeight = 23.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                modifier = Modifier.padding(horizontal = 2.dp).testTag("deal.line"),
            )
        }
        page.often?.let { DealNote(it, Modifier.testTag("deal.often")) }
        if (withAll) DealNote("Resume in Taken care of.")
    }
    if (page.now.isNotEmpty()) {
        val running = page.now.any { it.state == DealPageResponse.ON }
        DealGroup(Modifier.testTag("repeat.now")) {
            DealLabel(if (running) "Running now" else "This time")
            CareRows(page.now, startsAtWords = false) { one ->
                val line =
                    when {
                        one.state == DealPageResponse.ON -> one.endsLine
                        withAll -> "Paused with everything else"
                        else -> "Paused. Open it to go on."
                    }
                WordsRow(one.title ?: page.title, line, one.link?.let { link -> { onOpenLink(link) } })
            }
        }
    }
    DealGroup {
        DealHeading("How it repeats")
        DealRows(page.rows, Modifier.testTag("repeat.rows"))
    }
    DealGroup {
        DealHeading("What each one asks for")
        DealRows(page.summary, Modifier.testTag("deal.summary"))
        page.promise?.let { DealNote(it, Modifier.testTag("deal.promise")) }
    }
}

@Composable
private fun RepeatingControls(
    page: RepeatPageResponse,
    ui: RepeatingUi,
    online: Boolean,
    press: (AICareControlDto) -> Unit,
) {
    val offered = page.controls.filter { it.kind in READ_AGAIN || it.kind in DOES }
    if (offered.isEmpty()) return
    DealGroup {
        offered.forEach { control ->
            CareButton(
                control.label,
                { press(control) },
                Modifier.fillMaxWidth().testTag("deal.${control.kind}"),
                kind =
                    when (control.style) {
                        "destructive" -> CareButtonKind.Destructive
                        "filled" -> CareButtonKind.Filled
                        else -> CareButtonKind.Outlined
                    },
                enabled = ui.working == null && online,
                busy = ui.working == control.kind,
            )
        }
        if (!online) DealCard("You’re offline. This can’t be changed right now.", null, tone = DealTone.Warn, live = true)
    }
}

/** On the page of one that something repeating started: "One of “Table”, every month.", and the way to it. */
@Composable
internal fun StartedByRepeat(
    repeat: StartedByRepeatDto,
    onOpenLink: (String) -> Unit,
) = DealCard(repeat.title, repeat.line, Modifier.testTag("deal.startedBy"), onClick = { onOpenLink("pantopus://deals/${repeat.dealId}") })
