@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.deals.HomeFoundDto
import app.pantopus.android.data.api.models.deals.HomeSearchDto
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.AudienceLabel
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class HomeSearchUi(
    val page: HomeSearchDto? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** It isn't theirs to see, whatever the reason: what was loaded is gone with it. */
    val gone: Boolean = false,
    val working: Boolean = false,
    val problem: String? = null,
    /** They left it: the page closes. */
    val left: Boolean = false,
) {
    override fun toString(): String = "HomeSearchUi"
}

/** A search somebody at home shared, for whoever joined it (49, 50). Nothing of it is kept once it isn't there. */
@HiltViewModel
class HomeSearchViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val switches: DealSwitches,
        saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val id: String = checkNotNull(saved[ID_KEY])
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(HomeSearchUi())
        val ui: StateFlow<HomeSearchUi> = _ui.asStateFlow()
        private var reading: Job? = null

        fun load() {
            if (_ui.value.working) return
            reading?.cancel()
            _ui.update { it.copy(loading = true) }
            reading =
                viewModelScope.launch {
                    when (val answer = items.homeSearch(id)) {
                        is NetworkResult.Success -> _ui.update { HomeSearchUi(answer.data, loading = false) }
                        is NetworkResult.Failure -> {
                            val gone = answer.error == NetworkError.NotFound
                            if (gone) switches.refresh()
                            _ui.update {
                                if (gone) HomeSearchUi(loading = false, gone = true) else it.copy(loading = false, failed = it.page == null)
                            }
                        }
                    }
                }
        }

        fun leave() {
            if (_ui.value.working) return
            reading?.cancel()
            _ui.update { it.copy(working = true, loading = false, problem = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val error = (items.leaveHomeSearch(id) as? NetworkResult.Failure)?.error
                    val left = error == null || error == NetworkError.NotFound
                    val words = error?.let { if (it.isUnheard) DealWords.UNHEARD else it.message }
                    _ui.update { it.copy(working = false, left = left, problem = words.takeUnless { left }) }
                }
            }
        }

        companion object {
            const val ID_KEY = "homeSearchId"
        }
    }

/** The ways from a search of the home. */
class HomeSearchRoutes(
    val onBack: () -> Unit,
    val onThing: (ThingRefDto) -> Unit,
)

@Composable
fun HomeSearchScreen(
    routes: HomeSearchRoutes,
    viewModel: HomeSearchViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    LaunchedEffect(ui.left) { if (ui.left) routes.onBack() }
    var asks by rememberSaveable { mutableStateOf(false) }
    val page = ui.page
    val leave = page?.controls?.firstOrNull { it.kind == LEAVE }
    CarePage(
        title = page?.title.orEmpty(),
        onBack = routes.onBack,
        modifier = Modifier.testTag("homeSearch.page"),
        pull = rememberCarePull(ui.loading, viewModel::load),
        footer = leave?.let { { LeaveButton(it, ui, online) { if (it.confirm != null) asks = true else viewModel.leave() } } },
    ) {
        ui.problem?.let { DealSaid(it, Modifier.testTag("homeSearch.problem")) }
        when {
            page != null -> HomeSearchBody(page, routes)
            ui.gone -> DealCard(NOT_HERE_ANY_MORE, null, Modifier.testTag("homeSearch.gone"), onClick = routes.onBack, live = true)
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 4)
        }
    }
    val words = leave?.confirm?.takeIf { asks } ?: return
    CareQuestion(
        words,
        onYes = {
            asks = false
            viewModel.leave()
        },
        onNo = { asks = false },
        destructive = true,
    )
}

private const val LEAVE = "home_leave"

@Composable
private fun LeaveButton(
    control: AICareControlDto,
    ui: HomeSearchUi,
    online: Boolean,
    onLeave: () -> Unit,
) = DealFooter(
    null,
    why = DealWords.OFFLINE.takeIf { !online },
    second = DealAction(control.label, onLeave, enabled = online && !ui.working, busy = ui.working, tag = "homeSearch.leave"),
    secondEnds = true,
)

/** Whose it is, what is looked for, and what was found with its own price. No total, no limit, nothing about offers. */
@Composable
private fun HomeSearchBody(
    page: HomeSearchDto,
    routes: HomeSearchRoutes,
) {
    DealGroup {
        page.statusLine?.let { DealLabel(it.lowercase().replaceFirstChar { c -> c.uppercase() }, Modifier.testTag("homeSearch.status")) }
        page.line?.let { DealHeading(it, Modifier.testTag("homeSearch.line")) }
        page.sharedLine?.let { shared ->
            DealCard(shared, page.note, Modifier.testTag("homeSearch.shared"))
        }
    }
    if (page.found.isNotEmpty()) {
        DealGroup(Modifier.testTag("homeSearch.found")) {
            DealLabel("What fits")
            page.found.forEach { one -> Found(one) { routes.onThing(one.ref) } }
        }
    }
    if (page.lookingFor.isNotEmpty()) {
        DealGroup {
            DealLabel("What is looked for")
            DealRows(page.lookingFor, Modifier.testTag("homeSearch.lookingFor"))
        }
    }
}

@Composable
private fun Found(
    one: HomeFoundDto,
    onOpen: () -> Unit,
) = DealCard(
    one.title,
    listOfNotNull(one.priceLine, one.condition).joinToString(" · "),
    Modifier.testTag("homeSearch.found.${one.ref.id}"),
    onClick = onOpen,
) { AudienceLabel(one.audienceLine) }
