@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.FactListDto
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.dispatch.GoodsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.settings.rules.CarePage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class ChangeFactsUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val title: String = "",
    /** The thing as it was read, and what the form says now. */
    val was: ItemBlockDto? = null,
    val draft: ItemDraft = ItemDraft(),
    val list: FactListDto? = null,
    val asking: Boolean = false,
    val working: Boolean = false,
    val problem: String? = null,
    val done: Boolean = false,
) {
    override fun toString(): String = "ChangeFactsUi"
}

/** What the owner of a private match confirmed, changed (44B). What a correction ends is read before anything is saved. */
@HiltViewModel
class ChangeFactsViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val goods: GoodsRepository,
        private val switches: DealSwitches,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val thing = saved.thing()
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(ChangeFactsUi())
        val ui: StateFlow<ChangeFactsUi> = _ui.asStateFlow()

        /** What the thing is filed under and called: the list of questions hangs on it. */
        private var category = ""
        private var words = ""

        init {
            load()
        }

        fun load() {
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch {
                val specs = (goods.item(thing.id) as? NetworkResult.Success)?.data?.scope?.itemSpecs
                val block = (items.item(thing) as? NetworkResult.Success)?.data
                category = specs?.category.orEmpty()
                words = listOfNotNull(specs?.title, specs?.description).joinToString("\n")
                val draft = ItemDraft.fromJson(saved[DRAFT]) ?: block?.let(ItemDraft::of)
                val list = draft?.let { listFor(it.kind) }
                if (block == null || draft == null || list == null) {
                    if (block == null) switches.refresh()
                    _ui.update { it.copy(loading = false, failed = true) }
                    return@launch
                }
                _ui.update { it.copy(loading = false, title = specs?.title.orEmpty(), was = block, draft = draft, list = list) }
            }
        }

        private suspend fun listFor(kind: String?): FactListDto? = (items.factList(category, kind, words) as? NetworkResult.Success)?.data

        fun change(draft: ItemDraft) {
            val kindChanged = draft.kind != _ui.value.draft.kind
            saved[DRAFT] = draft.toJson()
            _ui.update { it.copy(draft = draft, problem = null) }
            if (!kindChanged) return
            // Another kind has another list of questions.
            viewModelScope.launch {
                val list = listFor(draft.kind)
                if (_ui.value.draft.kind == draft.kind) _ui.update { it.copy(list = list ?: it.list) }
            }
        }

        private fun changed(): ItemChange? {
            val now = _ui.value
            val was = now.was ?: return null
            return now.draft.changeFrom(ItemDraft.of(was), now.list, free = false)
        }

        /** With an offer on it, a correction can end it: that is asked once more. */
        fun save() {
            val now = _ui.value
            if (now.working || now.was == null || !now.draft.factsRight(now.list)) return
            when {
                changed()?.item == null -> _ui.update { it.copy(done = true) }
                now.was.endsLine.isNullOrBlank() -> send()
                else -> _ui.update { it.copy(asking = true) }
            }
        }

        fun dontAsk() = _ui.update { it.copy(asking = false) }

        fun send() {
            val body = changed()?.item ?: return
            if (_ui.value.working) return
            _ui.update { it.copy(asking = false, working = true, problem = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    when (val answer = items.saveItem(thing, body)) {
                        is NetworkResult.Success -> {
                            saved.remove<String>(DRAFT)
                            _ui.update { it.copy(working = false, was = answer.data, done = true) }
                        }
                        is NetworkResult.Failure -> {
                            _ui.update {
                                it.copy(working = false, problem = if (answer.error.isUnheard) DealWords.UNHEARD else answer.error.message)
                            }
                            // It says something else now: that is what the form shows, and the change is made again.
                            if (answer.error.dealCode == CHANGED_MEANWHILE) {
                                saved.remove<String>(DRAFT)
                                load()
                            }
                        }
                    }
                }
            }
        }

        private companion object {
            const val DRAFT = "changeFacts.draft"
            const val CHANGED_MEANWHILE = "ITEM_CHANGED"
        }
    }

@Composable
fun ChangeFactsScreen(
    onBack: () -> Unit,
    viewModel: ChangeFactsViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(ui.done) { if (ui.done) onBack() }
    CarePage(title = "Change facts", onBack = onBack, modifier = Modifier.testTag("changeFacts.page")) {
        when {
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            ui.was == null -> CareRowsPlaceholder(rows = 5)
            // Not every kind of thing has questions of its own.
            ui.list?.kinds.isNullOrEmpty() ->
                DealCard(
                    "There’s nothing to confirm for this kind of thing",
                    "People read what you wrote about it, and can ask.",
                    Modifier.testTag("changeFacts.none"),
                )
            else -> {
                if (ui.title.isNotBlank()) DealNote(ui.title)
                FactFields(ui.list, ui.draft, viewModel::change, sees = PRIVATE_SEES)
                ui.was?.endsLine?.takeIf { it.isNotBlank() }?.let {
                    DealCard(
                        it,
                        "Something new that is no drawback only adds to it. Nothing ends.",
                        Modifier.testTag("changeFacts.ends"),
                        tone = DealTone.Warn,
                    )
                }
                ui.problem?.let { DealSaid(it, Modifier.testTag("changeFacts.problem")) }
                DealButtons(
                    DealAction(
                        "Save",
                        viewModel::save,
                        enabled = online && ui.draft.factsRight(ui.list),
                        busy = ui.working,
                        tag = "changeFacts.save",
                    ),
                    quiet = DealAction("Cancel", onBack, enabled = !ui.working, tag = "changeFacts.cancel"),
                    why = DealWords.OFFLINE.takeIf { !online },
                )
            }
        }
    }
    if (ui.asking) {
        Question(
            "Save this change?",
            ui.was?.endsLine.orEmpty(),
            "Save",
            "Not yet",
        ).Dialog(viewModel::send, viewModel::dontAsk, ends = true)
    }
}
