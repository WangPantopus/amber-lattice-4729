@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "LongParameterList", "TooManyFunctions")

package app.pantopus.android.ui.screens.mailbox.cards

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.CollectionItemInfo
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.collectionItemInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.mail_compose.MailRecipientDto
import app.pantopus.android.data.api.models.mailbox.CardSignature
import app.pantopus.android.data.api.models.mailbox.HolidayCardArrivals
import app.pantopus.android.data.api.models.mailbox.HolidayCardArrivalsFor
import app.pantopus.android.data.api.models.mailbox.HolidayCardCollection
import app.pantopus.android.data.api.models.mailbox.HolidayCardDesign
import app.pantopus.android.data.api.models.mailbox.HolidayCardsResponse
import app.pantopus.android.data.api.models.mailbox.StampBalance
import app.pantopus.android.data.api.models.mailbox.arrivalsFor
import app.pantopus.android.data.api.models.mailbox.thankYouName
import app.pantopus.android.data.api.models.mailbox.thankYouPersonArrivals
import app.pantopus.android.data.api.models.mailbox.thankYouStrip
import app.pantopus.android.data.api.models.mailbox.v2.MailCardFront
import app.pantopus.android.sharein.ShareInCardPhoto
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.screens.mailbox.cards.table.CardMood
import app.pantopus.android.ui.screens.mailbox.cards.table.CardPrintPhoto
import app.pantopus.android.ui.screens.mailbox.cards.table.CardRack
import app.pantopus.android.ui.screens.mailbox.cards.table.rememberSecondLeaf
import app.pantopus.android.ui.screens.mailbox.components.MailKind
import app.pantopus.android.ui.screens.mailbox.components.MailPiece
import app.pantopus.android.ui.screens.mailbox.components.MailPieceCard
import app.pantopus.android.ui.screens.mailbox.components.MailPieceModel
import app.pantopus.android.ui.screens.mailbox.components.MailSender
import app.pantopus.android.ui.screens.mailbox.components.MailStamp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import java.time.ZoneId

// ── Step 1: who it's for ─────────────────────────────────────

/** Search Pantopus by name (people only), or switch to an email address for someone not on Pantopus. */
@Composable
internal fun ToStep(
    form: SendCardForm,
    viewModel: SendCardViewModel,
    /** The card improvements are on: "Send it by link" asks for the name on its envelope first (Wave 3.2, [LinkNameForm]). */
    improved: Boolean = false,
    /** What the card is called: a thank-you card's name (cards-next Wave 5). */
    cardName: String = CHRISTMAS_CARD,
    /** "If they join from your card, you get one more free card." under the email address (polish P4). */
    joinReward: Boolean = false,
    /** A card by link takes no stamp (`link_free`): said under "Send it by link". */
    linkFree: Boolean = false,
) {
    if (form.byEmail) return EmailForm(form, viewModel, improved, cardName, joinReward)
    val query by viewModel.query.collectAsStateWithLifecycle()
    val search by viewModel.search.collectAsStateWithLifecycle()
    // One card can go to a list (digital stamps on): people and addresses are added, then "Continue".
    val many = viewModel.maxRecipients > 1
    val full = form.listed.size >= viewModel.maxRecipients
    Column(modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3)) {
        if (many) {
            ListChips(form, max = viewModel.maxRecipients, onRemove = viewModel::toggle, modifier = Modifier.padding(bottom = Spacing.s3))
        }
        DeskField(
            value = query,
            onValueChange = viewModel::onQueryChange,
            placeholder = "Search by name",
            label = "Search by name",
            leadingSearch = true,
            imeAction = ImeAction.Search,
            tag = "sendCardSearch",
        )
        Box(modifier = Modifier.padding(top = Spacing.s3).semantics { liveRegion = LiveRegionMode.Polite }) {
            when (val found = search) {
                CardSearch.Idle -> Hint("Type two letters or more of their name.")
                CardSearch.Looking ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                        CircularProgressIndicator(color = PantopusColors.cardTextQuiet, strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
                        Hint("Looking…")
                    }
                is CardSearch.Failed -> SearchTrouble(found.message, onRetry = viewModel::retrySearch)
                is CardSearch.Found ->
                    if (found.people.isEmpty()) {
                        Hint("No one by that name. Check the spelling, or send it to their email.")
                    } else {
                        People(
                            found.people,
                            listed = form.listed.map { it.key }.toSet().takeIf { many },
                            full = full,
                            onChoose = if (many) viewModel::toggle else viewModel::choose,
                        )
                    }
            }
        }
        // Sending to someone not on Pantopus already invites them (plan 11.6): said once, above both ways. With the card
        // improvements they can open and read it before they join (Wave 1).
        if (LaunchFeatures.cardTable) {
            Text(
                if (improved) NO_ACCOUNT_NEEDED else "They don’t need Pantopus yet. They join to open it.",
                fontSize = 14.sp,
                lineHeight = 20.sp,
                color = PantopusColors.cardTextQuiet,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = Spacing.s5).testTag("sendCardInviteLine"),
            )
        }
        CardButton(
            notOnPantopusYet(many),
            onClick = { viewModel.showEmail(true) },
            kind = CardButtonKind.Words,
            icon = PantopusIcon.Mail,
            enabled = !(many && full),
            modifier = Modifier.padding(top = if (LaunchFeatures.cardTable) Spacing.s1 else Spacing.s5).testTag("sendCardByEmail"),
        )
        // A link is one card for whoever opens it: not with a list.
        if (LaunchFeatures.cardTable && form.listed.isEmpty()) {
            CardButton(
                "Send it by link",
                onClick = if (improved) ({ viewModel.showLink(true) }) else viewModel::chooseLink,
                kind = CardButtonKind.Words,
                icon = PantopusIcon.Link,
                modifier = Modifier.padding(top = Spacing.s1).testTag("sendCardByLink"),
            )
            Text(
                linkLine(improved, linkFree),
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = PantopusColors.cardTextQuiet,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = Spacing.s1),
            )
        }
    }
}

/**
 * The people the search found: their initial, their name, their handle and town. With a list ([listed], the keys of
 * those on it), a tap puts them on it or takes them off, a check shows who's on it, and nobody more joins once it's [full].
 */
@Composable
internal fun People(
    people: List<MailRecipientDto>,
    onChoose: (CardRecipient) -> Unit,
    listed: Set<String>? = null,
    full: Boolean = false,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.cardField)
                .border(1.dp, PantopusColors.cardListEdge, shape)
                .firstTapClosesKeyboard(),
    ) {
        people.forEachIndexed { index, person ->
            if (index > 0) HorizontalDivider(color = PantopusColors.cardNoteEdge)
            val name = person.name?.takeIf { it.isNotBlank() } ?: person.username ?: "Someone"
            val line = listOfNotNull(person.username?.takeIf { it.isNotBlank() }?.let { "@$it" }, person.homeAddress).joinToString(" · ")
            val entry = CardRecipient.Person(person.userId, name)
            val on = listed?.contains(entry.key) == true
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 56.dp)
                        .clickable(role = Role.Button, enabled = on || !full || listed == null) { onChoose(entry) }
                        .semantics { if (listed != null) selected = on }
                        .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                        .semantics(mergeDescendants = true) {}
                        .testTag("sendCardPerson.${person.userId}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                Box(
                    modifier = Modifier.size(36.dp).clip(CircleShape).background(PantopusColors.cardInitialPaper),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        name.first().uppercase(),
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.cardInitialInk,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        name,
                        fontSize = 15.sp,
                        lineHeight = 20.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.cardTextStrong,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (line.isNotEmpty()) {
                        Text(
                            line,
                            fontSize = 13.sp,
                            lineHeight = 18.sp,
                            color = PantopusColors.cardTextQuiet,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (on) {
                    Box(
                        modifier = Modifier.size(24.dp).clip(CircleShape).background(PantopusColors.cardWax),
                        contentAlignment = Alignment.Center,
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.Check,
                            contentDescription = null,
                            size = 14.dp,
                            tint = PantopusColors.cardWaxText,
                        )
                    }
                }
            }
        }
    }
}

/** Someone not on Pantopus: their email address. */
@Composable
private fun EmailForm(
    form: SendCardForm,
    viewModel: SendCardViewModel,
    /** The card improvements are on: they can read it before joining ([guestEmailLine]). */
    improved: Boolean = false,
    cardName: String = CHRISTMAS_CARD,
    joinReward: Boolean = false,
) {
    val valid = SendCardViewModel.EMAIL.matches(form.email.trim())
    val many = viewModel.maxRecipients > 1
    val full = form.listed.size >= viewModel.maxRecipients
    Column(modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s4)) {
        if (many) {
            ListChips(form, max = viewModel.maxRecipients, onRemove = viewModel::toggle, modifier = Modifier.padding(bottom = Spacing.s4))
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Their email address",
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.cardTextStrong,
                modifier = Modifier.weight(1f),
            )
            // The system's own contact picker (plan 11.7): the one address chosen, no permission asked, nothing kept.
            if (LaunchFeatures.cardTable) {
                val pickContact = rememberContactEmailPicker(viewModel::onEmailChange)
                CardButton(
                    "Choose from contacts",
                    onClick = pickContact,
                    kind = CardButtonKind.Words,
                    fill = false,
                    modifier = Modifier.testTag("sendCardContacts"),
                )
            }
        }
        DeskField(
            value = form.email,
            onValueChange = viewModel::onEmailChange,
            placeholder = "name@example.com",
            label = "Their email address",
            keyboardType = KeyboardType.Email,
            imeAction = ImeAction.Done,
            onDone = if (many) viewModel::addEmail else viewModel::chooseEmail,
            tag = "sendCardEmail",
            modifier = Modifier.padding(top = Spacing.s2),
        )
        Text(
            if (improved) {
                guestEmailLine(cardName)
            } else {
                "They get an email saying you sent them a $cardName. They join Pantopus with this address to open it. " +
                    "The email never shows your note."
            },
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = PantopusColors.cardTextQuiet,
            modifier = Modifier.padding(top = Spacing.s2),
        )
        // Once, under the address, for a list too (polish P4).
        if (joinReward) JoinRewardLine(Modifier.padding(top = Spacing.s2))
        CardButton(
            if (many) "Add to the list" else "Continue",
            onClick = if (many) viewModel::addEmail else viewModel::chooseEmail,
            enabled = valid && !(many && full),
            modifier = Modifier.padding(top = Spacing.s5).testTag("sendCardEmailContinue"),
        )
        CardButton(
            if (many) "Back to search" else "Search Pantopus instead",
            onClick = { viewModel.showEmail(false) },
            kind = CardButtonKind.Paper,
            modifier = Modifier.padding(top = 10.dp).testTag("sendCardSearchInstead"),
        )
    }
}

/** A text box on the desk: card stock, a thin edge, wax red while it's being typed in. It asks for the keyboard at once. */
@Composable
internal fun DeskField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    label: String,
    tag: String,
    modifier: Modifier = Modifier,
    leadingSearch: Boolean = false,
    keyboardType: KeyboardType = KeyboardType.Text,
    imeAction: ImeAction = ImeAction.Done,
    onDone: () -> Unit = {},
    /** Takes the focus (and the keyboard) as it shows; off where the field isn't what the screen is for (Pass it on). */
    autoFocus: Boolean = true,
) {
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    var focused by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (autoFocus) runCatching { focus.requestFocus() } }
    val shape = RoundedCornerShape(Radii.lg)
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = TextStyle(fontSize = 16.sp, color = PantopusColors.cardTextStrong),
        cursorBrush = SolidColor(PantopusColors.cardWax),
        keyboardOptions =
            KeyboardOptions(
                keyboardType = keyboardType,
                imeAction = imeAction,
                capitalization = if (keyboardType == KeyboardType.Email) KeyboardCapitalization.None else KeyboardCapitalization.Words,
                autoCorrectEnabled = false,
            ),
        keyboardActions =
            KeyboardActions(
                onDone = { onDone() },
                onSearch = { focusManager.clearFocus() },
            ),
        modifier =
            modifier
                .fillMaxWidth()
                .focusRequester(focus)
                .onFocusChanged { focused = it.isFocused }
                .semantics { contentDescription = label }
                .testTag(tag),
        decorationBox = { inner ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(shape)
                        .background(PantopusColors.cardField)
                        .border(if (focused) 2.dp else 1.dp, if (focused) PantopusColors.cardWax else PantopusColors.cardFieldEdge, shape)
                        .padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (leadingSearch) {
                    PantopusIconImage(
                        icon = PantopusIcon.Search,
                        contentDescription = null,
                        size = 20.dp,
                        tint = PantopusColors.cardTextQuiet,
                    )
                }
                Box(modifier = Modifier.weight(1f)) {
                    if (value.isEmpty()) Text(placeholder, fontSize = 16.sp, color = PantopusColors.cardTextQuiet)
                    inner()
                }
            }
        },
    )
}

@Composable
internal fun Hint(
    text: String,
    problem: Boolean = false,
) {
    Text(
        text,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = if (problem) PantopusColors.cardTextProblem else PantopusColors.cardTextQuiet,
        modifier = Modifier.padding(horizontal = Spacing.s1),
    )
}

/** The name search didn't go through: why, and Try again. */
@Composable
internal fun SearchTrouble(
    message: String,
    onRetry: () -> Unit,
) {
    Column {
        Hint("Couldn’t search just now. $message", problem = true)
        CardButton("Try again", onClick = onRetry, kind = CardButtonKind.Words, modifier = Modifier.testTag("cardSearchRetry"))
    }
}

// ── Step 2: pick a card ──────────────────────────────────────

/**
 * The pictures two across: a tap opens it large on the card rack ([onLarge]), where it's chosen. With the server's collections, a
 * row of their names on one line that scrolls sideways, who the one shown is for, and its pictures. It opens on the
 * collection that holds the card already chosen (coming back from step 3), else the first; switching keeps the card
 * chosen. A server without collections: one grid of every picture. "Write on this card" is in [PickBar], pinned under it.
 */
@Composable
internal fun PickStep(
    cards: HolidayCardsResponse,
    chosen: String?,
    onLarge: (String) -> Unit,
    /** The collection shown first ("Send a thank-you card": the thank-you one, cards-next Wave 5); null: as usual. */
    startCollection: String? = null,
) {
    val context = LocalContext.current
    // The chosen card's full picture, for "See it larger" and the back it's written on.
    LaunchedEffect(chosen) { chosen?.let { HolidayCardArt.loadAhead(context, it) } }
    val collections = cards.collections.filter { collection -> collection.designs.any { cards.designOf(it) != null } }
    val opening =
        collections.firstOrNull { chosen in it.designs }
            ?: collections.firstOrNull { it.id == startCollection }
            ?: collections.firstOrNull()
    var shown by rememberSaveable { mutableStateOf(opening?.id) }
    val collection = collections.firstOrNull { it.id == shown } ?: collections.firstOrNull()
    Column(modifier = Modifier.padding(top = Spacing.s3)) {
        if (collection != null) {
            CollectionRow(collections, shown = collection.id, onShow = { shown = it })
            if (collection.line.isNotBlank()) {
                Text(
                    collection.line,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    color = PantopusColors.cardTextQuiet,
                    modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s2).testTag("sendCardCollectionLine"),
                )
            }
        }
        Column(modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = if (collection != null) Spacing.s3 else 0.dp)) {
            // Every thumb of the collection shown loads at once (the grid isn't lazy), the ones below the fold too.
            DesignGrid(
                designs = collection?.designs?.mapNotNull { cards.designOf(it) } ?: cards.designs,
                label = collection?.name,
                chosen = chosen,
                onTap = onLarge,
            )
        }
    }
}

/**
 * Pick a card's bar, pinned above the bottom edge: the chosen picture small with its caption and "See it larger" (or how
 * to choose one), and "Write on this card", greyed until a picture is chosen. [large] is the picture open on the card
 * rack, among the other cards of its collection.
 */
@Composable
internal fun PickBar(
    cards: HolidayCardsResponse,
    chosen: String?,
    large: String?,
    onLarge: (String?) -> Unit,
    onChoose: (String) -> Unit,
    onNext: () -> Unit,
    /** "Write on this card", or "Choose who it’s for" with Pick a card first and no one chosen yet (Wave 3.1). */
    nextLabel: String = WRITE_ON_THIS_CARD,
) {
    PickBarBody(cards.designOf(chosen), onLarge = onLarge, onNext = onNext, nextLabel = nextLabel)
    PickRack(cards, large = large, onLarge = onLarge, onChoose = onChoose, onNext = onNext, nextLabel = nextLabel)
}

/** The bar itself: [picked] small with its caption and "See it larger" (or how to choose one), and "Write on this card". */
@Composable
internal fun PickBarBody(
    picked: HolidayCardDesign?,
    onLarge: (String?) -> Unit,
    onNext: () -> Unit,
    nextLabel: String = WRITE_ON_THIS_CARD,
) {
    Column(modifier = Modifier.fillMaxWidth().background(PantopusColors.cardDesk).testTag("sendCardPickBar")) {
        HorizontalDivider(color = PantopusColors.cardNoteEdge)
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (picked != null) {
                Box(modifier = Modifier.padding(Spacing.s1).clearAndSetSemantics {}) {
                    TiltedThumb(picked.id, width = 40.dp, tilt = -2f, pictureHeight = picked.height, paper = picked.paper)
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        picked.caption,
                        fontSize = 14.sp,
                        lineHeight = 19.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.cardTextStrong,
                        modifier = Modifier.testTag("sendCardPickedCaption"),
                    )
                    CardButton(
                        "See it larger",
                        onClick = { onLarge(picked.id) },
                        kind = CardButtonKind.Words,
                        fill = false,
                        modifier = Modifier.offset(x = (-18).dp).testTag("sendCardSeeLarger"),
                    )
                }
            } else {
                Text(
                    "Tap a picture to choose it.",
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    color = PantopusColors.cardTextQuiet,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s2),
                )
            }
        }
        CardButton(
            nextLabel,
            onClick = onNext,
            enabled = picked != null,
            modifier =
                Modifier
                    .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s2, bottom = Spacing.s4)
                    .testTag("sendCardWriteOn"),
        )
    }
}

/** The card rack over Pick a card while a picture is open large ([large]), among the other cards of its collection. */
@Composable
internal fun PickRack(
    cards: HolidayCardsResponse,
    large: String?,
    onLarge: (String?) -> Unit,
    onChoose: (String) -> Unit,
    onNext: () -> Unit,
    nextLabel: String = WRITE_ON_THIS_CARD,
) {
    cards.designOf(large)?.let { design ->
        val collection = cards.collections.firstOrNull { design.id in it.designs }
        // A thank-you collection prints its strip on each card (cards-next Wave 5).
        CompositionLocalProvider(LocalCardStrip provides cards.thankYouStrip(design.id)) {
            CardRack(
                designs = collection?.designs?.mapNotNull { cards.designOf(it) } ?: cards.designs,
                start = design.id,
                collection = collection?.name,
                year = cards.year,
                onSeen = onChoose,
                onClose = { seen ->
                    onChoose(seen)
                    onLarge(null)
                },
                onWrite = { seen ->
                    onChoose(seen)
                    onLarge(null)
                    onNext()
                },
                writeLabel = nextLabel,
            )
        }
    }
}

/**
 * The collections' names, in the server's order, on one line that scrolls sideways; the one [shown] is wax red. A
 * screen reader reads the row as "Collections" and each name as a tab, selected or not.
 */
@Composable
private fun CollectionRow(
    collections: List<HolidayCardCollection>,
    shown: String,
    onShow: (String) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4)
                .semantics { contentDescription = "Collections" }
                .selectableGroup()
                .testTag("sendCardCollections"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        collections.forEach { collection ->
            CardPill(
                collection.name,
                selected = collection.id == shown,
                onSelect = { onShow(collection.id) },
                tag = "sendCardCollection.${collection.id}",
            )
        }
    }
}

/**
 * A collection's name (or a part's, on a collection's page) on a pill: card stock, or wax red while it's shown, and then
 * scrolled into view. It's drawn 36 dp tall and takes touches across 48.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun CardPill(
    name: String,
    selected: Boolean,
    onSelect: () -> Unit,
    tag: String,
) {
    val inView = remember { BringIntoViewRequester() }
    var size by remember { mutableStateOf(IntSize.Zero) }
    // The row's margin stays beside it, as at either end of the row.
    val margin = with(LocalDensity.current) { Spacing.s4.toPx() }
    LaunchedEffect(selected, size) {
        if (selected && size != IntSize.Zero) inView.bringIntoView(Rect(-margin, 0f, size.width + margin, size.height.toFloat()))
    }
    Box(
        modifier =
            Modifier
                .onSizeChanged { size = it }
                .bringIntoViewRequester(inView)
                .minimumInteractiveComponentSize()
                .heightIn(min = 36.dp)
                .clip(CircleShape)
                .background(if (selected) PantopusColors.cardWax else PantopusColors.cardField)
                .then(if (selected) Modifier else Modifier.border(1.dp, PantopusColors.cardFieldEdge, CircleShape))
                .selectable(selected = selected, role = Role.Tab, onClick = onSelect)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            name,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (selected) PantopusColors.cardWaxText else PantopusColors.cardTextBody,
            maxLines = 1,
        )
    }
}

/** Pictures in a row of Pick a card: two, so each is large enough to see and its caption has two full lines. */
private const val PICK_COLUMNS = 2

/**
 * The pictures two across. With collections, a screen reader names the grid after the collection ([label]) and reads
 * it as a grid.
 */
@Composable
private fun DesignGrid(
    designs: List<HolidayCardDesign>,
    label: String?,
    chosen: String?,
    onTap: (String) -> Unit,
) {
    val rows = designs.chunked(PICK_COLUMNS)
    Column(
        modifier =
            Modifier
                .then(
                    if (label != null) {
                        Modifier.semantics {
                            contentDescription = label
                            collectionInfo = CollectionInfo(rowCount = rows.size, columnCount = PICK_COLUMNS)
                        }
                    } else {
                        Modifier
                    },
                ).selectableGroup(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s5),
    ) {
        rows.forEachIndexed { rowIndex, row ->
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s4)) {
                row.forEachIndexed { columnIndex, design ->
                    DesignTile(
                        design = design,
                        selected = design.id == chosen,
                        onTap = { onTap(design.id) },
                        modifier =
                            Modifier
                                .weight(1f)
                                .then(
                                    if (label != null) {
                                        Modifier.semantics { collectionItemInfo = CollectionItemInfo(rowIndex, 1, columnIndex, 1) }
                                    } else {
                                        Modifier
                                    },
                                ),
                    )
                }
                repeat(PICK_COLUMNS - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** One picture in the grid with its caption; chosen: a wax-red ring and a check. */
@Composable
private fun DesignTile(
    design: HolidayCardDesign,
    selected: Boolean,
    onTap: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.md))
                .selectable(selected = selected, role = Role.RadioButton, onClick = onTap)
                .padding(Spacing.s1)
                .testTag("sendCardDesign.${design.id}"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PickPicture(design, selected)
        // Two across, a caption has two full lines; at the largest text it wraps on rather than being cut.
        Text(
            design.caption,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.cardTextBody,
            textAlign = TextAlign.Center,
            modifier = Modifier.heightIn(min = 36.dp),
        )
    }
}

/**
 * A picture as Pick a card draws it, at its own shape on its paper, in a shadow: chosen, a wax-red ring and a check.
 * [thumb]: the small copy only, as the grid uses. Otherwise (the shelves' larger cards) the small copy first and the
 * large one over it once it's loaded, except while Data Saver holds the app back.
 */
@Composable
internal fun PickPicture(
    design: HolidayCardDesign,
    selected: Boolean,
    thumb: Boolean = true,
) {
    val context = LocalContext.current
    val large = !thumb && !HolidayCardArt.dataSaverOn(context)
    val shape = RoundedCornerShape(3.dp)
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .aspectRatio(HolidayCardArt.pictureAspect(design.id, design.height))
                .shadow(if (selected) 6.dp else 4.dp, shape)
                .clip(shape)
                .background(HolidayCardArt.paper(design.paper))
                // A zero-width border would still draw a hairline: the ring only when it's chosen.
                .then(if (selected) Modifier.border(3.dp, PantopusColors.cardWax, shape) else Modifier),
    ) {
        AsyncImage(
            model = HolidayCardArt.picture(design.id, thumb = true),
            contentDescription = null,
            contentScale = ContentScale.FillBounds,
            modifier = Modifier.fillMaxSize().padding(if (selected) 3.dp else 0.dp),
        )
        if (large) {
            AsyncImage(
                model = HolidayCardArt.picture(design.id, thumb = false),
                contentDescription = null,
                contentScale = ContentScale.FillBounds,
                modifier = Modifier.fillMaxSize().padding(if (selected) 3.dp else 0.dp),
            )
        }
        if (selected) {
            Box(
                modifier =
                    Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .size(24.dp)
                        .clip(CircleShape)
                        .background(PantopusColors.cardWax),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.Check, contentDescription = null, size = 14.dp, tint = PantopusColors.cardWaxText)
            }
        }
    }
}

// ── Step 3: write on the back ────────────────────────────────

/** Beside "Sign your name": what's beside FROM, or that the account couldn't keep the signature (founder, 2026-11-16). */
private fun signHint(
    signature: CardSignature?,
    keeping: CardSignKeeping?,
    fromName: String,
): String =
    when {
        keeping?.state?.keepFailed == true ->
            "This card is signed, but your signature couldn’t be kept for next time. Sign again to try once more."
        signature != null && signature == keeping?.saved -> "Your saved signature is beside FROM."
        signature != null -> "Signed beside FROM."
        else -> "Or leave ${fromName.trim().substringBefore(' ')} typed."
    }

/** The back of the chosen card as the writing surface; "Turn it over" shows the picture; the letters counted. */
@Composable
internal fun WriteStep(
    design: HolidayCardDesign,
    year: Int,
    fromName: String,
    to: CardRecipient?,
    limit: Int,
    message: String,
    onMessage: (String) -> Unit,
    onNext: () -> Unit,
    /** Signed beside FROM (plan 8.2), or null for the typed first name. */
    signature: CardSignature? = null,
    /** The server keeps signatures (`GET /api/mailbox/cards` `signature`, launch key `card_table`). */
    canSign: Boolean = false,
    onSignature: (CardSignature?) -> Unit = {},
    /** The account keeps one signature for the next cards (`signature.saves`); null: no "Keep this signature" box. */
    keeping: CardSignKeeping? = null,
    /** The card's own photo (memories plan step 4); "Add a photo" shows when [photos] can be added to this card. */
    photo: CardPhotoDraft? = null,
    /** A photo card's frame and caption (cards-next 4.2): its front is [photo] in that frame. */
    front: MailCardFront? = null,
    frontPhoto: CardPrintPhoto? = null,
    photos: CardPhotoCalls? = null,
    /** The card's voice greeting (memories plan step 7); "Record a greeting" shows when [voices] can be added. */
    voice: CardVoiceDraft? = null,
    voices: CardVoiceCalls? = null,
    /** No bought stamp left (`media.bought_stamp` "buy"): both buttons open the stamp books, with the line under them. */
    buyStamp: (() -> Unit)? = null,
    /** Under the photo and greeting buttons: why they open the stamp books, or the free photo cards line. */
    mediaWords: CardMediaWords = CardMediaWords(buyStamp = buyStamp != null),
    /** "Help me write it" (`GET /api/mailbox/cards` `note_help`, the server's launch key `card_note_help`); null: no button. */
    noteHelp: CardNoteHelper? = null,
) {
    // The card's width as it's written on: the note's leaves are worked out at it (plan Part 9).
    var cardWidth by remember { mutableIntStateOf(0) }
    var showBack by rememberSaveable { mutableStateOf(true) }
    var signing by rememberSaveable { mutableStateOf(false) }
    val focusManager = LocalFocusManager.current
    val count = message.letterCount()
    // The grey example line: one person by first name; a list of two or more names no one.
    val greeting =
        when (to) {
            is CardRecipient.Person -> to.firstName
            is CardRecipient.Several -> "friends"
            else -> "friend"
        }
    val shape = RoundedCornerShape(3.dp)
    Column(modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3)) {
        HolidayCardFlip(
            showBack = showBack,
            modifier = Modifier.fillMaxWidth().onSizeChanged { cardWidth = it.width },
            front = {
                HolidayCardFront(
                    design = design.id,
                    caption = design.caption,
                    paper = design.paper,
                    year = year,
                    pictureHeight = design.height,
                    modifier = Modifier.shadow(10.dp, shape).clip(shape),
                    front = front,
                    frontPhoto = frontPhoto,
                )
            },
            back = {
                HolidayCardBack(
                    paper = design.paper,
                    fromName = fromName,
                    year = year,
                    modifier = Modifier.shadow(10.dp, shape).clip(shape),
                    // The note as it's typed sizes the pen and its rules (plan Part 1); the writing box draws the words.
                    message = message,
                    design = design.id,
                    signature = signature,
                    writing = { style ->
                        BasicTextField(
                            value = message,
                            onValueChange = onMessage,
                            enabled = showBack,
                            textStyle = style,
                            cursorBrush = SolidColor(PantopusColors.cardNoteInk),
                            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                            modifier =
                                Modifier
                                    .fillMaxSize()
                                    .semantics { contentDescription = "Your note on the back of the card" }
                                    .testTag("sendCardNote"),
                            decorationBox = { inner ->
                                Box {
                                    if (message.isEmpty()) {
                                        Text("Dear $greeting,", style = style.copy(color = PantopusColors.cardNoteInk.copy(alpha = 0.45f)))
                                    }
                                    inner()
                                }
                            },
                        )
                    },
                )
            },
        )
        Row(modifier = Modifier.fillMaxWidth().padding(top = Spacing.s3), verticalAlignment = Alignment.CenterVertically) {
            CardButton(
                if (showBack) "Turn it over" else "Back to writing",
                onClick = {
                    focusManager.clearFocus()
                    showBack = !showBack
                },
                kind = CardButtonKind.Paper,
                fill = false,
                state = if (showBack) "Showing the back" else "Showing the picture",
                modifier = Modifier.testTag("sendCardTurn"),
            )
            Spacer(Modifier.weight(1f))
            Text(
                "$count of $limit letters",
                fontSize = 13.sp,
                fontWeight = if (count >= limit) FontWeight.SemiBold else FontWeight.Normal,
                color = if (count >= limit) PantopusColors.cardWax else DeskInk.quiet,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("sendCardCount"),
            )
        }
        SecondLeafLine(message, design.id, cardWidth)
        if (noteHelp != null) {
            // A note picked there lands on the back, face up.
            CardNoteHelpRow(noteHelp, design.id, to, message, limit, onOpen = { focusManager.clearFocus() }, onPicked = { showBack = true })
        }
        // A photo card's photo is its front (cards-next 4.2): no photo row under its note, as the web.
        MediaUnderTheNote(design, to, fromName, photo, photos.takeIf { front == null }, voice, voices, buyStamp, mediaWords) {
            focusManager.clearFocus()
        }
        if (canSign) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = Spacing.s2),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                CardButton(
                    if (signature != null) "Sign again" else "Sign your name",
                    onClick = {
                        focusManager.clearFocus()
                        showBack = true
                        keeping?.onOpened?.invoke()
                        signing = true
                    },
                    kind = CardButtonKind.Paper,
                    fill = false,
                    modifier = Modifier.testTag("sendCardSign"),
                )
                Text(
                    signHint(signature, keeping, fromName),
                    fontSize = 13.sp,
                    color = DeskInk.quiet,
                    modifier = Modifier.weight(1f).testTag("sendCardSignHint"),
                )
            }
        }
        if (signing) {
            CardSignaturePad(
                initial = signature,
                keeping = keeping,
                onDone = { signed, keep ->
                    if (keeping != null) keeping.onSigned(signed, keep) else onSignature(signed)
                    signing = false
                },
                onTyped = {
                    onSignature(null)
                    signing = false
                },
                onClose = { signing = false },
            )
        }
        CardButton(
            "Seal it",
            onClick = {
                focusManager.clearFocus()
                onNext()
            },
            enabled = message.isNotBlank() && photo?.ready != false && voice?.ready != false,
            modifier = Modifier.padding(top = Spacing.s5).testTag("sendCardSealIt"),
        )
        val waits = sealWaits(message, photo, voice)
        if (waits != null) {
            Text(
                waits,
                fontSize = 13.sp,
                color = DeskInk.quiet,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = Spacing.s2),
            )
        }
    }
}

/** The photo and the voice greeting under the note; with [buyStamp], both open the stamp books and the line says why. */
@Composable
private fun MediaUnderTheNote(
    design: HolidayCardDesign,
    to: CardRecipient?,
    fromName: String,
    photo: CardPhotoDraft?,
    photos: CardPhotoCalls?,
    voice: CardVoiceDraft?,
    voices: CardVoiceCalls?,
    buyStamp: (() -> Unit)?,
    words: CardMediaWords,
    beforeAdd: () -> Unit,
) {
    // On a card by link a photo needs no stamp, so its button doesn't ask for one; the greeting's still does.
    val buyForPhoto = buyStamp.takeIf { words.photoBuysStamp }
    if (photos != null) {
        // A photo shared to Mail from another app's share sheet goes on the card here, as if picked
        // ([ShareInCardPhoto]). Where this card can't take one it waits, and the row says why.
        val context = LocalContext.current
        if (buyForPhoto == null && photo == null) {
            LaunchedEffect(Unit) {
                ShareInCardPhoto.take(context)?.let { file ->
                    photos.onAdd(FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file))
                }
            }
        }
        PhotoUnderTheNote(photo, fromName, photos, buyForPhoto, beforeAdd)
    }
    if (voices != null) {
        VoiceUnderTheNote(
            voice = voice,
            forFirst = (to as? CardRecipient.Person)?.firstName ?: "you",
            fromFirst = fromName.trim().substringBefore(' '),
            gift = CardMood.of(design.number, design.id, design.mood) == CardMood.Reverence,
            calls = voices,
            buyStamp = buyStamp,
            beforeRecord = beforeAdd,
        )
    }
    if (photos != null || voices != null) {
        if (buyStamp != null) MediaNeedsBoughtStamp(words.needsStampLine) else words.freeHint?.let { MediaFreeHint(it) }
    }
}

// ── Step 4: seal it for the day ──────────────────────────────

/**
 * The sealed envelope, when it arrives, and until when it can be taken back and what it costs (plan Part 5). Its two
 * buttons are pinned under the page ([SealFooter]), so they show the moment the step opens; the page keeps [endRoom]
 * at its end so the last line can scroll clear of them.
 */
@Composable
internal fun SealStep(
    cards: HolidayCardsResponse,
    to: CardRecipient,
    design: HolidayCardDesign,
    fromName: String,
    form: SendCardForm,
    onArrival: (String) -> Unit,
    /** Digital stamps left (postage on, once read): this step says what it costs. */
    stamps: StampBalance? = null,
    /** Room at the end of the page for the pinned buttons. */
    endRoom: Dp = 0.dp,
    /** "Let it travel" (travelling card plan Part 2): on or off; null where the server doesn't offer it. */
    travel: Boolean? = null,
    onTravel: (Boolean) -> Unit = {},
) {
    val zone = HolidayCardTimes.zone(cards.timeZone)
    // A thank-you card's own choices (cards-next Wave 5): nothing sealed; a person's narrowed to them.
    val options =
        arrivalOptions(cards.arrivalsFor(design.id), to, form.theirs, cards.improved, cards.thankYouPersonArrivals(design.id))
    LaunchedEffect(options) { if (form.arrival !in options) options.firstOrNull()?.let(onArrival) }
    val several = (to as? CardRecipient.Several)?.entries?.size
    Column(modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3)) {
        Box(modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s2).rotate(1f)) {
            val linkName = envelopeName(form.linkName).takeIf { cards.improved }
            // A thank-you card's cream envelope with its name (cards-next Wave 5).
            val name = cards.thankYouName(design.id)
            MailPiece(envelopePreview(design, fromName, to, sealed = form.arrival == "sealed_christmas", linkName = linkName, name = name))
        }
        if (to is CardRecipient.Several) {
            Text(
                "One envelope for each of the ${to.entries.size} people.",
                fontSize = 14.sp,
                lineHeight = 20.sp,
                color = DeskInk.quiet,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = Spacing.s3).testTag("sendCardEnvelopeCount"),
            )
        }
        // Plan Part 9: at the table the choice is a cream slip on the cloth, with the same three choices.
        Slip(modifier = Modifier.padding(top = Spacing.s6)) {
            Text(
                "When should it arrive?",
                fontSize = 16.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.cardTextStrong,
                modifier = Modifier.semantics { heading() },
            )
            Column(
                modifier = Modifier.padding(top = 10.dp).selectableGroup(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                options.forEach { arrival ->
                    val (title, detail) = arrivalChoice(arrival, cards, to, form.theirs?.nextRoundOn, zone)
                    ArrivalChoice(
                        title,
                        detail,
                        selected = form.arrival == arrival,
                        tag = "sendCardArrival.$arrival",
                    ) { onArrival(arrival) }
                }
            }
            // On the same paper, under the arrival choices (travelling card plan Part 2).
            travel?.let { on -> TravelChoice(to, on, onTravel, modifier = Modifier.padding(top = 10.dp), improved = cards.improved) }
        }
        // Before it's sent there's no knowing their clock; the sent card says the time on this one. Both lines show here,
        // so a sender who skips Look it over has read them (plan Part 5).
        DeskNote(sealNote(to, form.arrival), modifier = Modifier.padding(top = 14.dp))
        StampPostageLine(
            stamps,
            design = design.id,
            modifier = Modifier.padding(top = Spacing.s3),
            count = several ?: 1,
            media = several == null && cards.mediaSpendsBoughtStamp(form),
            mediaCards = several?.let { cards.mediaBoughtCards(form, it) } ?: 0,
            free = cards.goesFree(form),
        )
        Spacer(Modifier.height(endRoom))
    }
}

/**
 * Step 4's buttons pinned at the bottom of "Seal it for the day" (the design check of November 17): "Seal and send", and
 * under it the quiet "Look it over". No panel: the ground fades from clear at the top to its full colour at the main
 * button's middle and stays full from there down, so no word of the page shows behind or under "Look it over" (the
 * re-check of November 17). Why it can't go on shows as one line right above them.
 */
@Composable
internal fun SealFooter(
    to: CardRecipient,
    form: SendCardForm,
    /** Digital stamps left (postage on, once read): none left, the main button is "Get stamps to send". */
    stamps: StampBalance?,
    sealingNow: Boolean,
    onSend: () -> Unit,
    onSealNow: () -> Unit,
    onLook: () -> Unit,
    onGetStamps: () -> Unit,
    /** What the page lies on under the buttons: the cloth's colour at the table, else the desk's. */
    ground: Color,
    modifier: Modifier = Modifier,
) {
    // The pinned area's top and the main button's middle, on the screen: the ground is full from that middle down.
    var top by remember { mutableFloatStateOf(0f) }
    var middle by remember { mutableFloatStateOf(0f) }
    CompositionLocalProvider(LocalOnCloth provides LaunchFeatures.cardTable) {
        Column(
            modifier =
                modifier
                    .fillMaxWidth()
                    .onGloballyPositioned { top = it.positionInRoot().y }
                    .drawBehind {
                        val full = if (size.height > 0f) ((middle - top) / size.height).coerceIn(0.05f, 1f) else 1f
                        drawRect(Brush.verticalGradient(0f to ground.copy(alpha = 0f), full to ground, 1f to ground))
                    }.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = Spacing.s4)
                    .testTag("sendCardSealPinned"),
        ) {
            form.sealNotice?.let { PinnedProblem(it) }
            SealStepButtons(
                to,
                form,
                needsStamps = stamps?.available == 0,
                sealingNow,
                onSend,
                onSealNow,
                onLook,
                onGetStamps,
                mainModifier = Modifier.onGloballyPositioned { middle = it.positionInRoot().y + it.size.height / 2f },
            )
        }
    }
}

/**
 * Step 4's two buttons (plan 5.1): "Seal and send" ("Seal it and get the link", "Seal and send 3 cards"; "Get stamps to
 * send" with none left), and under it the quiet "Look it over", which isn't offered when the server can't show it.
 */
@Composable
private fun SealStepButtons(
    to: CardRecipient,
    form: SendCardForm,
    needsStamps: Boolean,
    sealingNow: Boolean,
    onSend: () -> Unit,
    onSealNow: () -> Unit,
    onLook: () -> Unit,
    onGetStamps: () -> Unit,
    /** The main button's place is read from here, for the ground behind the buttons. */
    mainModifier: Modifier = Modifier,
) {
    val chosen = form.arrival != null
    val busy = form.previewing || form.sending
    CardButton(
        sealNowLabel(to, needsStamps),
        onClick =
            when {
                needsStamps -> onGetStamps
                // The server can't show the look: it seals and sends from here, as before.
                form.lookUnavailable && to !is CardRecipient.Several -> onSend
                else -> onSealNow
            },
        enabled = chosen && (needsStamps || !busy || sealingNow),
        busy = !needsStamps && (form.sending || (form.previewing && sealingNow)),
        modifier = mainModifier.heightIn(min = 52.dp).testTag("sendCardSend"),
    )
    if (!form.lookUnavailable) {
        CardButton(
            "Look it over",
            onClick = onLook,
            kind = CardButtonKind.Words,
            enabled = chosen && !(busy && sealingNow),
            busy = form.previewing && !sealingNow,
            modifier = Modifier.padding(top = Spacing.s1).testTag("sendCardLookOver"),
        )
    }
}

/** The main button's words on step 4: Look it over's own (plan 5.1). */
private fun sealNowLabel(
    to: CardRecipient,
    needsStamps: Boolean,
): String {
    val several = (to as? CardRecipient.Several)?.entries?.size
    return when {
        needsStamps -> "Get stamps to send"
        several == 1 -> "Seal and send 1 card"
        several != null -> "Seal and send $several cards"
        to is CardRecipient.Link -> "Seal it and get the link"
        else -> "Seal and send"
    }
}

/**
 * The arrivals open for who it's for: a person's by their clock once read ([theirs]), an address's or a link's by the
 * sender's. By email every choice the server offers ([HolidayCardArrivals.emailAll]); a link keeps its two.
 */
internal fun arrivalOptions(
    arrivals: HolidayCardArrivals,
    to: CardRecipient,
    theirs: HolidayCardArrivalsFor?,
    /** The card improvements are on: a person can have it right away too (Wave 3.3). A list is unchanged. */
    improved: Boolean = false,
    /** A thank-you card's choices for a person (cards-next Wave 5): theirs are narrowed to these. */
    personOnly: List<String>? = null,
): List<String> {
    val byEmail = arrivals.emailAll ?: arrivals.email
    return when (to) {
        is CardRecipient.Person ->
            personArrivals(arrivals, theirs, improved).let { got ->
                personOnly?.let { only -> got.filter { it in only }.ifEmpty { only } } ?: got
            }
        // A list's one choice, by the sender's clock; each card is checked by its own person's on Look it over.
        // A person on a list has no "now" (the server sends it with the next morning mail), so it isn't offered there
        // (a thank-you card's choices carry one, cards-next Wave 5).
        is CardRecipient.Several ->
            if (to.entries.any { it is CardRecipient.Person }) {
                arrivals.person.filter { it != "now" }.ifEmpty { arrivals.person }
            } else {
                byEmail
            }
        is CardRecipient.Email -> byEmail
        else -> arrivals.link ?: arrivals.email
    }
}

/** Until when it can be taken back. Before it's sent there's no knowing their clock; the sent card says the time. */
private fun sealNote(
    to: CardRecipient,
    arrival: String?,
): String =
    when {
        comesRightAway(to, arrival) -> RIGHT_AWAY_NO_TAKE_BACK
        else -> sealNote(to)
    }

private fun sealNote(to: CardRecipient): String =
    when (to) {
        is CardRecipient.Several -> listSealNote(to.entries)
        is CardRecipient.Person -> "You can take it back until the carrier picks it up at 7 a.m. their time."
        else -> "You can take it back until they save it to a mailbox."
    }

/** One way it can arrive, as a radio choice on card stock. */
@Composable
private fun ArrivalChoice(
    title: String,
    detail: String,
    selected: Boolean,
    tag: String,
    onSelect: () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.cardField)
                .border(if (selected) 2.dp else 1.dp, if (selected) PantopusColors.cardWax else PantopusColors.cardListEdge, shape)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onSelect)
                .padding(14.dp)
                .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        RadioButton(
            selected = selected,
            onClick = null,
            colors = RadioButtonDefaults.colors(selectedColor = PantopusColors.cardWax, unselectedColor = PantopusColors.cardTextQuiet),
            modifier = Modifier.padding(top = 2.dp).size(20.dp),
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(title, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.cardTextStrong)
            Text(detail, fontSize = 13.sp, lineHeight = 18.sp, color = PantopusColors.cardTextQuiet)
        }
    }
}

/**
 * "Let it travel" (travelling card plan Part 2, decision D5): one row under the arrival choices, on to begin with. Off,
 * the card is an ordinary card and nothing about it is public.
 */
@Composable
private fun TravelChoice(
    to: CardRecipient,
    on: Boolean,
    onChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    /** The card improvements are on: "Let this card travel", with what passing it on shows (Wave 3.4). */
    improved: Boolean = false,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.cardField)
                .border(1.dp, PantopusColors.cardListEdge, shape)
                .toggleable(value = on, role = Role.Switch, onValueChange = onChange)
                .padding(14.dp)
                .testTag("sendCardTravel"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                if (improved) TRAVEL_TITLE else "Let it travel",
                fontSize = 15.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.cardTextStrong,
            )
            Text(
                if (improved) TRAVEL_LINE else travelSentence(to),
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = PantopusColors.cardTextQuiet,
            )
        }
        Switch(
            checked = on,
            onCheckedChange = null,
            colors =
                SwitchDefaults.colors(
                    checkedTrackColor = PantopusColors.cardWax,
                    checkedThumbColor = PantopusColors.cardField,
                    uncheckedTrackColor = PantopusColors.cardFieldEdge,
                    uncheckedThumbColor = PantopusColors.cardField,
                    uncheckedBorderColor = PantopusColors.cardFieldEdge,
                ),
        )
    }
}

/** "Maya can pass this card on. Its towns show on a map, never names." */
private fun travelSentence(to: CardRecipient): String =
    when (to) {
        is CardRecipient.Person -> "${to.firstName} can pass this card on. Its towns show on a map, never names."
        else -> "They can pass this card on. Its towns show on a map, never names."
    }

/**
 * A choice's title and its sentence. Their mail comes at 7 a.m. where they live: never turned into this clock's time.
 * [theirDay] is the day of that mail by their clock (from the server once it's read; until then, the sender's next
 * morning).
 */
private fun arrivalChoice(
    arrival: String,
    cards: HolidayCardsResponse,
    to: CardRecipient,
    theirDay: String?,
    zone: ZoneId,
): Pair<String, String> {
    if (to is CardRecipient.Several) return listChoice(arrival, cards, to.entries, zone)
    val day = HolidayCardTimes.shortDay(theirDay ?: cards.nextRoundAt, zone)
    val name = (to as? CardRecipient.Person)?.firstName ?: "they"
    if (to is CardRecipient.Link) return guestChoice(arrival, cards, byLink = true, zone) ?: linkChoice(arrival)
    if (to is CardRecipient.Email) {
        (guestChoice(arrival, cards, byLink = false, zone) ?: emailLaterChoice(arrival, cards, zone))?.let { return it }
    }
    return when (arrival) {
        "next_morning" -> "With the morning mail" to "$day, about 7 a.m. where $name lives. They can open it right away."
        "sealed_christmas" ->
            "Sealed until Christmas" to
                if (to is CardRecipient.Email) {
                    "They get an email now. Once they join with that address, it waits in their mailbox with a “Do not open " +
                        "until Christmas” seal. It opens on December 25."
                } else {
                    "It comes with the $day morning mail and waits in their mailbox with a “Do not open until Christmas” seal. " +
                        "It opens on December 25."
                }
        "christmas_morning" ->
            "On Christmas morning" to "${HolidayCardTimes.shortDay(cards.christmasMorningAt, zone)}, with the 7 a.m. mail."
        // To a person, offered only while the card improvements are on (Wave 3.3).
        else ->
            if (to is CardRecipient.Person) {
                RIGHT_AWAY_TO_PERSON
            } else {
                "Right away, by email" to "They get an email now and can open it once they join with that address."
            }
    }
}

/**
 * By email, the two choices whose email goes later: at the sender's next 7 a.m. or at 7 a.m. on Christmas morning, both on
 * the sender's clock (the other person's isn't known). Null for the others, which keep their words.
 */
private fun emailLaterChoice(
    arrival: String,
    cards: HolidayCardsResponse,
    zone: ZoneId,
): Pair<String, String>? {
    val (title, at) =
        when (arrival) {
            "next_morning" -> "With the morning mail" to cards.nextRoundAt
            "christmas_morning" -> "On Christmas morning" to cards.christmasMorningAt
            else -> return null
        }
    val detail = "We email them ${HolidayCardTimes.emailGoesAt(at, zone)}, your time. They can open it once they join with that address."
    return title to detail
}

/**
 * The sentence a list with people adds for its addresses. Where the server offers every email choice
 * ([HolidayCardArrivals.emailAll]) an address keeps the list's choice, its email at the sender's 7 a.m. or on Christmas
 * morning; otherwise its email goes now, sealed until Christmas for both Christmas choices.
 */
private fun listEmailSentence(
    arrival: String,
    cards: HolidayCardsResponse,
    zone: ZoneId,
): String {
    val later = if (arrival == "christmas_morning") cards.christmasMorningAt else cards.nextRoundAt
    return when {
        arrival == "sealed_christmas" -> " People not on Pantopus get the email now; their card opens on Christmas morning."
        cards.arrivals.emailAll != null -> " People not on Pantopus get the email ${HolidayCardTimes.emailGoesAt(later, zone)}, your time."
        arrival == "next_morning" -> " People not on Pantopus get the email right away."
        else -> " People not on Pantopus get the email now; their card opens on Christmas morning."
    }
}

/**
 * A list's one choice, as each card reads it: every person's by their own clock (the days differ, so none is named). A
 * list of only addresses reads as one card by email; with people, [listEmailSentence] says how its addresses get theirs.
 */
private fun listChoice(
    arrival: String,
    cards: HolidayCardsResponse,
    entries: List<CardRecipient>,
    zone: ZoneId,
): Pair<String, String> {
    val people = entries.any { it is CardRecipient.Person }
    val emails = entries.any { it is CardRecipient.Email }
    if (!people && cards.arrivals.emailAll != null) {
        (guestChoice(arrival, cards, byLink = false, zone) ?: emailLaterChoice(arrival, cards, zone))?.let { return it }
    }
    if (!people) {
        return if (arrival == "sealed_christmas") {
            "Sealed until Christmas" to
                "They get an email now. Once they join with that address, it waits in their mailbox with a “Do not open " +
                "until Christmas” seal. It opens on December 25."
        } else {
            "Right away, by email" to "They get an email now and can open it once they join with that address."
        }
    }
    val byEmail = if (emails) listEmailSentence(arrival, cards, zone) else ""
    return when (arrival) {
        "sealed_christmas" ->
            "Sealed until Christmas" to
                "It comes with each person’s next 7 a.m. mail and waits in their mailbox with a “Do not open until " +
                "Christmas” seal. It opens on December 25.$byEmail"
        "christmas_morning" ->
            "On Christmas morning" to
                "${HolidayCardTimes.shortDay(cards.christmasMorningAt, zone)}, with the 7 a.m. mail where each person lives.$byEmail"
        else -> "With the morning mail" to "With each person’s next 7 a.m. mail, where they live. They can open it right away.$byEmail"
    }
}

/** The take-back note for a list: each card comes back on its own. */
internal fun listSealNote(entries: List<CardRecipient>): String {
    val people = entries.any { it is CardRecipient.Person }
    val emails = entries.any { it is CardRecipient.Email }
    return when {
        people && emails ->
            "You can take each card back until the carrier picks it up at 7 a.m. their time, or by email until they save it to a mailbox."
        people -> "You can take each card back until the carrier picks it up at 7 a.m. their time."
        else -> "You can take each card back until they save it to a mailbox."
    }
}

/** A card by link: it's ready as soon as it's sealed, and the same two choices as by email. */
private fun linkChoice(arrival: String): Pair<String, String> =
    if (arrival == "sealed_christmas") {
        "Sealed until Christmas" to
            "Once they open your link and join, it waits in their mailbox with a “Do not open until Christmas” seal. It " +
            "opens on December 25."
    } else {
        "Right away" to "They can open it as soon as they open your link and join."
    }

/** The red envelope as it will go: from the sender, to them, sealed when it waits for Christmas. No postmark yet. */
private fun envelopePreview(
    design: HolidayCardDesign,
    fromName: String,
    to: CardRecipient,
    sealed: Boolean,
    /** A link's name on its envelope (the card improvements, Wave 3.2); none: the envelope has no name. */
    linkName: String? = null,
    /** A thank-you card's name: its cream envelope says so (cards-next Wave 5). */
    name: String? = null,
): MailPieceModel =
    MailPieceModel(
        id = "preview-${design.id}",
        kind = MailKind.Letter,
        from = fromName,
        fromLine = null,
        to = if (to is CardRecipient.Link) linkName else ((to as? CardRecipient.Several)?.entries?.firstOrNull() ?: to).label,
        toLine = null,
        sender = MailSender.Neighbor,
        opened = false,
        special = false,
        fade = 1f,
        postmarkTown = null,
        postmarkDay = "",
        postmarkYear = "",
        stamp = MailStamp.forCard(design.number, design.id) ?: MailStamp.forPiece(design.id),
        note = null,
        meta = "",
        accessibilityLabel =
            "${(name ?: CHRISTMAS_CARD).replaceFirstChar { it.uppercase() }} from $fromName to ${to.label}" +
                if (sealed) ", sealed until Christmas morning." else ", in its envelope.",
        card = MailPieceCard(design = design.id, sealed = sealed, name = name),
    )

/** "Not on Pantopus yet?" with the card table (plan 11.6), as before without it. */
private fun notOnPantopusYet(many: Boolean): String {
    val yet = if (LaunchFeatures.cardTable) " yet" else ""
    return if (many) "Not on Pantopus$yet? Add their email" else "Not on Pantopus$yet? Send it to their email"
}

/**
 * Under the writing box while the note will go over two leaves (plan Part 9): the box itself stays as it is, and the
 * reader turns the first leaf over.
 */
@Composable
private fun SecondLeafLine(
    message: String,
    design: String,
    cardWidth: Int,
) {
    if (!LaunchFeatures.cardTable || !rememberSecondLeaf(message, design, cardWidth)) return
    Text(
        "This note runs onto a second leaf.",
        fontSize = 13.sp,
        color = DeskInk.quiet,
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = Spacing.s1)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .testTag("sendCardSecondLeaf"),
    )
}
