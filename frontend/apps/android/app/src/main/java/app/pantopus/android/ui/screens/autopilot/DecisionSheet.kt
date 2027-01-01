package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareTile
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.LocalHostedInTab
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.components.rememberWaitingSheet
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.root.HoldsNotices
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/*
 * The one sheet for every decision (docs/product/autopilot-v2/07-ui-design-spec.md, section 5), always in one order: what
 * it is, the exact words or picture when something is sent, two or three facts, one filled button that names the act and
 * the amount, one quiet second choice, and what happens if the person does nothing.
 */

/** A thing that is certain: the time, the total and card, who sees it, what can't be undone. */
data class DecisionFact(
    val icon: PantopusIcon,
    val title: String,
    val words: String? = null,
)

data class DecisionButton(
    val label: String,
    val key: String,
    /** At work: "Sending to Pier Kitchen…". */
    val busy: Boolean = false,
    val enabled: Boolean = true,
)

data class DecisionUi(
    val icon: PantopusIcon,
    val tone: CareTone,
    val title: String,
    val subtitle: String? = null,
    /** The exact words that go out. */
    val message: String? = null,
    /** Over [message], where it could be read as meant for the person themself: "Sam gets:". */
    val messageFrom: String? = null,
    /** A question over [choices], each its own way on: "Was something wrong?". */
    val question: String? = null,
    val choices: List<DecisionButton> = emptyList(),
    val facts: List<DecisionFact> = emptyList(),
    /** What the person did about it already, above everything else: "You told them at 10:38 PM". */
    val alreadyDone: String? = null,
    /** Under the facts, small: "With tax. You can add a tip on the next page." */
    val smallPrint: String? = null,
    /** Good news in green: "You don't need to do anything." */
    val reassurance: String? = null,
    /** An amber note over a button that can't be pressed: "You're offline, so you can't order right now." */
    val warning: DecisionFact? = null,
    /** "Yes, do it"; null where there is nothing to agree to. */
    val primary: DecisionButton? = null,
    /** What the first button also does, right below it: "The table at 10:00 AM goes back when you ask." */
    val underPrimary: String? = null,
    /** An outlined button in the first one's place: an "OK", or a way to say something was wrong. */
    val outlined: DecisionButton? = null,
    /** One quiet second choice; two for a business, which can offer another time or say it can't. */
    val quiet: List<DecisionButton> = emptyList(),
    /** Under one another whatever they say just now: a label that changes while it works moves nothing. */
    val stacksQuiet: Boolean = false,
    /** What happens if the person does nothing. */
    val ifNothing: String? = null,
    /** A business decides in violet. */
    val business: Boolean = false,
) {
    /** Something it started is on its way. */
    val isBusy: Boolean get() = (listOfNotNull(primary, outlined) + quiet).any { it.busy }
}

/**
 * [ui] as a sheet from the bottom; at the largest text sizes a full page, where the facts, the price and "if you do
 * nothing" all stand before the button, so nobody reaches it without passing them.
 */
@Composable
@Suppress("LongParameterList")
fun DecisionSheet(
    ui: DecisionUi,
    onButton: (DecisionButton) -> Unit,
    onClose: () -> Unit,
    /** The picture of what is sent: a card's front and words. */
    picture: (@Composable () -> Unit)? = null,
    /** [picture] has a box to type in. */
    takesKeyboard: Boolean = false,
    /** After the buttons, for what may be long and never has to be read before them: stopping something waits for no list. */
    below: (@Composable () -> Unit)? = null,
) = CompositionLocalProvider(LocalHostedInTab provides (ui.business || LocalHostedInTab.current)) {
    HoldsNotices()
    if (largestText) {
        DecisionFullPage(ui.isBusy, onClose, takesKeyboard) { DecisionPage(ui, onButton, onClose, picture, below) }
    } else {
        DecisionBottomSheet(ui, onButton, onClose, picture, takesKeyboard, below)
    }
}

/** The app's own sheet, as tall as the screen and without corners or a handle: it reaches behind the clock and the bottom bar. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DecisionFullPage(
    busy: Boolean,
    onClose: () -> Unit,
    takesKeyboard: Boolean,
    content: @Composable () -> Unit,
) {
    val sheet = rememberWaitingSheet(busy = busy, onDismiss = onClose)
    ModalBottomSheet(
        onDismissRequest = sheet.onDismissRequest,
        sheetState = sheet.state,
        sheetMaxWidth = Dp.Unspecified,
        shape = RectangleShape,
        containerColor = PantopusColors.appSurface,
        dragHandle = null,
        modifier = if (takesKeyboard) Modifier.sheetKeyboardRules() else Modifier,
        contentWindowInsets = { WindowInsets(0, 0, 0, 0) },
    ) { content() }
}

/** So many frames in one place: it isn't moving any more, about a tenth of a second. */
private const val FRAMES_AT_REST = 6

@OptIn(ExperimentalMaterial3Api::class)
private suspend fun SheetState.comesToRest() {
    var place: Float? = null
    var still = 0
    while (still < FRAMES_AT_REST) {
        withFrameNanos {}
        val now = runCatching { requireOffset() }.getOrNull()
        still = if (now == place) still + 1 else 0
        place = now
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList")
private fun DecisionBottomSheet(
    ui: DecisionUi,
    onButton: (DecisionButton) -> Unit,
    onClose: () -> Unit,
    picture: (@Composable () -> Unit)?,
    takesKeyboard: Boolean,
    below: (@Composable () -> Unit)?,
) {
    val sheet = rememberWaitingSheet(busy = ui.isBusy, onDismiss = onClose)
    var cutOff by remember { mutableStateOf(false) }
    // It comes up to the place its height asks for. When what it was waiting for arrives just as it gets there, it is taller,
    // and it stopped where the shorter one ended, its buttons below the edge (one opening in four): it goes on to its place.
    // Only from where it lies still, and never when all of it shows: then somebody may be closing it.
    LaunchedEffect(cutOff) {
        if (!cutOff) return@LaunchedEffect
        sheet.state.comesToRest()
        sheet.state.show()
    }
    ModalBottomSheet(
        onDismissRequest = sheet.onDismissRequest,
        sheetState = sheet.state,
        containerColor = PantopusColors.appSurface,
        modifier = (if (takesKeyboard) Modifier.sheetKeyboardRules() else Modifier).testTag("decision.sheet"),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .onGloballyPositioned { cutOff = it.positionInRoot().y + it.size.height > it.findRootCoordinates().size.height }
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(horizontal = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            DecisionContent(ui, onButton, picture)
            below?.let { Column(Modifier.padding(bottom = 16.dp)) { it() } }
        }
    }
}

/** [ui] in a card of its own, among other things: in a conversation. */
@Composable
fun DecisionCard(
    ui: DecisionUi,
    onButton: (DecisionButton) -> Unit,
    modifier: Modifier = Modifier,
    /** What they choose first, over the button: a time, and until when. */
    extra: (@Composable () -> Unit)? = null,
) = CompositionLocalProvider(LocalHostedInTab provides (ui.business || LocalHostedInTab.current)) {
    CareCard(modifier.testTag("decision.card")) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            DecisionContent(ui, onButton, picture = null, extra = extra, stays = true)
        }
    }
}

@Composable
private fun ColumnScope.DecisionContent(
    ui: DecisionUi,
    onButton: (DecisionButton) -> Unit,
    picture: (@Composable () -> Unit)?,
    extra: (@Composable () -> Unit)? = null,
    /** It stays on the page after an answer: a screen reader says what became of it. */
    stays: Boolean = false,
) {
    AlreadyDone(ui)
    Row(
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        modifier = Modifier.semantics(mergeDescendants = true) { if (stays) liveRegion = LiveRegionMode.Polite },
    ) {
        if (!largestText) CareTile(ui.icon, ui.tone, size = 52.dp)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            DecisionTitle(ui)
            ui.subtitle?.let { Text(it, fontSize = 16.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary) }
        }
    }
    picture?.invoke()
    ui.message?.let { SentTo(ui.messageFrom, it) }
    DecisionQuestion(ui, onButton)
    DecisionFacts(ui)
    extra?.invoke()
    DecisionNotes(ui)
    Column(
        modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        DecisionButtons(ui, onButton)
        ui.ifNothing?.let { IfNothing(it, TextAlign.Center) }
    }
}

/** The largest text sizes: words before pictures, and the button last. */
@Composable
private fun DecisionPage(
    ui: DecisionUi,
    onButton: (DecisionButton) -> Unit,
    onClose: () -> Unit,
    picture: (@Composable () -> Unit)?,
    below: (@Composable () -> Unit)?,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appSurface)
                .statusBarsPadding()
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(start = 20.dp, end = 20.dp, bottom = 24.dp)
                .testTag("decision.page"),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Box(modifier = Modifier.fillMaxWidth()) {
            Box(
                modifier =
                    Modifier
                        .align(Alignment.CenterEnd)
                        .size(48.dp)
                        .clip(CircleShape)
                        .background(PantopusColors.appSurfaceSunken)
                        .clickable(role = Role.Button, onClick = onClose)
                        .testTag("decision.close"),
                contentAlignment = Alignment.Center,
            ) { PantopusIconImage(PantopusIcon.X, "Close", size = 22.dp, tint = PantopusColors.appText) }
        }
        AlreadyDone(ui)
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            DecisionTitle(ui)
            ui.subtitle?.let { Text(it, fontSize = 17.sp, lineHeight = 22.sp, color = PantopusColors.appTextSecondary) }
        }
        picture?.invoke()
        ui.message?.let { SentTo(ui.messageFrom, it) }
        DecisionQuestion(ui, onButton)
        DecisionFacts(ui)
        DecisionNotes(ui)
        ui.ifNothing?.let { IfNothing(it, TextAlign.Start) }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            DecisionButtons(ui, onButton)
        }
        below?.invoke()
    }
}

@Composable
private fun DecisionTitle(ui: DecisionUi) =
    Text(
        ui.title,
        fontSize = 22.sp,
        lineHeight = 28.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.4).sp,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() }.testTag("decision.title"),
    )

@Composable
private fun SentTo(
    label: String?,
    words: String,
) = Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    label?.let { Text(it, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary) }
    SentWords(words)
}

/** Exactly what the other person reads. */
@Composable
internal fun SentWords(words: String) =
    Text(
        words,
        fontSize = 16.sp,
        lineHeight = 24.sp,
        color = PantopusColors.appText,
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(PantopusColors.appSurfaceSunken)
                .padding(16.dp)
                .testTag("decision.message"),
    )

@Composable
private fun DecisionQuestion(
    ui: DecisionUi,
    onButton: (DecisionButton) -> Unit,
) {
    ui.question?.let {
        Text(it, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
    }
    if (ui.choices.isEmpty()) return
    CareCard {
        ui.choices.forEachIndexed { index, choice ->
            if (index > 0) CareRowDivider(startsAtWords = false)
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) { onButton(choice) }
                        .heightIn(min = 50.dp)
                        .padding(horizontal = 16.dp, vertical = 10.dp)
                        .testTag("decision.${choice.key}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    choice.label,
                    fontSize = 16.sp,
                    lineHeight = 21.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    modifier = Modifier.weight(1f),
                )
                PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
            }
        }
    }
}

@Composable
private fun DecisionFacts(ui: DecisionUi) {
    if (ui.facts.isEmpty() && ui.smallPrint == null) return
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        ui.facts.forEach { fact -> FactRow(fact) }
        ui.smallPrint?.let { Text(it, fontSize = 13.sp, lineHeight = 18.sp, color = PantopusColors.appTextSecondary) }
    }
}

@Composable
private fun AlreadyDone(ui: DecisionUi) {
    ui.alreadyDone?.let { FactRow(DecisionFact(PantopusIcon.Check, it), Modifier.testTag("decision.alreadyDone")) }
}

@Composable
fun FactRow(
    fact: DecisionFact,
    modifier: Modifier = Modifier,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = modifier.semantics(mergeDescendants = true) {}) {
        if (!largestText) {
            PantopusIconImage(
                fact.icon,
                null,
                modifier = Modifier.padding(top = 2.dp),
                size = 19.dp,
                strokeWidth = 2f,
                tint = PantopusColors.appTextSecondary,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(fact.title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            fact.words?.let { Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary) }
        }
    }
}

@Composable
private fun DecisionNotes(ui: DecisionUi) {
    ui.reassurance?.let {
        val shape = RoundedCornerShape(16.dp)
        Text(
            it,
            fontSize = 16.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(shape)
                    .background(PantopusColors.successBg)
                    .border(1.dp, PantopusColors.successLight, shape)
                    .padding(16.dp),
        )
    }
    ui.warning?.let { WarningNote(it) }
}

/** What stands in the way, in amber, with a sign as well as a color. */
@Composable
fun WarningNote(
    fact: DecisionFact,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.warmAmberSoft)
                .border(1.dp, PantopusColors.warmAmberBorder, shape)
                .padding(horizontal = 14.dp, vertical = 12.dp)
                .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        PantopusIconImage(fact.icon, null, size = 19.dp, strokeWidth = 2f, tint = PantopusColors.warning)
        Text(
            fact.title,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.warning,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun DecisionButtons(
    ui: DecisionUi,
    onButton: (DecisionButton) -> Unit,
) {
    ui.primary?.let { button ->
        CareButton(
            button.label,
            { onButton(button) },
            Modifier.fillMaxWidth().testTag("decision.${button.key}"),
            kind = CareButtonKind.Filled,
            enabled = button.enabled,
            busy = button.busy,
        )
    }
    ui.underPrimary?.let { IfNothing(it, if (largestText) TextAlign.Start else TextAlign.Center) }
    ui.outlined?.let { button ->
        CareButton(
            button.label,
            { onButton(button) },
            Modifier.fillMaxWidth().testTag("decision.${button.key}"),
            kind = CareButtonKind.Outlined,
            enabled = button.enabled,
        )
    }
    val besides = !ui.stacksQuiet && ui.quiet.none { it.label.length > HALF_WIDTH_LABEL }
    if (ui.quiet.size > 1 && !largestText && besides) {
        Row(modifier = Modifier.fillMaxWidth()) {
            ui.quiet.forEach { button -> QuietChoice(button, onButton, Modifier.weight(1f)) }
        }
    } else {
        ui.quiet.forEach { button -> QuietChoice(button, onButton, Modifier.fillMaxWidth()) }
    }
}

/** Longer than this, a label breaks in half a phone's width. */
private const val HALF_WIDTH_LABEL = 20

/** The second choice: words alone, never as loud as the first. */
@Composable
fun QuietChoice(
    button: DecisionButton,
    onButton: (DecisionButton) -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .clip(RoundedCornerShape(14.dp))
                .clickable(enabled = button.enabled, role = Role.Button) { onButton(button) }
                .heightIn(min = 48.dp)
                .padding(horizontal = 8.dp, vertical = 8.dp)
                .testTag("decision.${button.key}"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            button.label,
            fontSize = 16.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (button.enabled) PantopusColors.appTextSecondary else PantopusColors.appTextMuted,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun IfNothing(
    words: String,
    align: TextAlign,
) = Text(
    words,
    fontSize = 14.sp,
    lineHeight = 19.sp,
    color = PantopusColors.appTextSecondary,
    textAlign = align,
    modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp).testTag("decision.ifNothing"),
)
