@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.AskedDto
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.data.api.models.deals.MissingFactDto
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.deals.standing
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealWords
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The most that can be asked at once. */
private const val MOST = 6

data class ItemAskUi(
    val ticked: Set<String> = emptySet(),
    /** What the answers said, until the listing is read again. */
    val told: Map<String, AskedDto> = emptyMap(),
    val working: Boolean = false,
    val problem: String? = null,
)

/** What a buyer asks about a listing: ticked and asked once, and the seller gets one notice for each, however many ask. */
@HiltViewModel
class ItemAskViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        internal val thing: ThingRefDto = saved.thing()
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(ItemAskUi(ticked = saved.get<ArrayList<String>>(TICKED).orEmpty().toSet()))
        val ui: StateFlow<ItemAskUi> = _ui.asStateFlow()

        fun tick(key: String) {
            val now = _ui.value.ticked
            setTicked(if (key in now) now - key else now + key)
        }

        private fun setTicked(keys: Set<String>) {
            saved[TICKED] = ArrayList(keys)
            _ui.update { it.copy(ticked = keys, problem = null) }
        }

        fun ask() {
            val keys = _ui.value.ticked.toList()
            if (keys.isEmpty() || _ui.value.working) return
            _ui.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                when (val answer = items.ask(thing, keys)) {
                    is NetworkResult.Success -> heard(answer.data)
                    is NetworkResult.Failure -> {
                        // Only the answer may have been lost: the listing as it is now says whether they were asked.
                        val now = (items.item(thing) as? NetworkResult.Success)?.data?.missing.orEmpty().filter { it.key in keys }
                        if (answer.error.isUnheard && now.isNotEmpty() && now.all { it.asked != null }) {
                            heard(now.map { AskedDto(it.key, it.asked.orEmpty(), it.heard.orEmpty()) })
                        } else {
                            val words = answer.error.standing ?: if (answer.error.isUnheard) DealWords.UNHEARD else DealWords.NOT_SENT
                            _ui.update { it.copy(working = false, problem = words) }
                        }
                    }
                }
            }
        }

        private fun heard(answers: List<AskedDto>) {
            setTicked(emptySet())
            _ui.update { it.copy(working = false, told = it.told + answers.associateBy(AskedDto::key)) }
        }

        companion object {
            private const val TICKED = "itemAsk.ticked"
        }
    }

/** "Unanswered questions" for a buyer (29A): nothing is ticked at first, and an answer stands in place of its question. */
@Composable
internal fun ItemAskPart(
    item: ItemBlockDto,
    viewModel: ItemAskViewModel = hiltViewModel(),
) {
    if (!item.hasQuestions) return
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val whose = viewModel.thing.whose
    val ticked = item.missing.map { it.key }.filter { it in ui.ticked }
    DealGroup(Modifier.testTag("item.ask")) {
        DealLabel("Unanswered questions")
        item.missing.forEach { one ->
            val state = ui.told[one.key]?.state ?: one.asked
            if (state == null) {
                DealChoice(
                    one.question,
                    null,
                    chosen = one.key in ticked,
                    onChoose = { viewModel.tick(one.key) },
                    modifier = Modifier.testTag("item.ask.${one.key}"),
                    kind = ChoiceKind.Toggle,
                    enabled = item.canAsk && !ui.working && (one.key in ticked || ticked.size < MOST),
                )
            } else {
                Answered(one, state, ui.told[one.key]?.line ?: one.heard, whose)
            }
        }
        ui.problem?.let { DealSaid(it, Modifier.testTag("item.ask.problem")) }
        if (item.canAsk && item.missing.any { (ui.told[it.key]?.state ?: it.asked) == null }) {
            AskButton(ticked.size, online, ui.working, whose, viewModel::ask)
            if (viewModel.thing.isPrivate) DealNote("They read the question, never who asked.")
        }
    }
}

@Composable
private fun AskButton(
    count: Int,
    online: Boolean,
    working: Boolean,
    whose: String,
    onAsk: () -> Unit,
) {
    if (!online) DealSaid(DealWords.OFFLINE)
    CareButton(
        if (count > 1) "Ask the $whose ${DealWords.number(count)} things" else "Ask the $whose",
        onAsk,
        Modifier.fillMaxWidth().testTag("item.ask.send"),
        kind = CareButtonKind.Outlined,
        enabled = online && count > 0,
        busy = working,
    )
}

/** Something can be asked, or was. */
private val ItemBlockDto.hasQuestions: Boolean get() = missing.any { canAsk || it.asked != null }

@Composable
private fun Answered(
    one: MissingFactDto,
    state: String,
    line: String?,
    whose: String,
) {
    val tag = Modifier.testTag("item.asked.${one.key}")
    when (state) {
        MissingFactDto.ASKED -> DealCard(one.question, "Asked. You’ll hear when the $whose answers.", tag, live = true)
        MissingFactDto.UNSURE -> DealCard(one.question, line?.ifBlank { null } ?: "The $whose isn’t sure.", tag)
        MissingFactDto.ANSWERED ->
            DealCard(
                line?.ifBlank { null } ?: one.question,
                if (whose == "owner") "The owner told only you this." else "The seller told you this. It isn’t on the listing.",
                tag,
            )
        else -> DealCard(line?.ifBlank { null } ?: one.question, null, tag)
    }
}
