@file:Suppress("PackageNaming", "MagicNumber", "LongParameterList", "TooManyFunctions", "LongMethod", "LoopWithTooManyJumpStatements")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.content.Context
import android.content.res.Configuration
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.PowerManager
import android.view.HapticFeedbackConstants
import android.view.Surface
import android.view.View
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.mailbox.HolidayCardsRepository
import app.pantopus.android.data.mailbox.MailboxRepository
import app.pantopus.android.ui.screens.feed.rememberTouchExplorationEnabled
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.rememberReduceMotion
import kotlinx.coroutines.delay
import kotlin.math.max

/**
 * The Christmas card on the table (launch key `card_table`): the whole phone becomes the table, in its own window over
 * the app, so no tab row, top bar or shelf shows. The first time, you do it by hand: turn the envelope over, pull the
 * flap, pull the card out, swipe it over; every gesture also has a button. [firstOpen] says whether it starts in its
 * envelope or already on the table. [onOpened] is told the first time the card leaves its envelope. [message] is a
 * word from the screen under the table (an action's result), shown as the table's own toast.
 */
@Composable
internal fun CardTableDialog(
    card: CardOnTable,
    firstOpen: Boolean,
    onClose: () -> Unit,
    onOpened: () -> Unit = {},
    menu: List<CardTableMenuItem> = emptyList(),
    message: String? = null,
    /** A card this person sent: the share sheet's words talk about their own note. */
    mine: Boolean = false,
    /** Look it over shows a card that hasn't been mailed: there's nothing to share yet. */
    canShare: Boolean = true,
    /** "Send Hazel a card" under the main button once the card has been turned over; null when it can't go. */
    sendBack: CardTableSendBack? = null,
    /** The sender sealing their own card by hand (Part 2): who it's for, and the send at the seal. */
    sending: CardTableSendingCalls? = null,
    /** How the send went, once it's asked. */
    sealAnswer: SealAnswer? = null,
    /** The quiet buttons under "Done" once the sent card is gone ("Take it back"); "Share this card" is added. */
    goneActions: List<CardTableSendBack> = emptyList(),
    /** A letter (plan Part 10): what opens once its folded sheet is out ("Read the letter"); null for a card. */
    onLetterOut: (() -> Unit)? = null,
    /** "Open the next card" once this one has been turned over (plan Part 4); null with no list in hand. */
    next: CardTableNext? = null,
    /**
     * The reply's quiet button, first under the main one once the card has been turned over (plan Part 3): "Write back
     * to Hazel", or "You wrote back · {day}"; "Share this card" then keeps its round button and a line in ⋯.
     */
    reply: CardTableSendBack? = null,
    /** Laid over the table in its own window: the reply's sheet, or the joined card. */
    overlay: (@Composable (photoUncovered: Boolean) -> Unit)? = null,
    /** A travelling card's "Pass it on" beside "Turn it back" (travelling card plan Part 4); null for every other card. */
    passOn: CardTablePassOn? = null,
    /** A travelling card's "See its journey" in the quiet row and ⋯ (travelling card plan Part 4); null otherwise. */
    journey: CardTableSendBack? = null,
) {
    FullScreenWindow(onDismissRequest = onClose) {
        val sender =
            TableSending(sending, sealAnswer, goneActions, onLetterOut, next = next, reply = reply, passOn = passOn, journey = journey)
        // A photo card is never shared (cards-next 4.2).
        val state = rememberTableState(card, firstOpen, sending)
        CardTable(card, state, onClose, onOpened, menu, message, mine, canShare && card.front == null, sendBack, sender)
        overlay?.invoke(state.frontUncovered)
    }
}

/** What the sender's table needs: [calls] null for a card being received. */
private class TableSending(
    val calls: CardTableSendingCalls?,
    val answer: SealAnswer?,
    val goneActions: List<CardTableSendBack>,
    /** A letter's sheet out of its envelope opens the letter page (plan Part 10). */
    val onLetterOut: (() -> Unit)? = null,
    /** "Open the next card" for a card being read (plan Part 4). */
    val next: CardTableNext? = null,
    /** The reply's quiet button (plan Part 3). */
    val reply: CardTableSendBack? = null,
    /** "Pass it on" for a travelling card (travelling card plan Part 4). */
    val passOn: CardTablePassOn? = null,
    /** "See its journey" for a travelling card. */
    val journey: CardTableSendBack? = null,
)

/**
 * The reader's ⋯ holds every quiet button, since the quiet row shows at most two (the design check of November 17):
 * "Open the next card (2 more)" and "Write back to Hazel" or "You wrote back" first, then the page's own lines, and
 * "Share this card" (its round button stays). The sender's moment keeps its menu as it is.
 */
private fun tableMenu(
    menu: List<CardTableMenuItem>,
    sending: TableSending,
    canShare: Boolean,
    onShare: () -> Unit,
): List<CardTableMenuItem> {
    if (sending.calls != null) return menu
    return buildList {
        sending.next?.let { add(CardTableMenuItem(openTheNextCard(it.waiting), "cardTableMenuNext", it.onClick)) }
        sending.reply?.let { add(CardTableMenuItem(it.title, "cardTableMenuReply", it.onClick)) }
        // "Pass it on" from either side of the card (travelling card plan Part 4).
        sending.passOn?.let { passOn -> passOn.label?.let { add(CardTableMenuItem(it, "cardTableMenuPassOn", passOn.onClick)) } }
        sending.journey?.let { add(CardTableMenuItem(it.title, "cardTableMenuJourney", it.onClick)) }
        addAll(menu)
        if (canShare) add(CardTableMenuItem(SHARE_THIS_CARD, "cardTableMenuShare", onShare))
    }
}

/** The reader's quiet row has something in it once the card is turned over: the table keeps it room from the start. */
private fun TableSending.hasQuietRow(sendBack: CardTableSendBack?): Boolean {
    if (calls != null) return false
    return next != null || reply != null || sendBack != null || passOn?.passedLine != null || journey != null
}

@Composable
private fun CardTable(
    card: CardOnTable,
    state: CardTableState,
    onClose: () -> Unit,
    onOpened: () -> Unit,
    menu: List<CardTableMenuItem>,
    message: String?,
    mine: Boolean,
    canShare: Boolean,
    sendBack: CardTableSendBack?,
    sending: TableSending,
) {
    val reduceMotion = rememberReduceMotion()
    val calls = sending.calls
    SendingAnswers(state, sending.answer, onClose)
    val view = LocalView.current
    val context = LocalContext.current
    val sounds = remember { CardSounds(context) }
    DisposableEffect(sounds) { onDispose { sounds.release() } }
    state.onOpened = onOpened
    state.onTap = { tap -> view.feel(tap) }
    state.onSound = sounds::play
    LetterOpens(state, reduceMotion, sending.onLetterOut)
    LaunchedEffect(state) { state.run() }
    LaunchedEffect(message) { message?.let { state.toast = it } }
    // Back brings an enlarged card back to its size first, closes the menu, and puts the verse's bookmark away.
    BackHandler(enabled = state.enlarged) { state.resetZoom() }
    BackHandler(enabled = state.menuOpen) { state.menuOpen = false }
    BackHandler(enabled = state.verseOpen) { state.verseOpen = false }
    BackHandler(enabled = state.printOpen) { state.printOpen = false }

    // The sheet stands over the table, and the table rests under it.
    var sharing by rememberSaveable(card.id) { mutableStateOf(false) }
    // The card's own photo, opened over the whole screen from its print: the table rests under it too, and Back closes
    // it first.
    val openedPhoto = remember(card.id) { mutableStateOf<CardPhotoOpened?>(null) }
    TableRests(state, sharing, openedPhoto)

    // A thank-you card lies on the cream linen envelope the welcome letter has (cards-next Wave 5).
    val art = rememberCardTableArt(letter = card.letter || card.cream)
    val faceArt = rememberCardFaceArt()
    val picture = rememberTablePicture(state)
    // The envelope arrives with its art and the card's picture in hand, or after a moment without the picture.
    var pictureWaitOver by rememberSaveable(card.id) { mutableStateOf(card.sealed) }
    LaunchedEffect(card.id) {
        delay(2_500)
        pictureWaitOver = true
    }
    val ready = art != null && faceArt != null && (picture is CardPictureState.Loaded || pictureWaitOver)
    LaunchedEffect(ready) { if (ready) state.begin() }

    val fade = remember(state) { Animatable(0f) }
    LaunchedEffect(ready) {
        if (ready) fade.animateTo(1f, tween(if (reduceMotion) 0 else 220))
    }

    val lowPower = remember { isLowPower(view.context) }
    TableTilt(state, enabled = !reduceMotion && !lowPower)
    state.driftAllowed = !lowPower

    BoxWithConstraints(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.tableNight)
                .semantics { paneTitle = card.kind }
                .testTag("cardTable"),
    ) {
        val density = LocalDensity.current
        val safeTop = WindowInsets.safeDrawing.getTop(density).toFloat()
        val safeBottom = WindowInsets.navigationBars.getBottom(density).toFloat()
        val geometry =
            rememberTableGeometry(
                card,
                constraints,
                safeTop,
                safeBottom,
                density,
                quietRow = sending.hasQuietRow(sendBack),
                sending = calls != null,
                quickSeal = calls?.quickSeal == true,
                passOnLabel = sending.passOn?.label.takeIf { calls == null },
                passedLine = sending.passOn?.passedLine.takeIf { calls == null },
            )
        SideEffect { state.geometry = geometry }
        // A new window size (the phone turned, a fold opened) brings an enlarged card back to its size.
        LaunchedEffect(geometry) { state.resetZoom(immediate = true) }
        val layout = tableLayout(state, maxWidth, maxHeight)
        val laidOpen = layout == TableLayout.OpenPages
        if (art != null && laidOpen) {
            TableCloth(state, art, geometry)
            CardTableLandscape(
                state,
                readingActions(sending, sendBack),
                sending.passOn?.passedLine,
                onOpenPhoto = { openedPhoto.value = it },
            )
        } else if (art != null) {
            CardTableScene(
                state = state,
                art = art,
                faceArt = faceArt,
                picture = picture,
                geometry = geometry,
                modifier = Modifier.graphicsLayer { alpha = fade.value }.tableSceneGestures(state, geometry),
            )
        }
        PictureProblem(state, picture)
        if (!laidOpen) TableMedia(state, card, geometry, reduceMotion, onOpenPhoto = { openedPhoto.value = it })
        val insets =
            with(density) {
                PaddingValues(top = safeTop.toDp(), bottom = safeBottom.toDp())
            }
        val allItems = rememberMenu(tableMenu(menu, sending, canShare) { sharing = true }, state)
        // Once the sent card is gone: Take it back, and Share this card.
        // A photo card is never shared (cards-next 4.2).
        val moment = state.sending
        val gone =
            remember(sending.goneActions, moment?.step, moment?.linkWaits) {
                val share = CardTableSendBack("Share this card") { sharing = true }.takeIf { card.front == null }
                goneButtons(moment, sending.goneActions, share)
            }
        CardTableControls(
            state = state,
            insets = insets,
            canShare = canShare,
            menu = allItems,
            touchExploring = rememberTouchExplorationEnabled(),
            showsTurnTip = layout == TableLayout.TurnTip,
            laidOpen = laidOpen,
            onClose = onClose,
            onShare = { sharing = true },
            sendBack = sendBack,
            gone = gone,
            next = sending.next.takeIf { calls == null },
            reply = sending.reply.takeIf { calls == null },
            passOn = sending.passOn.takeIf { calls == null },
            journey = sending.journey.takeIf { calls == null },
        )
        OpenedPhoto(openedPhoto)
    }
    if (sharing) CardShareSheet(card, mine || calls != null, onClose = { sharing = false })
}

/**
 * The quiet buttons once the card went: its own ("Take it back", "Copy link"), and "Share this card". A card by link that
 * waits on the table shows only "Copy link" and "Done", so its envelope stays clear of them.
 */
private fun goneButtons(
    moment: SendingMoment?,
    actions: List<CardTableSendBack>,
    share: CardTableSendBack?,
): List<CardTableSendBack> {
    val own = listOfNotNull(moment?.linkAction)
    return if (moment?.linkWaits == true) actions.take(1) + own else own + actions + listOfNotNull(share)
}

private enum class TableLayout { Standard, TurnTip, OpenPages }

@Composable
private fun tableLayout(
    state: CardTableState,
    width: Dp,
    height: Dp,
): TableLayout {
    val season by HolidayCardsRepository.latest.collectAsStateWithLifecycle()
    val config = LocalConfiguration.current
    val sidewaysPhone = width > height && height < 600.dp && config.smallestScreenWidthDp < 600
    return when {
        sidewaysPhone && season?.improved == true && state.sending == null && !state.card.letter ->
            if (state.step == TableStep.Out && !state.card.sealed) TableLayout.OpenPages else TableLayout.Standard
        config.orientation == Configuration.ORIENTATION_LANDSCAPE && config.screenHeightDp < 480 -> TableLayout.TurnTip
        else -> TableLayout.Standard
    }
}

private fun Modifier.tableSceneGestures(
    state: CardTableState,
    geometry: TableGeometry,
): Modifier =
    tableGestures(state, geometry).clearAndSetSemantics {
        contentDescription = state.sending?.sceneWords ?: sceneWords(state.card, state.step)
        if (state.step == TableStep.Out) {
            onClick(label = state.primaryLabel) {
                state.primary()
                true
            }
        }
    }.testTag("cardTableScene")

/** Reading actions for the column beside the pages, with the reply first when one is available. */
private fun readingActions(
    sending: TableSending,
    sendBack: CardTableSendBack?,
): List<CardTableMenuItem> =
    buildList {
        sending.reply?.let { add(CardTableMenuItem(it.title, "cardTableWriteBack", it.onClick)) }
        sending.passOn?.let { pass -> pass.label?.let { add(CardTableMenuItem(it, "cardTablePassOn", pass.onClick)) } }
        sending.journey?.let { add(CardTableMenuItem(it.title, "cardTableJourney", it.onClick)) }
        sending.next?.let { add(CardTableMenuItem(openTheNextCard(it.waiting), "cardTableNextCard", it.onClick)) }
        sendBack?.let { add(CardTableMenuItem(it.title, "cardTableSendBack", it.onClick)) }
    }

/** The full photo read records the uncovering. Refresh the drawer and mantel from the server's new row. */
@Composable
private fun rememberTablePicture(state: CardTableState): CardPictureState {
    val picture = rememberCardPicture(state.card.design, wanted = state.pictureWanted, photo = state.frontPhotoNow)
    LaunchedEffect(state, state.frontUncovered, picture) {
        if (state.frontUncovered && picture is CardPictureState.Loaded && HolidayCardsRepository.latest.value?.improved == true) {
            MailboxRepository.announceMailChanged(state.card.id)
        }
    }
    return picture
}

/** The table rests under the share sheet and under its opened photo; Back closes the photo first. */
@Composable
private fun TableRests(
    state: CardTableState,
    sharing: Boolean,
    openedPhoto: MutableState<CardPhotoOpened?>,
) {
    BackHandler(enabled = openedPhoto.value != null) { openedPhoto.value = null }
    val covered = sharing || openedPhoto.value != null
    LaunchedEffect(state, covered) {
        state.paused = covered
        if (!covered) state.wake()
    }
}

/** The card's own photo over the whole screen, opened from its print on the table. */
@Composable
private fun OpenedPhoto(openedPhoto: MutableState<CardPhotoOpened?>) {
    val photo = openedPhoto.value ?: return
    CardPhotoViewer(photo, onClose = { openedPhoto.value = null })
}

/** The table's state: a reader's is kept across a turn of the phone; the sender's moment starts afresh each time. */
@Composable
private fun rememberTableState(
    card: CardOnTable,
    firstOpen: Boolean,
    calls: CardTableSendingCalls?,
): CardTableState {
    val reduceMotion = rememberReduceMotion()
    val scope = rememberCoroutineScope()
    // A decorated style's mood comes from the app's own table (photo-styles round), read before the state.
    PhotoStyles.load(LocalContext.current)
    // Nothing is sent before the seal, so nothing of the sender's moment needs keeping.
    if (calls != null) {
        return remember(card.id) { CardTableState(card, reduceMotion, scope, null, firstOpen = false, sendingCalls = calls) }
    }
    return rememberSaveable(
        card.id,
        card.sealed,
        saver = CardTableState.saver { saved -> CardTableState(card, reduceMotion, scope, saved, firstOpen) },
    ) { CardTableState(card, reduceMotion, scope, null, firstOpen) }
}

/** The sender's moment hears how the send went, and "Done" closes the table. */
@Composable
private fun SendingAnswers(
    state: CardTableState,
    answer: SealAnswer?,
    onDone: () -> Unit,
) {
    val moment = state.sending ?: return
    moment.onDone = onDone
    LaunchedEffect(moment, answer) {
        when (answer) {
            is SealAnswer.Took -> moment.took(answer)
            is SealAnswer.Refused -> moment.refused(answer.message)
            null -> Unit
        }
    }
}

/** The screen's own actions and, once the card is on the table, "Open it again". */
@Composable
private fun rememberMenu(
    menu: List<CardTableMenuItem>,
    state: CardTableState,
): List<CardTableMenuItem> {
    // Not on the sender's own table: there's nothing to open again.
    val onTable = state.step == TableStep.Out && state.sending == null
    return remember(menu, onTable, state) {
        val again = CardTableMenuItem("Open it again", "cardTableOpenAgain") { state.openAgain() }
        if (onTable && !state.card.sealed) menu + again else menu
    }
}

/** A picture that won't load says so and keeps trying, rather than leaving the card blank with no word. */
@Composable
private fun PictureProblem(
    state: CardTableState,
    picture: CardPictureState,
) {
    LaunchedEffect(picture is CardPictureState.Failed, state.step) {
        if (picture is CardPictureState.Failed && state.step == TableStep.Out) {
            state.toast = "This card's picture didn't load. Check your connection. It keeps trying."
        }
    }
}

/**
 * The moment fitted to this screen, with room held for the largest words and hint at this text size, and for the
 * reader's one quiet row when there is one ([quietRow]).
 */
@Composable
private fun rememberTableGeometry(
    card: CardOnTable,
    constraints: Constraints,
    safeTop: Float,
    safeBottom: Float,
    density: Density,
    quietRow: Boolean,
    /** The sender's moment: its words stay over the open envelope, so the table starts below them. */
    sending: Boolean = false,
    /** "Quick seal" in the hint's place while sending (Wave 3.5): the slot keeps a link's 44 dp. */
    quickSeal: Boolean = false,
    /** A travelling card's "Pass it on" beside "Turn it back" (Part 4): a second row of buttons when they don't fit. */
    passOnLabel: String? = null,
    /** "You passed it on to Ivy and Cass." in the quiet row, two lines at the largest text sizes. */
    passedLine: String? = null,
): TableGeometry {
    val measurer = rememberTextMeasurer()
    val width = constraints.maxWidth
    val height = constraints.maxHeight
    val readsVerse = card.verse != null && !sending
    // "Read it in print" under the button once the note side is up (plan Part 2), or a full button beside it at large text.
    val readsInPrint = card.printable && !sending
    // The card's own photo and greeting lie under it once it's turned over (wave 4 drawing 3): the table keeps them room.
    val media = card.hasMedia && !sending
    return remember(
        width,
        height,
        safeTop,
        safeBottom,
        density,
        card.fromFirst,
        card.sealed,
        quietRow,
        sending,
        quickSeal,
        readsVerse,
        readsInPrint,
        media,
        passOnLabel,
        passedLine,
    ) {
        with(density) {
            val textWidth = width - 32.dp.roundToPx()
            val hintWidth = Constraints(maxWidth = textWidth.coerceAtLeast(1))
            val hintHeight =
                HINTS.maxOf { hint -> measurer.measure(hint, tableHintStyle, constraints = hintWidth).size.height }.let { hints ->
                    // The hint slot also holds "Read the verse" (plan 6.2) or "Read it in print" (Part 2), 44 dp to touch.
                    if (readsVerse || readsInPrint || quickSeal) {
                        val link =
                            listOf(READ_THE_VERSE, READ_IT_IN_PRINT).maxOf {
                                measurer.measure(it, tableVerseLinkStyle, constraints = hintWidth).size.height
                            } + 12.dp.roundToPx()
                        maxOf(hints, 44.dp.roundToPx(), link)
                    } else {
                        hints
                    }
                }
            val primaryHeight = measurer.measure("Take the card out", tablePrimaryStyle).size.height
            val pillHeight = max(48.dp.toPx(), primaryHeight + 12.dp.toPx())
            // At large text "Read it in print" is a full button beside "Turn it back"; one under the other when they don't fit.
            val printRow = buttonRows(passOnLabel, readsInPrint && fontScale >= LARGE_TEXT_SCALE, measurer, textWidth, pillHeight)
            // One row of quiet buttons, never a second (the design check of November 17): one line of their words.
            val quietHeight =
                if (quietRow && !card.sealed) {
                    val words = quietWordsHeight(passedLine, measurer, textWidth)
                    max(48.dp.toPx(), words + 12.dp.toPx()) + 2.dp.toPx()
                } else {
                    0f
                }
            // The button starts at least 12 dp below the lowest edge of paper, wherever the light has drifted it and with
            // its small turn ([PAPER_SWAY]); on a short screen the card shrinks.
            val gap = 12.dp.toPx() + PAPER_SWAY.dp.toPx()
            val bottomRoom = safeBottom + 8.dp.toPx() + hintHeight + 2.dp.toPx() + quietHeight + pillHeight + printRow + gap
            val wordsWidth = Constraints(maxWidth = (width - 48.dp.roundToPx()).coerceAtLeast(1))
            val longestWords =
                if (card.sealed) "It opens Christmas morning, in 56 days." else "A ${card.name ?: "Christmas card"} from ${card.fromFirst}."
            val wordsHeight = measurer.measure(longestWords, tableWordsStyle, constraints = wordsWidth).size.height
            val cameHeight = cameLineHeight(card, measurer, wordsWidth)
            val wordsBottom = safeTop + 54.dp.toPx() + wordsHeight + cameHeight + 8.dp.toPx()
            // Sending, the words ("For Hazel.", or why the seal didn't take) show over the open flap: start below them.
            val sendingWords =
                if (sending) measurer.measure(SENDING_LONGEST_WORDS, tableWordsStyle, constraints = wordsWidth).size.height else 0
            TableGeometry(
                width = width.toFloat(),
                height = height.toFloat(),
                safeTop = if (sending) safeTop + 54.dp.toPx() + sendingWords + 4.dp.toPx() else safeTop,
                bottomRoom = bottomRoom,
                density = this.density,
                wordsBottom = wordsBottom,
                // The geometry keeps what a full-size card leaves under it, once it's turned over.
                keepsMediaRoom = media,
                quietRoom = quietHeight,
                shutBelowWords = cameHeight > 0,
            )
        }
    }
}

/** A travelling card's line under the words, "It came 2,692 miles through 4 towns to reach you." (Part 3): its height. */
private fun Density.cameLineHeight(
    card: CardOnTable,
    measurer: TextMeasurer,
    width: Constraints,
): Int {
    val line = card.travel?.cameLine?.takeIf { card.travels } ?: return 0
    return measurer.measure(line, tableCameStyle, constraints = width).size.height + CAME_GAP.roundToPx()
}

/**
 * The height of a second row of buttons beside the main one, if they need it: at large text "Read it in print" beside
 * "Turn it back" (plan Part 2); a travelling card's "Pass it on" too (travelling card Part 4), wrapping into as many rows
 * as they need.
 */
private fun Density.buttonRows(
    passOnLabel: String?,
    printButton: Boolean,
    measurer: TextMeasurer,
    room: Int,
    pillHeight: Float,
): Float {
    if (passOnLabel == null) {
        if (!printButton) return 0f
        val turn = measurer.measure("Turn it back", tablePrimaryStyle).size.width
        val print = measurer.measure(READ_IT_IN_PRINT, tablePrimaryStyle).size.width
        return if (turn + print + (2 * 48 + 8).dp.roundToPx() > room) pillHeight + 2.dp.toPx() else 0f
    }
    val pills =
        listOfNotNull("Turn it back", passOnLabel, READ_IT_IN_PRINT.takeIf { printButton })
            .map { measurer.measure(it, tablePrimaryStyle).size.width + 48.dp.roundToPx() }
    return (pillRows(pills, room, 8.dp.roundToPx()) - 1) * (pillHeight + 2.dp.toPx())
}

/** One line of the quiet row's words; "You passed it on to Ivy and Cass." (Part 4) may take two at large text. */
private fun Density.quietWordsHeight(
    passedLine: String?,
    measurer: TextMeasurer,
    room: Int,
): Int {
    if (passedLine == null) return measurer.measure(OPEN_THE_NEXT_CARD, tableQuietStyle, maxLines = 1).size.height
    val inRow = Constraints(maxWidth = (room - (2 * 16).dp.roundToPx()).coerceAtLeast(1))
    return measurer.measure(passedLine, tableQuietStyle, constraints = inRow, maxLines = 2).size.height
}

/** How many rows buttons [widths] wide take in [room], [gap] apart, filled in order as a flow row fills them. */
private fun pillRows(
    widths: List<Int>,
    room: Int,
    gap: Int,
): Int {
    var rows = 1
    var used = 0
    for (width in widths) {
        if (used > 0 && used + gap + width > room) {
            rows += 1
            used = width
        } else {
            used += if (used > 0) gap + width else width
        }
    }
    return rows
}

/** How far the card's lowest edge can move: the light moves it 5.5 dp, and its 1° turn lowers a corner about 3.5. */
private const val PAPER_SWAY = 9

/** Room held for the sender's longest words over the open envelope: a refusal at the seal, in two lines. */
private const val SENDING_LONGEST_WORDS = "You’ve sent today’s card. You can send another tomorrow."

private val HINTS =
    listOf(
        "or swipe it, the way you'd turn it in your hand",
        "press and hold, then move your finger: the light moves",
        "or pull the flap up with your finger",
    )

/** One sentence for a screen reader: the card and its note, or the envelope. */
private fun sceneWords(
    card: CardOnTable,
    step: TableStep,
): String {
    val name = card.from.trim().ifEmpty { "Someone" }
    if (card.letter) return if (step == TableStep.Out) "The letter from $name. Opening it." else "A letter from $name"
    // A travelling card's envelope says which towns it came through (travelling card plan Part 3).
    val postmarks = card.travel?.takeIf { card.travels }?.let { " ${it.spokenPostmarks}" }.orEmpty()
    val sealedWords = "${card.kind} from $name, sealed until Christmas morning"
    if (card.sealed) return if (postmarks.isEmpty()) sealedWords else "$sealedWords.$postmarks"
    val envelopeWords = "${card.kind} from $name"
    if (step != TableStep.Out && step != TableStep.Pulling) return if (postmarks.isEmpty()) envelopeWords else "$envelopeWords.$postmarks"
    // A photo card is read by its own caption (cards-next 4.2); a decorated style by its name and words.
    val caption =
        PhotoStyles.spoken(card.front)?.takeIf { card.frontPhoto?.covered != true }
            ?: (card.front?.let { it.caption.orEmpty() } ?: card.caption).ifBlank { "A Christmas picture" }
    val sentence = if (caption.last() in ".!?") caption else "$caption."
    return "Card from $name: $sentence On the back: ${card.note}"
}

/** The finger on the table: one finger at a time, as the sample has it; a hold moves the light. */
private fun Modifier.tableGestures(
    state: CardTableState,
    geometry: TableGeometry,
): Modifier =
    this
        // A swipe that starts near the edge turns the card; it isn't the system's Back. The rest of each edge still is.
        .systemGestureExclusion { coordinates ->
            val band = 200f * geometry.density
            val top = (geometry.height - band) / 2f
            Rect(0f, top, coordinates.size.width.toFloat(), top + band)
        }.pointerInput(state) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                state.onDown(down.position.x, down.position.y)
                var held = false
                val started = System.nanoTime()
                while (true) {
                    val remaining = HOLD_MS - (System.nanoTime() - started) / 1_000_000L
                    val event =
                        if (!held && remaining > 0L) {
                            withTimeoutOrNull(remaining) { awaitPointerEvent(PointerEventPass.Main) }
                        } else {
                            if (!held) {
                                held = true
                                state.onHold()
                            }
                            awaitPointerEvent(PointerEventPass.Main)
                        }
                    if (event == null) continue
                    // A second finger on the card lying out: pinch to enlarge it (plan 6.1), until a finger lifts.
                    val fingers = event.changes.filter { it.pressed }
                    if (fingers.size >= 2 && state.onPinchStart(fingers[0].x, fingers[0].y, fingers[1].x, fingers[1].y)) {
                        event.changes.forEach { it.consume() }
                        pinchUntilLifted(state)
                        return@awaitEachGesture
                    }
                    val change = event.changes.firstOrNull { it.id == down.id } ?: break
                    if (change.changedToUp() || !change.pressed) {
                        state.onUp(change.position.x, change.position.y)
                        return@awaitEachGesture
                    }
                    state.onMove(change.position.x, change.position.y)
                    change.consume()
                }
                state.onUp(down.position.x, down.position.y)
            }
        }

/** Follows two fingers until one lifts, then waits for the rest to lift, so the last one doesn't turn the card. */
private suspend fun AwaitPointerEventScope.pinchUntilLifted(state: CardTableState) {
    while (true) {
        val event = awaitPointerEvent(PointerEventPass.Main)
        val fingers = event.changes.filter { it.pressed }
        event.changes.forEach { it.consume() }
        if (fingers.size < 2) break
        state.onPinch(fingers[0].x, fingers[0].y, fingers[1].x, fingers[1].y)
    }
    state.onPinchEnd()
    while (currentEvent.changes.any { it.pressed }) {
        awaitPointerEvent(PointerEventPass.Main).changes.forEach { it.consume() }
    }
}

private val PointerInputChange.x: Float get() = position.x
private val PointerInputChange.y: Float get() = position.y

private const val HOLD_MS = 240L

/** Runs the game rotation vector only while this screen shows and the app is in front. */
@Composable
private fun TableTilt(
    state: CardTableState,
    enabled: Boolean,
) {
    val context = LocalContext.current
    val view = LocalView.current
    val owner = LocalLifecycleOwner.current
    DisposableEffect(state, enabled, owner, context) {
        val manager = context.getSystemService(SensorManager::class.java)
        val sensor = if (enabled) manager?.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR) else null
        if (sensor == null || manager == null) {
            return@DisposableEffect onDispose { }
        }
        val matrix = FloatArray(9)
        val listener =
            object : SensorEventListener {
                override fun onSensorChanged(event: SensorEvent) {
                    if (state.paused) return
                    SensorManager.getRotationMatrixFromVector(matrix, event.values)
                    val rotation = view.display?.rotation ?: Surface.ROTATION_0
                    val deviceX = matrix[6]
                    val deviceY = matrix[7]
                    when (rotation) {
                        Surface.ROTATION_90 -> state.onTilt(-deviceY, deviceX, matrix[8])
                        Surface.ROTATION_180 -> state.onTilt(-deviceX, -deviceY, matrix[8])
                        Surface.ROTATION_270 -> state.onTilt(deviceY, -deviceX, matrix[8])
                        else -> state.onTilt(deviceX, deviceY, matrix[8])
                    }
                }

                override fun onAccuracyChanged(
                    sensor: Sensor?,
                    accuracy: Int,
                ) = Unit
            }
        var registered = false

        fun start() {
            if (!registered) {
                registered = manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_GAME)
                if (registered) state.sensorStarted()
            }
        }

        fun stop() {
            if (registered) {
                manager.unregisterListener(listener)
                registered = false
                state.sensorStopped()
            }
        }
        val observer =
            LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_RESUME -> start()
                    Lifecycle.Event.ON_PAUSE -> stop()
                    else -> Unit
                }
            }
        owner.lifecycle.addObserver(observer)
        onDispose {
            owner.lifecycle.removeObserver(observer)
            stop()
        }
    }
}

private fun isLowPower(context: Context): Boolean = context.getSystemService(PowerManager::class.java)?.isPowerSaveMode == true

/** The taps you can feel, each a small tap from the phone; breaking the seal and being refused are the firmest. */
private fun View.feel(tap: TableTap) {
    val constant =
        when (tap) {
            TableTap.Hold -> HapticFeedbackConstants.CLOCK_TICK
            TableTap.Soft -> HapticFeedbackConstants.KEYBOARD_TAP
            TableTap.Land -> HapticFeedbackConstants.VIRTUAL_KEY
            TableTap.Crack ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.LONG_PRESS
            TableTap.Refuse ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
            TableTap.Tick ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    HapticFeedbackConstants.SEGMENT_FREQUENT_TICK
                } else {
                    HapticFeedbackConstants.CLOCK_TICK
                }
        }
    performHapticFeedback(constant)
}

/** A letter out of its envelope opens as the letter page, after a moment to see it come out (at once without motion). */
@Composable
private fun LetterOpens(
    state: CardTableState,
    reduceMotion: Boolean,
    onOut: (() -> Unit)?,
) {
    if (onOut == null) return
    state.onLetterOut = onOut
    val out = state.step == TableStep.Out
    LaunchedEffect(out) {
        if (!out) return@LaunchedEffect
        delay(if (reduceMotion) LETTER_OPENS_AT_ONCE_MS else LETTER_OPENS_MS)
        onOut()
    }
}

private const val LETTER_OPENS_MS = 1_100L
private const val LETTER_OPENS_AT_ONCE_MS = 300L
