@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.ItemTalkDto
import app.pantopus.android.data.api.models.deals.ItemTalkItemDto
import app.pantopus.android.data.api.models.deals.ItemTalkMoneyDto
import app.pantopus.android.data.api.models.deals.ItemTalkOfferDto
import app.pantopus.android.data.api.models.deals.ItemTalkStepDto
import app.pantopus.android.data.api.models.deals.TalkControlDto
import app.pantopus.android.data.api.models.deals.TalkOfferDto
import app.pantopus.android.data.api.models.deals.TalkStepDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.screens.deals.compare.BidPerson
import app.pantopus.android.ui.screens.deals.talk.OfferCard
import app.pantopus.android.ui.screens.deals.talk.SmallButton
import app.pantopus.android.ui.screens.deals.talk.StepCard
import app.pantopus.android.ui.screens.deals.talk.TalkViewModel
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors

/** The ways from a discussion about an item. */
class ItemTalkRoutes(
    val onBack: () -> Unit,
    val onListing: () -> Unit,
    /** The seller's list of offers. */
    val onOffers: () -> Unit,
    val onProfile: (handle: String) -> Unit,
    val onDeal: (dealId: String) -> Unit,
)

/** One offer about an item, whole: who, what changed, the price, how and when, who loads. A yes only ever stands under all of this. */
@Composable
internal fun ItemOfferCard(
    by: String,
    offer: ItemTalkOfferDto,
    modifier: Modifier = Modifier,
    automatic: Boolean = false,
    whenLine: String? = null,
    why: List<String> = emptyList(),
    leaves: String? = null,
) = OfferCard(by, offer.asOffer(), modifier, automatic, whenLine, why = why, leaves = leaves) {
    offer.rows.forEach {
        CareRowDivider(startsAtWords = false)
        DealRow(it.label, it.value, strong = it.strong)
    }
}

private fun ItemTalkOfferDto.asOffer() = TalkOfferDto(priceLine = priceLine, timeLine = timeLine, changes = changes)

private fun ItemTalkStepDto.asStep() =
    TalkStepDto(
        revision = revision,
        kind = kind,
        mine = mine,
        by = by,
        automatic = automatic,
        whenLine = whenLine,
        title = title,
        offer = offer?.asOffer(),
    )

/** What an offer comes to for whoever reads it: their own numbers, which the other person never gets. */
@Composable
internal fun ItemMoney(money: ItemTalkMoneyDto) =
    DealGroup(Modifier.testTag("talk.money")) {
        DealLabel(DealWords.ONLY_YOU)
        DealRows(money.rows)
        money.line?.takeIf { it.isNotBlank() }?.let {
            DealCard(it, null, Modifier.testTag("talk.moneyLine"), tone = if (money.tone == "warn") DealTone.Warn else DealTone.Info)
        }
        money.warnings.forEach { warning ->
            DealCard(
                warning.title ?: warning.line,
                warning.line.takeIf { warning.title != null },
                Modifier.testTag("talk.warning.${warning.kind}"),
                tone = DealTone.Warn,
            )
        }
    }

/** The way to a discussion: with whom, what is on the table and where it stands. */
@Composable
internal fun ItemTalkLink(
    item: ItemTalkItemDto,
    /** With whom, where the page isn't about them already. */
    named: Boolean,
    onOpen: () -> Unit,
) = DealCard(
    if (named) item.with.name else "The discussion",
    listOfNotNull(item.line, item.statusLine).filter { it.isNotBlank() }.joinToString(" · "),
    Modifier.testTag("talk.item.${item.id}"),
    onClick = onOpen,
) { DealBadge(item.badge) }

@Composable
fun ItemTalkScreen(
    routes: ItemTalkRoutes,
    viewModel: ItemTalkViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val talk = ui.talk
    val scroll = rememberScrollState()
    var asksKind by rememberSaveable { mutableStateOf<String?>(null) }
    var asksOn by rememberSaveable { mutableIntStateOf(0) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.follow() }
    DisposableEffect(Unit) { onDispose { viewModel.unfollow() } }
    // What a step came to stands at the top.
    LaunchedEffect(ui.notice, ui.steps) { if (ui.notice != null || ui.steps > 0) scroll.animateScrollTo(0) }
    val press: (TalkControlDto) -> Unit = { control ->
        if (control.confirm != null || control.kind == ItemTalkViewModel.ACCEPT) {
            asksKind = control.kind
            asksOn = talk?.revision ?: 0
        } else {
            viewModel.press(control)
        }
    }
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val controller = remember { ToastController() }
    LaunchedEffect(toast) {
        toast?.let {
            controller.show(it)
            viewModel.toastShown()
        }
    }
    Box(modifier = Modifier.fillMaxSize()) {
        CarePage(
            title = talk?.title?.ifBlank { null } ?: "The discussion",
            onBack = routes.onBack,
            modifier = Modifier.testTag("talk.page"),
            pull = rememberCarePull(ui.loading, viewModel::retry),
            scroll = scroll,
        ) {
            when {
                talk != null -> ItemTalkBody(talk, ui, online, routes, press)
                ui.gone ->
                    DealCard(
                        "This isn’t here any more.",
                        "It has ended, or it’s between other people.",
                        Modifier.testTag("talk.gone"),
                        onClick = routes.onListing,
                    )
                ui.failed -> DealCouldntLoad(viewModel::retry, busy = ui.loading)
                else -> CareRowsPlaceholder(rows = 4)
            }
        }
        ToastHost(controller = controller, modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp))
    }
    AskedFirst(talk?.takeIf { it.revision == asksOn }, asksKind, onYes = viewModel::press) { asksKind = null }
    ItemTermsSheet(viewModel.writer, online)
}

/** The question before a step that promises or ends something. */
@Composable
private fun AskedFirst(
    talk: ItemTalkDto?,
    kind: String?,
    onYes: (TalkControlDto) -> Unit,
    onClose: () -> Unit,
) {
    val control = talk?.controls?.firstOrNull { it.kind == kind } ?: return
    val words = control.confirm
    val yes = {
        onClose()
        onYes(control)
    }
    if (words != null) {
        CareQuestion(words, onYes = yes, onNo = onClose, destructive = control.style == "destructive")
    } else {
        val name = talk.with.firstName
        // "Accept $385 offer" is asked as "Accept Jamie’s $385 offer?"
        Question(
            control.label.replaceFirst("Accept ", "Accept $name’s ") + "?",
            "Anyone else who made an offer is told. $name still has to pay.",
            "Accept",
        )
            .Dialog(yes, onClose)
    }
}

@Composable
private fun ItemTalkBody(
    talk: ItemTalkDto,
    ui: ItemTalkUi,
    online: Boolean,
    routes: ItemTalkRoutes,
    press: (TalkControlDto) -> Unit,
) {
    DealGroup {
        BidPerson(talk.with, onClick = talk.with.handle?.let { handle -> { routes.onProfile(handle) } }, large = true)
        Column(
            modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("talk.status"),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            DealBadge(talk.badge, Modifier.padding(bottom = 3.dp))
            Text(
                talk.status.line,
                fontSize = 16.sp,
                lineHeight = 22.sp,
                color = PantopusColors.appText,
                modifier = Modifier.padding(horizontal = 2.dp),
            )
        }
        talk.timeZone.otherClockName()?.let { DealNote("Times are where it is: $it.") }
        ui.notice?.let { DealCard(it, null, Modifier.testTag("talk.notice"), tone = DealTone.Warn, live = true) }
    }
    ItemTalkSteps(talk)
    talk.money?.let { ItemMoney(it) }
    ItemTalkNotes(talk, ui, routes)
    ItemTalkButtons(talk, ui, online, routes, press)
    if (!talk.isLive) {
        CareButton(
            if (talk.isSeller) "See your offers" else "See the listing",
            if (talk.isSeller) routes.onOffers else routes.onListing,
            Modifier.fillMaxWidth().testTag("talk.back"),
            kind = CareButtonKind.Outlined,
        )
    }
}

/** Two earlier steps show as they are; three or more fold into one row, which opens in its place. */
private const val FOLD_FROM = 3

@Composable
private fun ItemTalkSteps(talk: ItemTalkDto) {
    var all by rememberSaveable { mutableStateOf(false) }
    val table = talk.table
    val at = table?.revision ?: Int.MAX_VALUE
    val why = { revision: Int -> talk.agent?.why.orEmpty().filter { it.revision == revision }.map { it.line } }
    val earlier = talk.steps.filter { it.revision < at }
    DealGroup {
        if (earlier.size >= FOLD_FROM) {
            DealCard(
                if (all) "Hide the earlier steps" else "${earlier.size} earlier steps",
                null,
                Modifier.testTag("talk.earlier"),
                onClick = { all = !all },
            )
        }
        if (earlier.size < FOLD_FROM || all) earlier.forEach { StepCard(it.asStep(), why(it.revision)) }
        table?.offer?.let { offer ->
            ItemOfferCard(
                table.by,
                offer,
                Modifier.testTag("talk.table"),
                table.automatic,
                table.whenLine,
                why(table.revision),
                leaves = talk.money?.rows?.receives,
            )
        }
        talk.steps.filter { it.revision > at }.forEach { StepCard(it.asStep(), why(it.revision)) }
    }
}

@Composable
private fun ItemTalkNotes(
    talk: ItemTalkDto,
    ui: ItemTalkUi,
    routes: ItemTalkRoutes,
) = DealGroup {
    val agent = talk.agent
    val loose = agent?.why.orEmpty().filter { reason -> talk.steps.none { it.revision == reason.revision } }
    if (talk.money == null && (agent?.line != null || loose.isNotEmpty())) DealLabel(DealWords.ONLY_YOU)
    loose.forEach { DealNote(it.line) }
    agent?.line?.let { line ->
        if (ui.dealsOn) {
            DealNoteAction(line, "Your instructions", { routes.onDeal(agent.dealId) }, Modifier.testTag("talk.agent"))
        } else {
            DealNote(line, Modifier.testTag("talk.agent"))
        }
    }
    talk.turns.line?.let { DealNote(it, Modifier.testTag("talk.turns")) }
    // Read before the offer goes out: it says exactly what stands above.
    talk.send?.review?.note?.let { DealNote(it, Modifier.testTag("talk.review")) }
    talk.note?.let { DealNote(it, Modifier.testTag("talk.note")) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ItemTalkButtons(
    talk: ItemTalkDto,
    ui: ItemTalkUi,
    online: Boolean,
    routes: ItemTalkRoutes,
    press: (TalkControlDto) -> Unit,
) {
    val known = talk.controls.filter { it.isKnownIn(talk) }
    if (known.isEmpty()) return
    val main = known.firstOrNull { it.style == "filled" }
    val (wide, small) = known.filterNot { it == main }.partition { it.kind == TalkViewModel.EDIT }
    val can = { control: TalkControlDto -> control.enabled && ui.isFree && online }
    DealGroup(Modifier.testTag("talk.controls")) {
        if (!online) DealCard(DealWords.OFFLINE, null, Modifier.testTag("talk.offline"), tone = DealTone.Warn, live = true)
        main?.let { control ->
            CareButton(
                control.label,
                { press(control) },
                Modifier.fillMaxWidth().testTag("talk.control.${control.kind}"),
                kind = CareButtonKind.Filled,
                enabled = can(control),
                busy = ui.busy == control.kind,
            )
            control.why?.takeIf { !control.enabled }?.let { DealProblem(it, Modifier.testTag("talk.whyNot")) }
            if (!control.enabled && !talk.isSeller) CareTextAction("See the listing", routes.onListing)
        }
        wide.forEach { control ->
            CareButton(
                control.label,
                { press(control) },
                Modifier.fillMaxWidth().testTag("talk.control.${control.kind}"),
                kind = CareButtonKind.Outlined,
                enabled = can(control),
            )
        }
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterHorizontally),
        ) { small.forEach { control -> SmallButton(control, can(control)) { press(control) } } }
    }
}

/** Without the whole offer in sight there is nothing to say yes to: only the way out is left. */
private fun TalkControlDto.isKnownIn(talk: ItemTalkDto): Boolean =
    kind in ItemTalkViewModel.KNOWN &&
        (kind == TalkViewModel.PASS || talk.table != null) &&
        (kind != ItemTalkViewModel.SEND_OFFER || talk.send != null)
