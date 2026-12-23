@file:Suppress("MagicNumber")
@file:OptIn(ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.businessmap

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingSubmissionRequest
import app.pantopus.android.data.businessdiscovery.BusinessMapFilters
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.components.AddressSuggestionList
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.rememberAddressSuggestions
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.theme.BusinessMapPalette
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

/** The group chips, in the contract's order (CONTRACT 3): key and label. `other` has no chip. */
internal val BUSINESS_GROUPS =
    listOf(
        "food_drink" to "Food & drink",
        "coffee" to "Coffee",
        "shops" to "Shops",
        "groceries" to "Groceries",
        "home_services" to "Home services",
        "health" to "Health",
        "beauty" to "Beauty",
        "auto" to "Auto",
        "fitness" to "Fitness",
        "pets" to "Pets",
        "kids" to "Kids",
        "professional" to "Professional",
    )

/** One row of chips that scrolls: the twelve groups (one at a time; a second tap clears it), then Open now, On Pantopus and Verified. */
@Composable
internal fun BusinessChips(
    filters: BusinessMapFilters,
    viewModel: BusinessMapViewModel,
    /** Wave D: the sheet lists things to buy or book instead of businesses. */
    showsItems: Boolean = false,
) {
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp).testTag("businessMap.chips"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Chip("Items nearby", showsItems, "businessMap.chip.items", viewModel::toggleItems)
        BUSINESS_GROUPS.forEach {
                (key, label) ->
            Chip(label, key in filters.groups, "businessMap.chip.$key") { viewModel.toggleGroup(key) }
        }
        Chip("Open now", filters.openNow, "businessMap.chip.open_now", viewModel::toggleOpenNow)
        Chip("On Pantopus", filters.onPantopus, "businessMap.chip.on_pantopus", viewModel::toggleOnPantopus)
        Chip("Verified", filters.verified, "businessMap.chip.verified", viewModel::toggleVerified)
    }
}

/** A chip: 44 dp tall, the brand colour when on (the approved screens). */
@Composable
private fun Chip(
    label: String,
    on: Boolean,
    tag: String,
    onToggle: () -> Unit,
) {
    val shape = RoundedCornerShape(percent = 50)
    Box(
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clip(shape)
                .background(if (on) PantopusColors.primary600 else PantopusColors.appSurface)
                .border(1.dp, if (on) PantopusColors.primary600 else PantopusColors.appBorderStrong, shape)
                .toggleable(value = on, role = Role.Checkbox, onValueChange = { onToggle() })
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (on) Color.White else PantopusColors.appText,
            maxLines = 1,
        )
    }
}

/** What the sheet (or the panel) holds: the open card, or the list, or what the map says instead. */
@Composable
@Suppress("CyclomaticComplexMethod") // The card, the list, and each of the list's empty states.
internal fun BusinessSheetBody(
    state: BusinessMapState,
    viewModel: BusinessMapViewModel,
    actions: BusinessCardActions,
    modifier: Modifier,
    onSuggestBusiness: () -> Unit = {},
) {
    val card = state.card
    if (card != null) {
        Column(modifier.verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            BusinessCardView(card, state.distanceOrigin, actions)
        }
        return
    }
    if (state.showsItems) {
        BusinessItemResults(state, viewModel, actions, modifier)
        return
    }
    val context = LocalContext.current
    val list = state.list
    val searching = state.searched != null
    when {
        !searching && state.mapFailed && !state.mode.lists -> LoadFailed(modifier, viewModel)
        !searching && state.mode == BusinessMapMode.ZoomIn ->
            Notice(
                modifier,
                icon = PantopusIcon.Maximize,
                headline = "Zoom in to see businesses",
                body = "Move in on the map, or search for a kind or a name.",
            )
        !searching && state.mode == BusinessMapMode.Cells ->
            Column(modifier.padding(horizontal = 20.dp).testTag("businessMap.cellsHint")) {
                Text("Tap a circle to move in, or search for a kind or a name.", fontSize = 14.sp, color = PantopusColors.appTextSecondary)
            }
        list.rows.isEmpty() && (list.loading || !list.read) && !list.failed -> RowsLoading(modifier)
        list.rows.isEmpty() && list.failed -> LoadFailed(modifier, viewModel)
        list.rows.isEmpty() && state.filters.onPantopus ->
            Notice(
                modifier,
                icon = PantopusIcon.Store,
                headline = "No businesses on Pantopus here yet",
                body = "Know one you'd like to see here? Send them the link to make their free page.",
                cta = "Invite a business",
            ) { context.shareText("${InviteLinks.BUSINESS_INVITE_MESSAGE} ${InviteLinks.businessInviteUrl("")}", "Invite to Pantopus") }
        list.rows.isEmpty() && searching ->
            Column(modifier.verticalScroll(rememberScrollState()).testTag("businessMap.empty")) {
                EmptyState(
                    icon = PantopusIcon.SearchX,
                    headline = "Nothing for “${state.searched}” here",
                    subcopy = "Zoom out to look wider, or try other words.",
                    ctaTitle = "Zoom out",
                    onCta = viewModel::zoomOut,
                )
                SuggestBusinessLink(onSuggestBusiness)
            }
        list.rows.isEmpty() ->
            Column(modifier.verticalScroll(rememberScrollState()).testTag("businessMap.empty")) {
                EmptyState(
                    icon = PantopusIcon.MapPin,
                    headline = "Nothing in view",
                    subcopy = "Move the map or zoom out to see more businesses.",
                    ctaTitle = "Zoom out",
                    onCta = viewModel::zoomOut,
                )
                SuggestBusinessLink(onSuggestBusiness)
            }
        else -> Rows(state, viewModel, actions, modifier, onSuggestBusiness)
    }
}

@Composable
private fun LoadFailed(
    modifier: Modifier,
    viewModel: BusinessMapViewModel,
) {
    Notice(
        modifier,
        PantopusIcon.WifiOff,
        "Couldn't load businesses",
        "Check your connection and try again.",
        "Try again",
        viewModel::retry,
    )
}

@Composable
private fun Rows(
    state: BusinessMapState,
    viewModel: BusinessMapViewModel,
    actions: BusinessCardActions,
    modifier: Modifier,
    onSuggestBusiness: () -> Unit,
) {
    val list = state.list
    val lazy = rememberLazyListState()
    val atEnd by remember {
        derivedStateOf { (lazy.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= lazy.layoutInfo.totalItemsCount - 5 }
    }
    val more by rememberUpdatedState(viewModel::more)
    LaunchedEffect(lazy) { snapshotFlow { atEnd }.distinctUntilChanged().collect { if (it) more() } }
    LazyColumn(state = lazy, modifier = modifier.testTag("businessMap.list"), contentPadding = PaddingValues(bottom = 24.dp)) {
        list.closest?.let { words ->
            item(key = "closest") { ClosestLine(words, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) }
        }
        items(list.rows, key = { it.key }) { pin ->
            BusinessRow(pin, state.distanceOrigin) { viewModel.open(pin, glide = true) }
            (pin as? BusinessPin.OnPantopus)?.business?.matchedItems?.takeIf { state.searched != null }?.let { items ->
                MatchedItemRows(pin.business, items, actions)
            }
            HorizontalDivider(color = PantopusColors.appBorderSubtle, modifier = Modifier.padding(start = 72.dp))
        }
        if (list.hasMore) {
            item(key = "more") { RowSkeleton() }
        }
        item(key = "suggest") { SuggestBusinessLink(onSuggestBusiness) }
        state.attribution?.let { words ->
            item(key = "sources") {
                Text(
                    words,
                    fontSize = 11.sp,
                    color = PantopusColors.appTextMuted,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
                )
            }
        }
    }
}

/** "No matches right here — showing closest near Camas", over a widened search's rows here and in "Order, book & shop". */
@Composable
internal fun ClosestLine(
    words: String,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary50)
                .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }
                .padding(horizontal = 12.dp, vertical = 10.dp)
                .testTag("businessMap.closest"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.MapPin, contentDescription = null, size = 15.dp, tint = PantopusColors.primary700)
        Text(words, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary700)
    }
}

/** A row: the logo or the group's mark, the name, kind and distance, and whether it is open. */
@Composable
private fun BusinessRow(
    pin: BusinessPin,
    origin: BusinessOrigin?,
    onClick: () -> Unit,
) {
    val open =
        when (pin) {
            is BusinessPin.Listing -> pin.openNow
            is BusinessPin.OnPantopus -> pin.business.openNow
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 64.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 16.dp, vertical = 10.dp)
                .testTag("businessMap.row.${pin.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        BusinessRowMark(pin)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                pin.name,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            pinSubtitle(pin, origin)?.let {
                Text(it, fontSize = 14.sp, color = PantopusColors.appTextSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            val tags =
                listOfNotNull(
                    if (pin is BusinessPin.OnPantopus) (if (pin.business.verified) "On Pantopus · Verified" else "On Pantopus") else null,
                    // A live Moment the person may see (CONTRACT 11).
                    if (pin is BusinessPin.OnPantopus && pin.business.liveMomentCount > 0) "Live Moment" else null,
                    when (open) {
                        true -> "Open now"
                        false -> "Closed now"
                        null -> null
                    },
                )
            if (tags.isNotEmpty()) {
                Text(
                    tags.joinToString(" · "),
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color =
                        if (pin is BusinessPin.OnPantopus) {
                            PantopusColors.primary700
                        } else if (open == true) {
                            BusinessMapPalette.open
                        } else {
                            PantopusColors.appTextSecondary
                        },
                    maxLines = 1,
                )
            }
        }
    }
}

/** The list while it is read: rows of the loaded list's shape. */
@Composable
internal fun RowsLoading(modifier: Modifier) {
    Column(modifier.testTag("businessMap.loading")) { repeat(4) { RowSkeleton() } }
}

@Composable
internal fun RowSkeleton() {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Shimmer(width = 40.dp, height = 40.dp, cornerRadius = 20.dp)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Shimmer(width = 180.dp, height = 14.dp)
            Shimmer(width = 120.dp, height = 12.dp)
        }
    }
}

@Composable
internal fun Notice(
    modifier: Modifier,
    icon: PantopusIcon,
    headline: String,
    body: String,
    cta: String? = null,
    onCta: (() -> Unit)? = null,
) {
    Column(modifier.verticalScroll(rememberScrollState()).testTag("businessMap.empty")) {
        EmptyState(icon = icon, headline = headline, subcopy = body, ctaTitle = cta, onCta = onCta)
    }
}

/**
 * The peek deck: one card per business along the bottom while the sheet is at peek; a swipe glides the map to the next
 * business ([onFocus]), a tap opens its card ([onOpen]). Pulse's deck numbers.
 */
@Composable
internal fun BusinessPeekDeck(
    pins: List<BusinessPin>,
    origin: BusinessOrigin?,
    onFocus: (BusinessPin) -> Unit,
    onOpen: (BusinessPin) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (pins.isEmpty()) return
    val pager = rememberPagerState { pins.size }
    val focus by rememberUpdatedState(onFocus)
    val cards by rememberUpdatedState(pins)
    LaunchedEffect(pager) {
        // The card in front when a swipe began. Only a swipe moves the map: a list read again after the map moved also
        // puts another card in front, and following that one would take the map back.
        var from: String? = null
        snapshotFlow { pager.isScrollInProgress }.collect { swiping ->
            val front = cards.getOrNull(pager.currentPage)
            if (swiping) {
                from = front?.key
            } else if (from != null && front != null && front.key != from) {
                focus(front)
            }
        }
    }
    HorizontalPager(
        state = pager,
        contentPadding = PaddingValues(horizontal = 24.dp),
        pageSpacing = Spacing.s3,
        key = { pins.getOrNull(it)?.key ?: it },
        // Pulse's 112 dp, taller with large text so a card's second line is never cut.
        modifier = modifier.fillMaxWidth().heightIn(min = 112.dp).testTag("businessMap.deck"),
    ) { page ->
        pins.getOrNull(page)?.let { pin -> DeckCard(pin, origin) { onOpen(pin) } }
    }
}

@Composable
private fun DeckCard(
    pin: BusinessPin,
    origin: BusinessOrigin?,
    onOpen: () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 100.dp)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(Spacing.s3)
                .testTag("businessMap.deck.${pin.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        BusinessRowMark(pin)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                pin.name,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            val second =
                listOfNotNull(
                    if (pin is BusinessPin.OnPantopus) "On Pantopus" else null,
                    if (pin is BusinessPin.OnPantopus && pin.business.liveMomentCount > 0) "Live Moment" else null,
                    pinSubtitle(pin, origin),
                ).joinToString(" · ")
            if (second.isNotEmpty()) {
                Text(second, fontSize = 13.sp, color = PantopusColors.appTextSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** The report kinds (CONTRACT 8), in the words a person reads. */
private val REPORT_KINDS =
    listOf(
        "closed" to "It's closed for good",
        "wrong_place" to "It's in the wrong place",
        "not_a_business" to "It isn't a business",
        "duplicate" to "It's listed twice",
        "remove_my_listing" to "It's my business: remove it",
        "other" to "Something else",
    )

/** Report a listing: what's wrong, and a few words if the person wants (CONTRACT 8). */
@Composable
internal fun BusinessReportSheet(
    name: String,
    onSend: (kind: String, note: String?) -> Unit,
    onDismiss: () -> Unit,
) {
    var kind by rememberSaveable { mutableStateOf<String?>(null) }
    var note by rememberSaveable { mutableStateOf("") }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.sheetKeyboardRules().testTag("businessMap.report"),
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 24.dp).verticalScroll(rememberScrollState())) {
            Text(
                "What's wrong with $name?",
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            Text(
                "We check each report before anything changes.",
                fontSize = 14.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(top = 4.dp, bottom = 8.dp),
            )
            Column(Modifier.selectableGroup()) {
                REPORT_KINDS.forEach { (key, words) ->
                    Row(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .selectable(selected = kind == key, role = Role.RadioButton) { kind = key }
                                .testTag("businessMap.report.$key"),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(
                            selected = kind == key,
                            onClick = null,
                            colors = RadioButtonDefaults.colors(selectedColor = PantopusColors.primary600),
                        )
                        Spacer(Modifier.size(8.dp))
                        Text(words, fontSize = 16.sp, color = PantopusColors.appText)
                    }
                }
            }
            val box = RoundedCornerShape(12.dp)
            Box(
                modifier =
                    Modifier
                        .padding(top = 8.dp)
                        .fillMaxWidth()
                        .heightIn(min = 88.dp)
                        .clip(box)
                        .border(1.dp, PantopusColors.appBorderStrong, box)
                        .keepsKeyboard()
                        .padding(12.dp),
            ) {
                if (note.isEmpty()) Text("Anything to add? (optional)", fontSize = 15.sp, color = PantopusColors.appTextMuted)
                BasicTextField(
                    value = note,
                    onValueChange = { note = it.take(500) },
                    textStyle = TextStyle(fontSize = 15.sp, color = PantopusColors.appText),
                    cursorBrush = SolidColor(PantopusColors.primary600),
                    modifier =
                        Modifier.fillMaxWidth().semantics { contentDescription = "Anything to add" }.testTag(
                            "businessMap.report.note",
                        ),
                )
            }
            val ready = kind != null
            CardButton(
                "Send report",
                primary = ready,
                modifier = Modifier.padding(top = 16.dp).fillMaxWidth(),
                onClick = { kind?.let { onSend(it, note) } },
            )
        }
    }
}

/** Subtle footer link to suggest a missing physical commercial storefront (business-catalog-v2 Step 6a). */
@Composable
private fun SuggestBusinessLink(onClick: () -> Unit) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 20.dp, vertical = 10.dp)
                .testTag("businessMap.list.suggest"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "Missing a local business? Suggest it",
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
        )
    }
}

private val SUGGEST_GROUPS = BUSINESS_GROUPS + ("other" to "Other business")

private fun isWholeAddress(
    street: String,
    city: String,
    state: String,
    zipcode: String,
): Boolean =
    street.length >= 3 &&
        city.length >= 2 &&
        state.length == 2 &&
        state.all { it.isLetter() } &&
        zipcode.length == 5 &&
        zipcode.all { it.isDigit() }

/**
 * Lightweight bottom sheet for suggesting a missing physical storefront (business-catalog-v2 Step 6a). The street field
 * suggests addresses, the ones around [near] (the middle of the map) first; picking one fills the city, state and ZIP.
 */
@Composable
@Suppress("LongMethod")
internal fun BusinessSuggestSheet(
    initialName: String?,
    near: ReinventedPoint?,
    onSubmit: suspend (BusinessListingSubmissionRequest) -> Result<Unit>,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val addressSuggestions = rememberAddressSuggestions(near = near?.let { it.latitude to it.longitude })
    var name by rememberSaveable { mutableStateOf(initialName?.trim().orEmpty()) }
    var categoryGroup by rememberSaveable { mutableStateOf("food_drink") }
    var street by rememberSaveable { mutableStateOf("") }
    var city by rememberSaveable { mutableStateOf("") }
    var stateCode by rememberSaveable { mutableStateOf("") }
    var zipcode by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var website by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    val cleanState = stateCode.trim().uppercase()
    val cleanZip = zipcode.trim()
    val ready = name.trim().length >= 2 && isWholeAddress(street.trim(), city.trim(), cleanState, cleanZip)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.sheetKeyboardRules().testTag("businessMap.suggest"),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 24.dp)
                    .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                "Suggest a missing business",
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            Text(
                "Add a public commercial storefront that isn't on the map yet. Residential addresses are not listed.",
                fontSize = 14.sp,
                color = PantopusColors.appTextSecondary,
            )
            SuggestField("Business name *", name, "e.g. Riverfront Roasters", "businessMap.suggest.name") {
                name = it.take(160)
            }
            Text("Category *", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                SUGGEST_GROUPS.forEach { (key, label) ->
                    Chip(label, categoryGroup == key, "businessMap.suggest.cat.$key") { categoryGroup = key }
                }
            }
            SuggestField("Street address *", street, "e.g. 1700 Main St", "businessMap.suggest.street") {
                street = it.take(200)
                addressSuggestions?.onTextChanged(street)
            }
            AddressSuggestionList(
                addressSuggestions,
                testTagPrefix = "businessMap.suggest.addressSuggestion",
                keepAboveKeyboard = true,
            ) { picked ->
                picked.address?.takeIf { it.isNotBlank() }?.let { street = it.take(200) }
                picked.city?.takeIf { it.isNotBlank() }?.let { city = it.take(120) }
                picked.state?.takeIf { it.isNotBlank() }?.let { stateCode = it.uppercase().filter { c -> c.isLetter() }.take(2) }
                picked.zipcode?.takeIf { it.isNotBlank() }?.let { zipcode = it.filter { c -> c.isDigit() }.take(5) }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(2f)) {
                    SuggestField("City *", city, "Washougal", "businessMap.suggest.city") { city = it.take(120) }
                }
                Box(Modifier.weight(0.9f)) {
                    SuggestField("State *", stateCode, "WA", "businessMap.suggest.state") { next ->
                        stateCode = next.uppercase().filter { it.isLetter() }.take(2)
                    }
                }
                Box(Modifier.weight(1.2f)) {
                    SuggestField("ZIP *", zipcode, "98671", "businessMap.suggest.zip") { next ->
                        zipcode = next.filter { it.isDigit() }.take(5)
                    }
                }
            }
            SuggestField("Phone (optional)", phone, "(360) 555-0100", "businessMap.suggest.phone") {
                phone = it.take(30)
            }
            SuggestField("Website (optional)", website, "https://example.com", "businessMap.suggest.website") {
                website = it.take(500)
            }
            SuggestField("Note (optional)", note, "Anything helpful", "businessMap.suggest.note") {
                note = it.take(500)
            }
            errorMessage?.let { msg ->
                Text(
                    msg,
                    fontSize = 13.sp,
                    color = PantopusColors.error,
                    modifier = Modifier.padding(top = 2.dp).testTag("businessMap.suggest.error"),
                )
            }
            CardButton(
                if (sending) "Sending…" else "Submit suggestion",
                primary = ready && !sending,
                modifier = Modifier.padding(top = 6.dp).fillMaxWidth(),
                onClick = {
                    if (!ready || sending) return@CardButton
                    sending = true
                    errorMessage = null
                    val request =
                        BusinessListingSubmissionRequest(
                            name = name.trim(),
                            categoryGroup = categoryGroup,
                            street = street.trim(),
                            city = city.trim(),
                            state = cleanState,
                            zipcode = cleanZip,
                            phone = phone.trim().takeIf { it.isNotEmpty() },
                            website = website.trim().takeIf { it.isNotEmpty() },
                            note = note.trim().takeIf { it.isNotEmpty() },
                        )
                    scope.launch {
                        val result = onSubmit(request)
                        sending = false
                        result
                            .onSuccess { onDismiss() }
                            .onFailure { errorMessage = it.message ?: "Could not submit right now. Please try again." }
                    }
                },
            )
        }
    }
}

@Composable
private fun SuggestField(
    label: String,
    value: String,
    placeholder: String,
    tag: String,
    onValueChange: (String) -> Unit,
) {
    val box = RoundedCornerShape(10.dp)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clip(box)
                    .border(1.dp, PantopusColors.appBorderStrong, box)
                    .keepsKeyboard()
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (value.isEmpty()) Text(placeholder, fontSize = 15.sp, color = PantopusColors.appTextMuted)
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = true,
                textStyle = TextStyle(fontSize = 15.sp, color = PantopusColors.appText),
                cursorBrush = SolidColor(PantopusColors.primary600),
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = label }.testTag(tag),
            )
        }
    }
}
