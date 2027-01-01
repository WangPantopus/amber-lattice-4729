@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.catalog.importer

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.CatalogPublishResultDto
import app.pantopus.android.ui.components.KeyboardResizeEffect
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

private val ImportMode.tone: CommerceTone
    get() =
        when (this) {
            ImportMode.Order -> CommerceTone.Good
            ImportMode.Book -> CommerceTone.Business
            ImportMode.Quote -> CommerceTone.Wait
            ImportMode.Show -> CommerceTone.Plain
        }

/**
 * Everything the import found, on one screen: untick what doesn't belong, fix a name or a price in place, and publish the
 * rest with one button. What each line will be (ordered, booked, asked about) follows its price, kind and length.
 */
@Composable
internal fun CatalogImportReviewScreen(
    review: ImportReview,
    viewModel: CatalogImportViewModel,
    /** Cards can be taken now; until then ordering starts with pay at pickup. */
    payoutReady: Boolean,
    capText: String?,
    onPublished: () -> Unit,
    onBack: () -> Unit,
) {
    val palette = commercePalette
    var editing by remember { mutableStateOf<String?>(null) }
    // The list and its button end at the keyboard. The tab bar under this screen is behind it already, so only the rest counts.
    KeyboardResizeEffect()
    val density = LocalDensity.current
    val rootView = LocalView.current.rootView
    var belowScreen by remember { mutableStateOf(0.dp) }
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(palette.background)
                .onGloballyPositioned { at ->
                    belowScreen = with(density) { (rootView.height - at.boundsInWindow().bottom).coerceAtLeast(0f).toDp() }
                }.consumeWindowInsets(PaddingValues(bottom = belowScreen))
                .statusBarsPadding()
                .imePadding()
                .testTag("catalogImport.review"),
    ) {
        ContentDetailTopBar(title = "Review & publish", onBack = onBack)
        LazyColumn(
            modifier = Modifier.weight(1f).testTag("catalogImport.review.list"),
            contentPadding = PaddingValues(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            item(key = "head") { ReviewHead(review, viewModel) }
            review.sections.forEach { (category, lines) ->
                item(key = "section.${category?.tempId ?: "other"}") {
                    Text(
                        category?.name ?: if (review.categories.isEmpty()) "Items" else "Other",
                        color = palette.text,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(top = Spacing.s2),
                    )
                }
                items(lines, key = { it.tempId }) { line ->
                    ReviewLine(
                        line = line,
                        open = editing == line.tempId,
                        onOpen = { editing = if (editing == line.tempId) null else line.tempId },
                        viewModel = viewModel,
                    )
                }
            }
            item(key = "switches") { ReviewSwitches(review, viewModel, payoutReady, capText) }
        }
        HorizontalDivider(color = palette.border)
        Column(
            modifier = Modifier.fillMaxWidth().background(palette.surface).padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            review.error?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("catalogImport.review.error")) }
            val count = review.kept.size
            CommerceButton(
                title = if (count == 1) "Publish 1 item" else "Publish $count items",
                onClick = { viewModel.publish(onPublished) },
                enabled = review.canPublish,
                loading = review.publishing,
                minHeight = 52.dp,
                modifier = Modifier.fillMaxWidth().testTag("catalogImport.publish"),
            )
        }
    }
}

@Composable
private fun ReviewHead(
    review: ImportReview,
    viewModel: CatalogImportViewModel,
) {
    val palette = commercePalette
    val all = review.kept.size == review.lines.size
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        review.source?.let { CommercePill(it, CommerceTone.Business) }
        Text(
            "We found ${review.lines.size} ${if (review.lines.size == 1) "item" else "items"}. Untick what doesn't belong, and tap a " +
                "name or price to change it. Customers see them once you publish.",
            color = palette.textSecondary,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        if (review.kept.any { it.readByAi }) {
            CommerceBanner("These were read automatically, so check the prices before you publish.", CommerceTone.Wait)
        }
        review.warnings.forEach { CommerceBanner(it, CommerceTone.Plain) }
        TextButton(onClick = { viewModel.keepAll(!all) }, modifier = Modifier.testTag("catalogImport.review.all")) {
            Text(if (all) "Untick all" else "Keep all", color = palette.accent, fontWeight = FontWeight.SemiBold)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReviewLine(
    line: ImportLine,
    open: Boolean,
    onOpen: () -> Unit,
    viewModel: CatalogImportViewModel,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(palette.surface)
                .border(1.dp, if (line.priceWrong && line.kept) palette.down else palette.border, shape)
                .padding(top = Spacing.s1, end = Spacing.s3, bottom = Spacing.s2)
                .testTag("catalogImport.line.${line.tempId}"),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(
                checked = line.kept,
                onCheckedChange = { viewModel.keep(line.tempId, it) },
                colors = CheckboxDefaults.colors(checkedColor = palette.accent, checkmarkColor = palette.onAccent),
                modifier = Modifier.semantics { contentDescription = "Keep ${line.name}" }.testTag("catalogImport.line.keep"),
            )
            Column(modifier = Modifier.weight(1f).alpha(if (line.kept) 1f else 0.5f).padding(vertical = Spacing.s2)) {
                InlineField(
                    value = line.name,
                    label = "Name of ${line.name}",
                    onValueChange = { viewModel.setName(line.tempId, it) },
                    tag = "catalogImport.line.name",
                )
                val details =
                    listOfNotNull(
                        line.durationMinutes?.let { "$it min" },
                        line.choices,
                        line.priceUnit?.let { "per $it" },
                        line.priceMaxCents?.let { "up to ${MoneyText.money(it)}" },
                    ).joinToString(" · ")
                if (details.isNotEmpty()) Text(details, color = palette.textSecondary, fontSize = 12.5.sp)
            }
            PriceField(line, viewModel)
        }
        FlowRow(
            modifier = Modifier.padding(start = 48.dp).alpha(if (line.kept) 1f else 0.5f),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            val middle = Modifier.align(Alignment.CenterVertically)
            CommercePill(line.mode.label, line.mode.tone, modifier = middle)
            if (line.updatesExisting) CommercePill("Already in your catalog · will update", CommerceTone.Plain, modifier = middle)
            Text(
                if (open) "Done" else "Change type",
                color = palette.accent,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .heightIn(min = 32.dp)
                        .clip(RoundedCornerShape(Radii.sm))
                        .clickable(role = Role.Button, onClick = onOpen)
                        .padding(horizontal = Spacing.s1, vertical = 7.dp)
                        .testTag("catalogImport.line.type"),
            )
        }
        if (line.priceWrong && line.kept) {
            Text(
                "Enter the price in dollars, like 15 or 15.50.",
                color = palette.down,
                fontSize = 12.5.sp,
                modifier = Modifier.padding(start = 48.dp, top = Spacing.s1),
            )
        }
        if (open) {
            FlowRow(
                modifier = Modifier.padding(start = 48.dp, top = Spacing.s1),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                KINDS.forEach { (kind, label) ->
                    val on = line.kind == kind
                    Text(
                        label,
                        color = if (on) palette.onAccent else palette.text,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier =
                            Modifier
                                .clip(RoundedCornerShape(Radii.pill))
                                .background(if (on) palette.accent else palette.sunken)
                                .clickable(role = Role.RadioButton) { viewModel.setKind(line.tempId, kind) }
                                .padding(horizontal = 12.dp, vertical = 9.dp)
                                .testTag("catalogImport.line.kind.$kind"),
                    )
                }
            }
        }
    }
}

private val KINDS =
    listOf(
        "product" to "Product",
        "menu_item" to "Menu item",
        "service" to "Service",
        "class" to "Class",
        "rental" to "Rental",
        "event" to "Event",
        "other" to "Other",
    )

/** Text that can be typed over where it stands. */
@Composable
private fun InlineField(
    value: String,
    label: String,
    onValueChange: (String) -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
    keyboardType: KeyboardType = KeyboardType.Text,
    textAlign: TextAlign = TextAlign.Start,
    fontSize: TextUnit = 14.5.sp,
) {
    val palette = commercePalette
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        textStyle = TextStyle(color = palette.text, fontSize = fontSize, fontWeight = FontWeight.SemiBold, textAlign = textAlign),
        cursorBrush = SolidColor(palette.accent),
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType, imeAction = ImeAction.Done),
        modifier = modifier.keepsKeyboard().semantics { contentDescription = label }.testTag(tag),
    )
}

@Composable
private fun PriceField(
    line: ImportLine,
    viewModel: CatalogImportViewModel,
) {
    val palette = commercePalette
    Row(
        modifier =
            Modifier
                .keepsKeyboard()
                .widthIn(min = 84.dp, max = 120.dp)
                .heightIn(min = 44.dp)
                .alpha(if (line.kept) 1f else 0.5f)
                .clip(RoundedCornerShape(Radii.md))
                .background(palette.sunken)
                .padding(horizontal = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("$", color = palette.textSecondary, fontSize = 14.sp)
        Box(modifier = Modifier.weight(1f, fill = false).size(width = 70.dp, height = 24.dp), contentAlignment = Alignment.CenterEnd) {
            if (line.priceText.isEmpty()) Text("No price", color = palette.textSecondary, fontSize = 12.5.sp)
            InlineField(
                value = line.priceText,
                label = "Price of ${line.name} in dollars",
                onValueChange = { viewModel.setPrice(line.tempId, it) },
                tag = "catalogImport.line.price",
                keyboardType = KeyboardType.Decimal,
                textAlign = TextAlign.End,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun ReviewSwitches(
    review: ImportReview,
    viewModel: CatalogImportViewModel,
    payoutReady: Boolean,
    capText: String?,
) {
    if (!review.hasOrderable && !review.hasBookable) return
    CommerceCard(modifier = Modifier.padding(top = Spacing.s2)) {
        if (review.hasOrderable) {
            MoneySwitchRow(
                title = "Take pickup orders now",
                subtitle =
                    if (payoutReady) {
                        "Customers pay by card, or at your counter"
                    } else {
                        "Starts with pay at pickup (up to ${capText ?: "$50"}) until your payouts are set up"
                    },
                checked = review.takeOrders,
                onCheckedChange = viewModel::setTakeOrders,
                testTag = "catalogImport.review.orders",
            )
        }
        if (review.hasOrderable && review.hasBookable) HorizontalDivider(color = commercePalette.borderSubtle)
        if (review.hasBookable) {
            MoneySwitchRow(
                title = "Let customers book timed services",
                subtitle = "Inside the opening hours you already set",
                checked = review.takeBookings,
                onCheckedChange = viewModel::setTakeBookings,
                testTag = "catalogImport.review.bookings",
            )
        }
    }
}

private fun publishedTitle(result: CatalogPublishResultDto): String =
    when {
        result.createdCount + result.updatedCount == 0 -> "Nothing changed"
        result.createdCount == 0 -> "Your catalog is updated"
        result.orderingEnabled == true -> "Your storefront is open!"
        else -> "Your catalog is live!"
    }

/** "Published 12 items: 10 to order for pickup, 2 to book online."; null when nothing was. */
private fun publishedWords(result: CatalogPublishResultDto): String? {
    val total = (result.createdCount + result.updatedCount).takeIf { it > 0 } ?: return null
    val kinds =
        listOf(
            result.orderableCount to "to order for pickup",
            result.bookableCount to "to book online",
            (result.quoteCount ?: 0) to "to ask a quote for",
        ).filter { (count, _) -> count > 0 }.joinToString(", ") { (count, words) -> "$count $words" }
    val done = if (result.createdCount == 0) "Updated" else "Published"
    return "$done $total ${if (total == 1) "item" else "items"}${if (kinds.isEmpty()) "" else ": $kinds"}."
}

/** What publishing made, and what still needs the owner. */
@Composable
internal fun CatalogPublishedDialog(
    result: CatalogPublishResultDto,
    /** Opens the screen that mends what wasn't switched on: `hours`, `location` or `payouts`. */
    onFix: (String) -> Unit,
    onDone: () -> Unit,
) {
    val blocked = listOfNotNull(result.orderingBlocked, result.bookingBlocked)
    val fix = blocked.firstOrNull { it.fix != null }
    val cardsWait = result.orderingEnabled == true && result.payoutReady == false
    AlertDialog(
        onDismissRequest = onDone,
        title = { Text(publishedTitle(result)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                publishedWords(result)?.let { Text(it) }
                result.skippedCount?.takeIf { it > 0 }?.let { Text("$it ${if (it == 1) "was" else "were"} left as they are.") }
                result.imagesPendingCount?.takeIf { it > 0 }?.let { Text("Some photos are still on their way in.") }
                blocked.mapNotNull { it.text }.forEach { Text(it) }
                if (cardsWait) Text("Customers can order and pay at pickup today. Set up payouts to take cards too.")
            }
        },
        confirmButton = { TextButton(onClick = onDone, modifier = Modifier.testTag("catalogImport.published.done")) { Text("Done") } },
        dismissButton = {
            when {
                fix?.fix != null ->
                    TextButton(onClick = { onFix(fix.fix) }) {
                        Text(if (fix.fix == "hours") "Set your hours" else "Add your address", color = PantopusColors.business)
                    }
                cardsWait -> TextButton(onClick = { onFix("payouts") }) { Text("Set up payouts", color = PantopusColors.business) }
            }
        },
        modifier = Modifier.testTag("catalogImport.published"),
    )
}
