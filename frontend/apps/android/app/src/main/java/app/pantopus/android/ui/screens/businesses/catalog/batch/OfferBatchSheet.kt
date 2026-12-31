@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.catalog.batch

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.orders.ItemBatchDto
import app.pantopus.android.data.api.models.orders.ItemBatchResponse
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontPlace
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogItemRow
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogKind
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceThumb
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.catalogKindIcon
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.plans.components.PlanTimePickerDialog
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

private val DAY = DateTimeFormatter.ofPattern("EEEE, MMM d", Locale.US)
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val MOMENT = DateTimeFormatter.ofPattern("EEEE, MMM d 'at' h:mm a", Locale.US)

/** A list this long gets a search box. */
private const val SEARCH_FROM = 8

/** "Offer a batch", drawn: what, when, what customers see, and how it stands ([OfferBatchViewModel]). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun OfferBatchSheet(
    viewModel: OfferBatchViewModel,
    items: List<BusinessCatalogItemRow>,
    places: List<StorefrontPlace>,
    /** The item's own link and code. */
    onLink: (BusinessCatalogItemRow) -> Unit,
    onDismiss: () -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    if (!ui.open) return
    val offered = items.filter { it.canBeBatch }
    // While it is being saved the sheet stays: swiped out of sight, it would still be over the catalog.
    val saving by rememberUpdatedState(ui.busy)
    val stays = remember { { value: SheetValue -> value != SheetValue.Hidden || !saving } }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = { if (!ui.busy) onDismiss() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = stays),
        containerColor = commercePalette.background,
    ) {
        BackHandler { if (!viewModel.back()) onDismiss() }
        // Each step is read from its top.
        key(ui.step) {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .imePadding()
                        .navigationBarsPadding()
                        .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s5)
                        .testTag("offerBatch"),
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                Title(ui)
                when (ui.step) {
                    BatchStep.What -> What(ui, offered, viewModel)
                    BatchStep.When -> When(ui, places, viewModel)
                    BatchStep.Look -> Look(ui, places)
                    BatchStep.Live -> Live(ui, places, viewModel)
                }
                ui.problem?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("offerBatch.problem")) }
                MainButton(ui, places, offered, viewModel, onLink)
                if (ui.goesBack) {
                    CommerceButton(
                        "Back",
                        { viewModel.back() },
                        style = CommerceButtonStyle.Outline,
                        enabled = !ui.busy,
                        modifier = Modifier.fillMaxWidth().testTag("offerBatch.back"),
                    )
                }
            }
        }
    }
}

@Composable
private fun Title(ui: OfferBatchUi) {
    val title =
        when (ui.step) {
            BatchStep.What -> "Offer a batch"
            BatchStep.When ->
                when {
                    ui.goesOn -> "Change the batch"
                    ui.batch == null -> "Offer a batch"
                    else -> "Offer it again"
                }
            BatchStep.Look -> "This is what customers see"
            BatchStep.Live -> "Batch"
        }
    Text(
        title,
        color = commercePalette.text,
        fontSize = 20.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun MainButton(
    ui: OfferBatchUi,
    places: List<StorefrontPlace>,
    offered: List<BusinessCatalogItemRow>,
    viewModel: OfferBatchViewModel,
    onLink: (BusinessCatalogItemRow) -> Unit,
) {
    val noTimes = ui.look?.notes.orEmpty().any { it.code == "no_times" }
    val menuItems = offered.count { it.kind == BusinessCatalogKind.MenuItem } * 2 > offered.size
    val (title, action) =
        when (ui.step) {
            BatchStep.What -> "Next" to viewModel::goOnWithNew
            BatchStep.When -> "See it as customers do" to { viewModel.lookAtIt(places, menuItems) }
            BatchStep.Look ->
                when {
                    noTimes -> "Change the times" to { viewModel.back() }
                    ui.goesOn -> "Save the change" to { viewModel.offer(places) }
                    else -> "Put it on the page" to { viewModel.offer(places) }
                }
            BatchStep.Live ->
                if (ui.goesOn) "Link and code" to { ui.item?.let(onLink) } else "Offer it again" to { viewModel.fill() }
        }
    val enabled =
        when (ui.step) {
            BatchStep.What -> ui.newName.isNotBlank() && ui.newPrice.isNotBlank()
            BatchStep.Live -> ui.now != null
            else -> true
        }
    CommerceButton(
        title = title,
        onClick = { action() },
        enabled = enabled && !ui.busy,
        loading = ui.busy,
        minHeight = 52.dp,
        modifier = Modifier.fillMaxWidth().testTag("offerBatch.main"),
    )
}

@Composable
private fun Heading(text: String) =
    Text(text, color = commercePalette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })

@Composable
private fun Quiet(text: String) = Text(text, color = commercePalette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp)

// ---- what ----

@Composable
private fun What(
    ui: OfferBatchUi,
    offered: List<BusinessCatalogItemRow>,
    viewModel: OfferBatchViewModel,
) {
    val palette = commercePalette
    var words by rememberSaveable { mutableStateOf("") }
    Quiet("For example: 24 loaves, pickup Saturday 9 to 12, order until Friday noon.")
    if (offered.isNotEmpty()) {
        Heading("From your catalog")
        if (offered.size > SEARCH_FROM) {
            PantopusTextField("Search your items", words, { words = it }, fieldTestTag = "offerBatch.search")
        }
        val shown = offered.filter { words.isBlank() || it.name.contains(words.trim(), ignoreCase = true) }
        CommerceCard {
            shown.forEachIndexed { index, row ->
                if (index > 0) HorizontalDivider(color = palette.borderSubtle)
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Button) { viewModel.choose(row) }
                            .testTag("offerBatch.item.${row.id}"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(row.name, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                        row.batch?.takeIf { it.isOpen }?.let { Text(it.pickupLine, color = palette.textSecondary, fontSize = 12.5.sp) }
                    }
                    Text(row.priceLabel.orEmpty(), color = palette.textSecondary, fontSize = 14.sp)
                }
            }
            if (shown.isEmpty()) Quiet("No items match.")
        }
    }
    Heading(if (offered.isEmpty()) "What is it?" else "Something new")
    PantopusTextField(
        "Name",
        ui.newName,
        { new -> viewModel.edit { it.copy(newName = new.take(200)) } },
        placeholder = "Country loaf",
        fieldTestTag = "offerBatch.name",
    )
    PantopusTextField(
        "Price for one, in dollars",
        ui.newPrice,
        { new -> viewModel.edit { it.copy(newPrice = new) } },
        placeholder = "9",
        keyboardType = KeyboardType.Decimal,
        fieldTestTag = "offerBatch.price",
    )
}

// ---- when ----

@Composable
private fun When(
    ui: OfferBatchUi,
    places: List<StorefrontPlace>,
    viewModel: OfferBatchViewModel,
) {
    val palette = commercePalette
    val price = ui.item?.priceLabel ?: "$" + ui.newPrice.trim().removePrefix("$")
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            ui.item?.name ?: ui.newName,
            color = palette.text,
            fontSize = 17.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.weight(1f),
        )
        Text(price, color = palette.text, fontSize = 17.sp, fontWeight = FontWeight.Bold)
    }
    if (ui.isEveryday) Everyday(ui, viewModel)
    PantopusTextField(
        if (ui.goesOn) "How many are left" else "How many people can order",
        ui.count,
        { new -> viewModel.edit { it.copy(count = new) } },
        placeholder = "24",
        keyboardType = KeyboardType.Number,
        fieldTestTag = "offerBatch.count",
    )
    if (ui.goesOn) Quiet("Orders that come in while you change this still count.")
    if (places.size > 1) {
        Heading("Where people pick it up")
        val chosen = ui.place(places)?.id
        places.forEach { place ->
            Choice(place.name, place.id == chosen, "offerBatch.place.${place.id}") { viewModel.pickUpAt(place) }
        }
    }
    Times(ui.times, viewModel)
    val here = ui.times.zone.rules.getOffset(java.time.Instant.now()) == ZoneId.systemDefault().rules.getOffset(java.time.Instant.now())
    Quiet(
        listOfNotNull(
            "These are the shop's local times (${ui.times.zone.getDisplayName(TextStyle.FULL, Locale.US)}).".takeUnless { here },
            "It's offered this once. Nothing repeats by itself.".takeUnless { ui.goesOn },
        ).joinToString(" "),
    )
}

@Composable
private fun Everyday(
    ui: OfferBatchUi,
    viewModel: OfferBatchViewModel,
) {
    Heading("People can order this any day now")
    Choice("Stop that, and sell only this batch for now", ui.secondName == null, "offerBatch.only") {
        viewModel.edit { it.copy(secondName = null) }
    }
    Choice("Keep that, and add a second item for the batch", ui.secondName != null, "offerBatch.second") {
        viewModel.edit { it.copy(secondName = it.secondName ?: "${it.item?.name.orEmpty()} batch") }
    }
    ui.secondName?.let { name ->
        PantopusTextField(
            "Name of the second item",
            name,
            { new -> viewModel.edit { it.copy(secondName = new.take(200)) } },
            fieldTestTag = "offerBatch.secondName",
        )
    }
}

@Composable
private fun Choice(
    text: String,
    on: Boolean,
    tag: String,
    onChoose: () -> Unit,
) {
    val palette = commercePalette
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(role = Role.RadioButton, onClick = onChoose)
                .semantics { selected = on }
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = if (on) PantopusIcon.CheckCircle else PantopusIcon.Circle,
            contentDescription = null,
            size = 18.dp,
            tint = if (on) palette.accent else palette.textSecondary,
        )
        Text(text, color = palette.text, fontSize = 14.5.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal)
    }
}

private enum class Picks { Day, From, Until, Last }

@Composable
private fun Times(
    times: BatchTimes,
    viewModel: OfferBatchViewModel,
) {
    var picks by remember { mutableStateOf<Picks?>(null) }

    @Composable
    fun pick(
        what: Picks,
        words: String,
        modifier: Modifier = Modifier,
    ) = CommerceButton(
        words,
        { picks = what },
        style = CommerceButtonStyle.Outline,
        modifier = modifier.testTag("offerBatch.${what.name.lowercase()}"),
    )
    Heading("Pickup")
    pick(Picks.Day, times.day.format(DAY), Modifier.fillMaxWidth())
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        pick(Picks.From, times.from.format(CLOCK), Modifier.weight(1f))
        Text("to", color = commercePalette.textSecondary, fontSize = 14.sp)
        pick(Picks.Until, times.until.format(CLOCK), Modifier.weight(1f))
    }
    Heading("Order until")
    pick(Picks.Last, times.orderUntil.format(MOMENT), Modifier.fillMaxWidth())
    val set = { change: (BatchTimes) -> BatchTimes ->
        picks = null
        viewModel.edit { it.copy(times = change(it.times)) }
    }
    when (picks) {
        Picks.Day ->
            FutureDatePickerDialog(
                initial = times.day,
                onSelect = { day -> set { it.on(day) } },
                onDismiss = { picks = null },
                latest = LocalDate.now(times.zone).plusDays(BatchTimes.MOST_DAYS_AHEAD),
                confirmLabel = "OK",
            )
        Picks.From -> PlanTimePickerDialog(times.from, { time -> set { it.copy(from = time) } }, { picks = null })
        Picks.Until -> PlanTimePickerDialog(times.until, { time -> set { it.copy(until = time) } }, { picks = null })
        Picks.Last -> FutureDateTimePickerDialogs(times.orderUntil, { at -> set { it.copy(orderUntil = at) } }, { picks = null })
        null -> Unit
    }
}

// ---- what customers see ----

private fun placeWords(
    ui: OfferBatchUi,
    places: List<StorefrontPlace>,
): String? = ui.place(places)?.takeIf { places.size > 1 }?.let { "Pickup at ${it.name}" }

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Look(
    ui: OfferBatchUi,
    places: List<StorefrontPlace>,
) {
    val palette = commercePalette
    val look = ui.look ?: return
    val seen = look.customersSee ?: return
    val moved = ui.goesOn && ui.count.isNotBlank() && look.left != ui.count.trim().toIntOrNull()
    Quiet(
        listOfNotNull(
            if (ui.goesOn) "The change isn't saved yet." else "Nobody sees this yet.",
            look.left?.let { "Only you see how many are left: $it." },
            "Orders came in meanwhile, and they count.".takeIf { moved },
            "${seen.name} can then only be ordered for this pickup.".takeIf { ui.isEveryday },
        ).joinToString(" "),
    )
    Notes(look)
    CommerceCard(modifier = Modifier.testTag("offerBatch.preview")) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            CommerceThumb(imageUrl = ui.item?.imageUrl, icon = catalogKindIcon(ui.item?.kind?.wire), size = 72.dp)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(seen.name, color = palette.text, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                seen.priceCents?.let { Text(MoneyText.money(it), color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold) }
                seen.pickupLine?.let { Text(it, color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
                seen.orderLine?.let { Text(it, color = palette.text, fontSize = 14.sp) }
                placeWords(ui, places)?.let { Text(it, color = palette.text, fontSize = 14.sp) }
                ui.item?.description?.takeIf { it.isNotBlank() }?.let { Text(it, color = palette.textSecondary, fontSize = 13.sp) }
                if (seen.lowStock == true) CommercePill("Only a few left", CommerceTone.Wait)
            }
        }
        if (look.pickupTimes.isNotEmpty()) {
            Quiet("Pickup times they can choose")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                look.pickupTimes.forEach { CommercePill(it.label, CommerceTone.Plain) }
            }
        }
    }
    look.notes.filter { it.isLimit }.forEach { Quiet(it.text) }
}

@Composable
private fun Notes(answer: ItemBatchResponse) =
    answer.notes.filterNot { it.isLimit }.forEach {
        CommerceBanner(it.text, CommerceTone.Wait, modifier = Modifier.testTag("offerBatch.note.${it.code}"))
    }

// ---- how it stands ----

@Composable
private fun Live(
    ui: OfferBatchUi,
    places: List<StorefrontPlace>,
    viewModel: OfferBatchViewModel,
) {
    val palette = commercePalette
    var asksToStop by remember { mutableStateOf(false) }
    Text(ui.item?.name.orEmpty(), color = palette.text, fontSize = 17.sp, fontWeight = FontWeight.Bold)
    ui.unread?.let {
        CommerceBanner(it, CommerceTone.Bad) {
            CommerceButton("Try again", viewModel::read, style = CommerceButtonStyle.Outline, minHeight = 44.dp)
        }
        return
    }
    val now = ui.now
    val batch = ui.batch
    if (now == null || batch == null) {
        Shimmer(width = 300.dp, height = 160.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
        return
    }
    val (words, tone) = stands(ui, now)
    CommercePill(words, tone, modifier = Modifier.testTag("offerBatch.state"))
    Notes(now)
    if (!now.partial) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Count("Ordered", now.ordered.toString(), Modifier.weight(1f).testTag("offerBatch.ordered"))
            Count("Left", now.left?.toString() ?: "–", Modifier.weight(1f).testTag("offerBatch.left"))
        }
    }
    Column {
        Text(batch.pickupWords, color = palette.text, fontSize = 14.sp)
        if (batch.state != ItemBatchDto.OFF) Text(batch.closedOrOpenWords, color = palette.text, fontSize = 14.sp)
        placeWords(ui, places)?.let { Text(it, color = palette.text, fontSize = 14.sp) }
    }
    if (ui.goesOn) {
        CommerceButton(
            "Change it",
            viewModel::fill,
            style = CommerceButtonStyle.Outline,
            enabled = !ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("offerBatch.change"),
        )
    }
    CommerceButton(
        if (ui.goesOn) "Stop orders" else "Sell it without a batch",
        { asksToStop = true },
        style = CommerceButtonStyle.Outline,
        enabled = !ui.busy,
        modifier = Modifier.fillMaxWidth().testTag(if (ui.goesOn) "offerBatch.stop" else "offerBatch.ordinary"),
    )
    if (asksToStop) StopQuestion(ui, now, onDismiss = { asksToStop = false }, onStop = viewModel::stop)
}

private fun stands(
    ui: OfferBatchUi,
    now: ItemBatchResponse,
): Pair<String, CommerceTone> =
    when {
        !ui.goesOn && ui.batch?.state == ItemBatchDto.OFF -> "You stopped orders" to CommerceTone.Plain
        !ui.goesOn -> "Orders are closed" to CommerceTone.Plain
        now.isBlocked -> "Nobody can order this yet" to CommerceTone.Wait
        now.left == 0 -> "All ordered" to CommerceTone.Plain
        else -> "People can order this" to CommerceTone.Good
    }

@Composable
private fun Count(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
) = CommerceCard(modifier = modifier.semantics(mergeDescendants = true) {}) {
    Quiet(label)
    Text(value, color = commercePalette.text, fontSize = 22.sp, fontWeight = FontWeight.Bold)
}

@Composable
private fun StopQuestion(
    ui: OfferBatchUi,
    now: ItemBatchResponse,
    onDismiss: () -> Unit,
    onStop: (ordinary: Boolean) -> Unit,
) {
    val name = ui.item?.name.orEmpty()
    val ordinary = !ui.goesOn
    val left = now.left ?: 0
    val stay =
        when (now.orders) {
            0 -> ""
            1 -> " The order you have for it stays."
            else -> " The ${now.orders} orders you have for it stay."
        }
    val leftWords = if (left > 0) "$left are left." else "It shows as sold out until you enter how many there are."
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (ordinary) "Sell $name without a batch?" else "Stop orders for $name?") },
        text = {
            Text(
                if (ordinary) {
                    "People can order it for any of your pickup times. $leftWords$stay"
                } else {
                    "Nobody new can order it, and its link says so.$stay"
                },
            )
        },
        confirmButton = {
            TextButton(
                onClick = {
                    onDismiss()
                    onStop(ordinary)
                },
                modifier = Modifier.testTag("offerBatch.stop.yes"),
            ) {
                val palette = commercePalette
                Text(if (ordinary) "Sell it without a batch" else "Stop orders", color = if (ordinary) palette.accent else palette.down)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
