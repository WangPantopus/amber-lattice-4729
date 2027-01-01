@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import app.pantopus.android.ui.components.CutoutBand
import app.pantopus.android.ui.screens.mailbox.cards.CardButton
import app.pantopus.android.ui.screens.mailbox.cards.CardButtonKind
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasToday
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

/** The most the sheet takes of a wide screen, and what is written in its middle. */
internal val SHEET_WIDEST = 1000.dp
private val SHEET_MIDDLE = 560.dp
private const val LONGEST_SEARCH = 80
private const val STOPPED_TYPING_MS = 1_500L

/**
 * "Send a card": the sheet the founder picked on December 23, 2026 (docs/product/card-sheet-2026-12-23), the same as
 * pantopus.com/cards and the iPhone. A box that understands what is typed, then real cards and a stamp for every other
 * occasion ([CardSheetPlaces]). A tap opens that card: Christmas in the app's own screens, every other on its page
 * ([CardPageScreen]). It asks for no fingerprint: nothing here is anyone's mail.
 */
@Composable
fun CardSheetScreen(
    onOpen: (CardSheetKind, CardGoing) -> Unit,
    /** "Cards you made here". */
    onMade: () -> Unit,
    onBack: () -> Unit,
    viewModel: CardSheetViewModel = hiltViewModel(),
) {
    val search by viewModel.search.collectAsStateWithLifecycle()
    val failed by viewModel.failed.collectAsStateWithLifecycle()
    val made by viewModel.made.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.load() }
    CreamToTheTop()
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.cardDesk).imePadding().testTag("cardSheet")) {
        SheetHeader("Send a card", onBack)
        val now = search
        when {
            now != null -> SheetPage(now, made, onOpen, onMade, viewModel::wanted)
            failed ->
                Column(
                    modifier = Modifier.fillMaxWidth().padding(Spacing.s6),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    Text(
                        "Couldn’t get the cards. Check your connection and try again.",
                        fontSize = 15.sp,
                        lineHeight = 21.sp,
                        textAlign = TextAlign.Center,
                        color = PantopusColors.cardTextBody,
                    )
                    CardButton("Try again", onClick = viewModel::load, kind = CardButtonKind.Paper, fill = false)
                }
            else ->
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = PantopusColors.cardWax)
                }
        }
    }
}

/** The sheet's cream goes on behind the status bar while it shows: no white strip over it. */
@Composable
private fun CreamToTheTop() {
    DisposableEffect(Unit) {
        CutoutBand.color = PantopusColors.cardDesk
        onDispose { if (CutoutBand.color == PantopusColors.cardDesk) CutoutBand.color = null }
    }
}

@Composable
private fun SheetHeader(
    title: String,
    onBack: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = Spacing.s1, end = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack, modifier = Modifier.testTag("cardSheetBack")) {
            PantopusIconImage(PantopusIcon.ChevronLeft, contentDescription = "Back", size = 24.dp, tint = PantopusColors.cardTextStrong)
        }
        Text(
            title,
            fontSize = 18.sp,
            lineHeight = 24.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.cardTextStrong,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
    }
}

@Composable
private fun SheetPage(
    search: CardSheetSearch,
    made: Int,
    onOpen: (CardSheetKind, CardGoing) -> Unit,
    onMade: () -> Unit,
    onWanted: (String) -> Unit,
) {
    val sheet = search.sheet
    val today = ChristmasToday.date().toString()
    var typed by rememberSaveable { mutableStateOf("") }
    val found = remember(search, typed, today) { search.find(typed, today) }
    val focus = LocalFocusManager.current
    val context = LocalContext.current
    val open = { kind: CardSheetKind, going: CardGoing ->
        focus.clearFocus()
        onOpen(kind, going)
    }
    LaunchedEffect(sheet) { loadStampsAhead(context, sheet.kinds) }
    // Which of the server's occasions a search ended on that has no card of its own yet, or "other". Never the words.
    val missing = found?.takeIf { it.ownFirst }?.own?.takeIf { it.name.isNotEmpty() }?.let { it.kind ?: "other" }
    LaunchedEffect(missing) {
        if (missing != null) {
            delay(STOPPED_TYPING_MS)
            onWanted(missing)
        }
    }
    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val room = SheetRoom(maxWidth, columnsFor(maxWidth >= 600.dp, typed = found != null))
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                modifier =
                    Modifier
                        .widthIn(max = SHEET_WIDEST)
                        .fillMaxWidth()
                        .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s1, bottom = Spacing.s8),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                val middle = Modifier.align(Alignment.CenterHorizontally).widthIn(max = SHEET_MIDDLE)
                SearchBox(typed, { typed = it.take(LONGEST_SEARCH) }, middle) {
                    found?.first(sheet)?.let { (kind, going) -> open(kind, going) }
                }
                if (found != null) {
                    // What the box found, also for someone who can't see it change.
                    val said = found.said(sheet)
                    Box(
                        middle.semantics {
                            liveRegion = LiveRegionMode.Polite
                            contentDescription = said
                        },
                    ) { CardSheetAnswers(found, sheet, today, room.columns, open) }
                } else {
                    CardSheetPlaces(sheet, today, room, open)
                }
                Text(
                    "The stamps are drawn with AI.",
                    fontSize = 12.5.sp,
                    lineHeight = 17.sp,
                    textAlign = TextAlign.Center,
                    color = PantopusColors.cardTextQuiet,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (made > 0) MadeRow(made, onMade, middle)
            }
        }
    }
}

/** "Birthday, and 2 more". */
private fun CardSheetSearch.Found.said(sheet: CardSheetList): String {
    val best = best() ?: return own?.name.orEmpty().ifEmpty { sheet.ownWords?.name.orEmpty() }
    return if (kinds.size > 1) "${best.name}, and ${kinds.size - 1} more" else best.name
}

/** Four across on any phone, fewer with large type, more where there is room. */
@Composable
private fun columnsFor(
    wide: Boolean,
    typed: Boolean,
): Int {
    val scale = LocalDensity.current.fontScale
    return when {
        scale >= 1.6f -> 2
        wide -> if (typed) 4 else 8
        scale >= 1.25f -> 3
        else -> 4
    }
}

/** The box that understands whatever is typed. The search key opens the first answer. */
@Composable
private fun SearchBox(
    typed: String,
    onType: (String) -> Unit,
    modifier: Modifier = Modifier,
    onSearch: () -> Unit,
) {
    val focus = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(Radii.lg)
    BasicTextField(
        value = typed,
        onValueChange = onType,
        singleLine = true,
        textStyle = TextStyle(fontSize = 16.sp, color = PantopusColors.cardTextStrong),
        cursorBrush = SolidColor(PantopusColors.cardWax),
        keyboardOptions =
            KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { onSearch() }),
        modifier =
            modifier
                .fillMaxWidth()
                .focusRequester(focus)
                .onFocusChanged { focused = it.isFocused }
                .semantics { contentDescription = "What’s it for?" }
                .testTag("sheetFind"),
        decorationBox = { inner ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(shape)
                        .background(PantopusColors.cardField)
                        .border(if (focused) 2.dp else 1.dp, if (focused) PantopusColors.cardWax else PantopusColors.cardFieldEdge, shape)
                        .padding(start = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                PantopusIconImage(icon = PantopusIcon.Search, contentDescription = null, size = 20.dp, tint = PantopusColors.cardTextQuiet)
                Box(modifier = Modifier.weight(1f)) {
                    if (typed.isEmpty()) {
                        Text("Birthday, Mom, get well…", fontSize = 16.sp, maxLines = 1, color = PantopusColors.cardTextQuiet)
                    }
                    inner()
                }
                if (typed.isNotEmpty()) {
                    IconButton(
                        onClick = {
                            onType("")
                            runCatching { focus.requestFocus() }
                        },
                        modifier = Modifier.testTag("sheetClear"),
                    ) {
                        PantopusIconImage(PantopusIcon.X, contentDescription = "Clear", size = 18.dp, tint = PantopusColors.cardTextQuiet)
                    }
                }
            }
        },
    )
}

/** The way back to the cards made on this phone: only this phone has their links. */
@Composable
private fun MadeRow(
    made: Int,
    onMade: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .sheetPress(onMade)
                .sheetPaper()
                .heightIn(min = 48.dp)
                .padding(horizontal = 14.dp)
                .testTag("sheetMade"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            "Cards you made here",
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.cardTextStrong,
            modifier = Modifier.weight(1f),
        )
        Text("$made", fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.cardTextBody)
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.cardChevron)
    }
}
