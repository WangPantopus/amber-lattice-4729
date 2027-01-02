@file:Suppress("PackageNaming", "MatchingDeclarationName", "TooManyFunctions")

package app.pantopus.android.ui.screens.trades

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/*
 * "A trade" in the offer sheet: my own things on sale, money I hand over myself if I like, and a note.
 */

/** Who sells it, as the form calls them: their first name, else "the seller". */
internal fun ListingDto.sellerFirstName(): String =
    creator?.resolvedDisplayName()?.substringBefore(' ')?.takeIf { it.isNotBlank() } ?: "the seller"

/** "Walnut floor lamp · Theo asks $60", at the top of the offer sheet. */
@Composable
internal fun TradeItemHead(listing: ListingDto) {
    val name = listing.sellerFirstName()
    val who = name.replaceFirstChar { it.uppercase() }
    val line =
        when {
            listing.isFree == true -> "Free"
            (listing.price ?: 0.0) > 0 -> "$who asks ${tradeMoney(listing.price ?: 0.0)}"
            else -> ""
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(CARD)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, CARD)
                .padding(Spacing.s3)
                .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        TradePicture(listing.mediaUrls?.firstOrNull())
        Column(modifier = Modifier.weight(1f)) {
            Text(
                listing.title ?: "This item",
                fontSize = 16.sp,
                lineHeight = 21.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            if (line.isNotEmpty()) Text(line, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

@Composable
@Suppress("LongParameterList")
internal fun TradeForm(
    listing: ListingDto,
    viewModel: ListingTradesViewModel,
    /** The item, and "Money" or "A trade", as the sheet draws them for both ways. */
    header: @Composable ColumnScope.() -> Unit,
    onSent: () -> Unit,
    onListSomething: () -> Unit,
) {
    val mine by viewModel.myThings.collectAsStateWithLifecycle()
    val send by viewModel.sending.collectAsStateWithLifecycle()
    var picked by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var cash by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    var search by rememberSaveable { mutableStateOf("") }
    val scroll = rememberScrollState()
    LaunchedEffect(listing.id) { viewModel.loadMyThings() }
    // A refusal stands at the top of the form: whoever pressed Send at its end is taken to it.
    LaunchedEffect(send.error) { if (send.error != null) scroll.animateScrollTo(0) }

    val things = (mine as? MyThingsState.Ready)?.things.orEmpty()
    val chosen = things.filter { it.id in picked }
    val money = tradeAmount(cash)
    val invalidAmount = cash.isNotEmpty() && money == null
    val first = listing.sellerFirstName()
    val firstUpper = first.replaceFirstChar { it.uppercase() }

    Column(modifier = Modifier.fillMaxWidth().testTag("trade.offerSheet")) {
        Column(
            modifier =
                Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(scroll)
                    .padding(horizontal = Spacing.s5),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            header()
            send.error?.let {
                Text(
                    it,
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                    color = PantopusColors.error,
                    modifier = Modifier.testTag("trade.refusal").semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
            listing.tradePreferences?.takeIf { it.isNotBlank() }?.let { WouldLike(firstUpper, it) }
            when (val state = mine) {
                MyThingsState.Loading -> repeat(2) { Shimmer(width = 320.dp, height = 72.dp, cornerRadius = 16.dp) }
                MyThingsState.Failed -> {
                    Text("We couldn’t load your things.", fontSize = 15.sp, color = PantopusColors.appText)
                    CareButton("Try again", viewModel::loadMyThings, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
                }
                is MyThingsState.Ready ->
                    if (state.things.isEmpty()) {
                        NothingToOffer(onListSomething)
                    } else {
                        WhatYouGive(state.things, picked, search, { search = it }) { id ->
                            picked = if (id in picked) picked - id else picked + id
                        }
                        MoneyAndNote(first, cash, { cash = it }, note, { note = it })
                    }
            }
        }
        if (things.isNotEmpty()) {
            SendBar(somethingChosen = chosen.isNotEmpty(), invalidAmount = invalidAmount, sending = send.sending) {
                if (!invalidAmount) viewModel.offer(chosen.map { it.id }, money?.takeIf { it > 0 }, note.trim().ifEmpty { null }, onSent)
            }
        }
    }
}

/** My things on sale, one of them or more; a long list can be searched. */
@Composable
private fun ColumnScope.WhatYouGive(
    things: List<ListingDto>,
    picked: List<String>,
    search: String,
    onSearch: (String) -> Unit,
    onToggle: (String) -> Unit,
) {
    FormHeading("What do you give?")
    Text("One thing or more, from your own things on sale.", fontSize = 14.sp, color = PantopusColors.appTextSecondary)
    if (things.size > SEARCH_FROM) {
        OutlinedTextField(
            value = search,
            onValueChange = onSearch,
            label = { Text("Search your things") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("trade.search"),
        )
    }
    val shown = things.filter { search.isBlank() || it.title.orEmpty().contains(search.trim(), ignoreCase = true) }
    shown.forEach { thing -> MyThing(thing, thing.id in picked) { onToggle(thing.id) } }
    if (shown.isEmpty()) Text("Nothing of yours has those words.", fontSize = 14.sp, color = PantopusColors.appTextSecondary)
}

/** Money on top if I like, a note, and what happens to my things meanwhile. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
@Suppress("UnusedReceiverParameter")
private fun ColumnScope.MoneyAndNote(
    first: String,
    cash: String,
    onCash: (String) -> Unit,
    note: String,
    onNote: (String) -> Unit,
) {
    val amountField = remember { BringIntoViewRequester() }
    var editingAmount by remember { mutableStateOf(false) }
    val invalid = cash.isNotEmpty() && tradeAmount(cash) == null
    // The hint makes the bottom bar taller. Wait for its layout before revealing the whole field.
    LaunchedEffect(editingAmount, invalid) {
        if (editingAmount && invalid) {
            withFrameNanos {}
            withFrameNanos {}
            amountField.bringIntoView()
        }
    }
    FormHeading("Add money, if you like")
    OutlinedTextField(
        value = cash,
        // Keep every keystroke. Dropping a second separator can turn a typo into a different price.
        onValueChange = onCash,
        isError = invalid,
        prefix = { Text("$") },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
        modifier =
            Modifier
                .widthIn(max = 200.dp)
                .bringIntoViewRequester(amountField)
                .onFocusChanged { editingAmount = it.isFocused }
                .testTag("trade.money"),
    )
    TradeNote(PantopusIcon.Info, "You hand it to $first yourself when you meet. It doesn’t go through Pantopus.")
    FormHeading("Note to $first, if you like")
    OutlinedTextField(
        value = note,
        onValueChange = { if (it.length <= NOTE_MAX) onNote(it) },
        minLines = 3,
        maxLines = 6,
        modifier = Modifier.fillMaxWidth().testTag("trade.note"),
    )
    TradeNote(PantopusIcon.Clock, "What you offer stays on sale until $first says yes. Until then you can take your offer back.")
}

@Composable
private fun FormHeading(words: String) =
    Text(
        words,
        fontSize = 17.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() },
    )

/** "Send trade offer", under the list; it waits until something is picked. */
@Composable
private fun SendBar(
    somethingChosen: Boolean,
    invalidAmount: Boolean,
    sending: Boolean,
    onSend: () -> Unit,
) = Column(
    modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = Spacing.s5, vertical = Spacing.s3),
    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
) {
    if (invalidAmount) {
        Text(
            "Enter an amount like 12.50 or 12,50, or leave it blank.",
            fontSize = 14.sp,
            color = PantopusColors.error,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
    } else if (!somethingChosen) {
        Text("Pick at least one thing.", fontSize = 14.sp, color = PantopusColors.appTextSecondary)
    }
    CareButton(
        "Send trade offer",
        onSend,
        Modifier.fillMaxWidth().testTag("trade.send"),
        kind = CareButtonKind.Filled,
        enabled = somethingChosen && !invalidAmount,
        busy = sending,
    )
}

/** "Theo would like: a sturdy stool, plants". */
@Composable
internal fun WouldLike(
    name: String,
    words: String,
) = Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
    PantopusIconImage(PantopusIcon.ArrowRightLeft, contentDescription = null, size = 17.dp, tint = PantopusColors.primary600)
    Text(
        "$name would like: $words",
        fontSize = 14.sp,
        lineHeight = 19.sp,
        color = PantopusColors.appTextStrong,
        modifier = Modifier.weight(1f).testTag("trade.wish"),
    )
}

/** One of my things on sale: chosen or not, more than one may be. */
@Composable
private fun MyThing(
    thing: ListingDto,
    chosen: Boolean,
    onToggle: () -> Unit,
) = Row(
    modifier =
        Modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(if (chosen) PantopusColors.primary50 else PantopusColors.appSurface)
            .border(if (chosen) 2.dp else 1.dp, if (chosen) PantopusColors.primary600 else PantopusColors.appBorder, CARD)
            .toggleable(value = chosen, role = Role.Checkbox) { onToggle() }
            .padding(Spacing.s3)
            .testTag("trade.pick"),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
) {
    TradePicture(thing.mediaUrls?.firstOrNull())
    Column(modifier = Modifier.weight(1f)) {
        Text(
            thing.title ?: "An item",
            fontSize = 16.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        val line =
            when {
                thing.isFree == true -> "On sale for free"
                (thing.price ?: 0.0) > 0 -> "On sale for ${tradeMoney(thing.price ?: 0.0)}"
                else -> "On sale"
            }
        Text(line, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
    }
    Box(
        modifier =
            Modifier
                .size(24.dp)
                .clip(CircleShape)
                .background(if (chosen) PantopusColors.primary600 else PantopusColors.appSurface)
                .border(2.dp, if (chosen) PantopusColors.primary600 else PantopusColors.appBorderStrong, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (chosen) PantopusIconImage(PantopusIcon.Check, contentDescription = null, size = 15.dp, tint = PantopusColors.appTextInverse)
    }
}

@Composable
private fun NothingToOffer(onListSomething: () -> Unit) =
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(CARD)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, CARD)
                .padding(Spacing.s4)
                .testTag("trade.nothing"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            "You have nothing on sale yet",
            fontSize = 17.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        Text(
            "You can trade things that are on sale under your own name. List something first, then come back here.",
            fontSize = 14.sp,
            lineHeight = 19.sp,
            color = PantopusColors.appTextSecondary,
        )
        CareButton("List something", onListSomething, Modifier.fillMaxWidth().testTag("trade.listSomething"), kind = CareButtonKind.Filled)
    }

private val CARD = RoundedCornerShape(16.dp)
private const val SEARCH_FROM = 6

/** Dollars and cents, up to the most that the server takes. */
private fun tradeAmount(raw: String): Double? = raw.replace(',', '.').takeIf(DOLLARS::matches)?.toDoubleOrNull()

private val DOLLARS = Regex("""\d{0,8}(\.\d{0,2})?""")
private const val NOTE_MAX = 500
