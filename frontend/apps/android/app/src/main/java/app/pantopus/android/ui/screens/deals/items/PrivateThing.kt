@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.ui.screens.deals.AudienceLabel
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * What the owner of a private match confirmed about it, for whoever may see it (docs/product/deal-agent/08-private-matches-contract.md,
 * section 6). Null while the switch is off, for something rented out or lent, and while it can't be read: its page is today's then.
 */
@HiltViewModel
class PrivateThingViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val switches: DealSwitches,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val thing = saved.thing()
        val on: StateFlow<Boolean> = switches.privateOn
        private val _block = MutableStateFlow<ItemBlockDto?>(null)
        val block: StateFlow<ItemBlockDto?> = _block.asStateFlow()

        fun load() {
            if (!switches.privateOn.value) return
            viewModelScope.launch { (items.item(thing) as? NetworkResult.Success)?.let { _block.value = it.data } }
        }
    }

/** Under an answer about a private match, in place of what a listing says there. */
internal const val PRIVATE_SEES = "Only people it fits will see your answer. It stays a private match."

/** The ways from a private match's page to what the deal agent adds to it. */
class PrivateThingRoutes(
    val onQuestion: (key: String) -> Unit,
    val onChangeFacts: () -> Unit,
    val sell: SellRoutes,
)

/** Whether this page has what the deal agent adds to a private match. */
@Composable
internal fun privateThingsOn(viewModel: PrivateThingViewModel = hiltViewModel()): Boolean = viewModel.on.collectAsStateWithLifecycle().value

/** "Private match", over its title. */
@Composable
internal fun PrivateThingLabel(viewModel: PrivateThingViewModel = hiltViewModel()) {
    val on by viewModel.on.collectAsStateWithLifecycle()
    val block by viewModel.block.collectAsStateWithLifecycle()
    if (on && block != null) AudienceLabel("Private match", Modifier.testTag("private.label"))
}

/** Over the page, for its owner: what somebody wants to know. How many isn't said. */
@Composable
internal fun PrivateThingNotice(
    routes: PrivateThingRoutes?,
    viewModel: PrivateThingViewModel = hiltViewModel(),
) {
    val on by viewModel.on.collectAsStateWithLifecycle()
    if (on && routes != null) WaitingQuestions(routes.onQuestion)
}

/** Under its description (43): the facts where a listing has them, what isn't said, and for its owner the ways to change it. */
@Composable
internal fun PrivateThingParts(
    routes: PrivateThingRoutes?,
    own: Boolean,
    /** Nothing is booked yet: once it is, what was confirmed stays as it is. */
    changeable: Boolean,
    /** Something about it changed while an offer was written: what was confirmed is read again with it. */
    changed: Any?,
    viewModel: PrivateThingViewModel = hiltViewModel(),
) {
    val on by viewModel.on.collectAsStateWithLifecycle()
    val block by viewModel.block.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    LaunchedEffect(changed) { if (changed != null) viewModel.load() }
    val item = block
    if (!on || routes == null || item == null) return
    Column(Modifier.testTag("private.parts"), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        PrivateFacts(item, own)
        when {
            !own -> ItemAskPart(item)
            changeable -> OwnerParts(item, routes)
        }
    }
}

@Composable
private fun PrivateFacts(
    item: ItemBlockDto,
    own: Boolean,
) {
    if (item.facts.isEmpty()) return
    DealGroup(Modifier.testTag("private.facts")) {
        DealLabel(if (own) "What you confirmed" else "Confirmed details")
        item.facts.forEach { TickRow(it.text) }
        item.factsNote?.let { DealNote(it) }
    }
}

@Composable
private fun OwnerParts(
    item: ItemBlockDto,
    routes: PrivateThingRoutes,
) {
    DealGroup(Modifier.testTag("private.owner")) {
        DealLabel("Unanswered questions".takeIf { item.missing.isNotEmpty() } ?: "Its facts")
        DealRowsCard(
            rows =
                buildList<@Composable () -> Unit> {
                    item.missing.forEach { one ->
                        add {
                            val tag = Modifier.testTag("private.add.${one.key}")
                            DealRow(one.label, "Add it", tag, onClick = routes.onChangeFacts, does = one.question)
                        }
                    }
                    val change = if (item.facts.isEmpty()) "Say what you know about it" else "Change facts"
                    add { DealRow(change, "", Modifier.testTag("private.change"), onClick = routes.onChangeFacts) }
                },
        )
    }
    SellCardHere(routes.sell)
}
