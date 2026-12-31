@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceStepper
import app.pantopus.android.ui.screens.orders.CommerceThumb
import app.pantopus.android.ui.screens.orders.catalogKindIcon
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.saved.LocalSavedProducts
import app.pantopus.android.ui.screens.saved.SaveProductButton
import app.pantopus.android.ui.screens.saved.SavedDoor
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

private const val MAX_ITEM_NOTE = 200
private const val SOLD_OUT_ALPHA = 0.55f

/** One item: its choices, a note for the kitchen, how many, and the button that puts it in the bag. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun StorefrontItemSheet(
    item: StorefrontItem,
    onAdd: (BagLine) -> Unit,
    onDismiss: () -> Unit,
    /** "Buy now", from a Moment: into the bag and straight to checkout; null leaves it out. */
    onBuyNow: ((BagLine) -> Unit)? = null,
    /** Whose it is, where the page around it doesn't say. */
    businessName: String? = null,
    /** Pantopus suggested it: every choice is left to the person. */
    suggested: Boolean = false,
    /** The line it is in the bag already: what was chosen and is still there stays, and the button changes that line. */
    before: BagLine? = null,
) {
    val palette = commercePalette
    var picked by rememberSaveable(item.id) {
        mutableStateOf(item.startsWith(before, suggested).toList())
    }
    var note by rememberSaveable(item.id) { mutableStateOf(before?.note.orEmpty()) }
    var quantity by rememberSaveable(item.id) { mutableIntStateOf(before?.quantity ?: 1) }
    val choices = picked.toSet()
    val missing = item.missing(choices)
    val line = item.line(choices, note, quantity)
    // On a shop's own page; over the bag and over a Moment it is said there.
    val onItsPage = isOnItsPage(before, businessName)
    val soldOut = item.isSoldOutHere(onItsPage)
    val groups: @Composable () -> Unit = {
        item.choices.filter { !it.options.isNullOrEmpty() }.forEach { group ->
            ChoiceGroup(group, choices) { option -> picked = item.choosing(choices, group, option).toList() }
        }
    }
    val watch: @Composable () -> Unit = {
        if (onItsPage) StorefrontWatchItem(item, WatchChoice(line.optionIds, missing?.name), onClose = onDismiss, choices = groups)
    }
    // Another shop that has something like it, where this one can't be ordered: the shop's own page is where to choose.
    val elsewhere: @Composable () -> Unit = { if (onItsPage) StorefrontElsewhere(item, onDismiss) }
    if (item.batch != null && item.whyNot != null) {
        return StorefrontItemGone(item, businessName, onDismiss) {
            elsewhere()
            watch()
        }
    }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = palette.surface,
    ) {
        Box {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .imePadding()
                        .navigationBarsPadding()
                        .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s5)
                        .testTag("storefront.itemSheet"),
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    CommerceThumb(imageUrl = item.imageUrl, icon = catalogKindIcon(item.kind), size = 72.dp)
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            item.name,
                            color = palette.text,
                            fontSize = 19.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.semantics { heading() },
                        )
                        Text(
                            listOfNotNull(item.priceLabel, businessName).joinToString(" · "),
                            color = palette.textSecondary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                    SaveProductButton(item.id, item.name, size = 44.dp)
                }
                item.description?.let { Text(it, color = palette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp) }
                item.onlyAt?.let { Text(it, color = palette.textSecondary, fontSize = 13.sp, fontWeight = FontWeight.Medium) }
                item.batch?.let { BatchWords(it, size = 14.sp, modifier = Modifier.testTag("storefront.itemSheet.batch")) }
                if (soldOut) {
                    SoldOutHere(onDismiss) {
                        elsewhere()
                        watch()
                    }
                    return@Column
                }
                groups()
                PantopusTextField(
                    label = "Anything to add? (optional)",
                    value = note,
                    onValueChange = { note = it.take(MAX_ITEM_NOTE) },
                    placeholder = "e.g. sliced, or light ice",
                    fieldTestTag = "storefront.itemSheet.note",
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "How many",
                        color = palette.text,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f),
                    )
                    CommerceStepper(
                        quantity = quantity,
                        name = item.name,
                        onStep = { quantity = (quantity + it).coerceAtLeast(1) },
                        tag = "storefront.itemSheet.quantity",
                        removes = false,
                    )
                }
                HowToGetHere(item, overBag = before != null, overMoment = businessName != null)
                IntoBag(item, line, missing?.name, changes = before != null, onBuyNow = onBuyNow, onAdd = onAdd)
                // Under the button, so that it stands where it did.
                watch()
            }
            LocalSavedProducts.current?.notice?.let { words ->
                Toast(
                    message = ToastMessage(text = words, kind = SavedDoor.toastKind(words)),
                    modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp),
                )
            }
        }
    }
}

/** "Buy now" and "Add to bag", or what is still to choose ([missing]). [changes]: it is in the bag already. */
@Composable
private fun IntoBag(
    item: StorefrontItem,
    line: BagLine,
    missing: String?,
    changes: Boolean,
    onBuyNow: ((BagLine) -> Unit)?,
    onAdd: (BagLine) -> Unit,
) {
    val total = MoneyText.money(line.totalCents)
    if (onBuyNow != null) {
        CommerceButton(
            title = if (missing == null) "Buy now · $total" else "Choose ${missing.lowercase()}",
            onClick = { onBuyNow(line) },
            enabled = missing == null && item.canAdd,
            minHeight = 52.dp,
            modifier = Modifier.fillMaxWidth().testTag("storefront.itemSheet.buy"),
        )
    }
    CommerceButton(
        title =
            when {
                !item.canAdd -> "Sold out"
                missing != null -> "Choose ${missing.lowercase()}"
                changes -> "Update bag · $total"
                else -> "Add to bag · $total"
            },
        onClick = { onAdd(line) },
        style = if (onBuyNow != null) CommerceButtonStyle.Outline else CommerceButtonStyle.Filled,
        enabled = missing == null && item.canAdd,
        minHeight = 52.dp,
        modifier = Modifier.fillMaxWidth().testTag("storefront.itemSheet.add"),
    )
}

private fun isOnItsPage(
    before: BagLine?,
    businessName: String?,
): Boolean = before == null && businessName == null

private fun StorefrontItem.isSoldOutHere(onItsPage: Boolean): Boolean = onItsPage && !inStock

/** Where an item can't be ordered: that it is sold out, [next], then the way to the rest of the shop. */
@Composable
private fun SoldOutHere(
    onDismiss: () -> Unit,
    next: @Composable () -> Unit,
) {
    Text(
        "Sold out right now",
        color = commercePalette.text,
        fontSize = 14.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.testTag("storefront.itemSheet.soldOut"),
    )
    next()
    CommerceButton(
        title = shopOnThisPage()?.let { "See what else ${it.name} has" } ?: "Close",
        onClick = onDismiss,
        minHeight = 52.dp,
        modifier = Modifier.fillMaxWidth().testTag("storefront.itemSheet.seeRest"),
    )
}

@Composable
private fun ChoiceGroup(
    group: CatalogModifierGroupDto,
    picked: Set<String>,
    onPick: (app.pantopus.android.data.api.models.orders.CatalogModifierOptionDto) -> Unit,
) {
    val palette = commercePalette
    val most = (group.maxSelect ?: 1).coerceAtLeast(1)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val rule =
            when {
                group.required == true -> "Required"
                most > 1 -> "Choose up to $most"
                else -> "Optional"
            }
        Text("${group.name} · $rule", color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        group.options.orEmpty().forEach { option ->
            val on = option.id in picked
            val shape = RoundedCornerShape(Radii.lg)
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(shape)
                        .background(if (on) palette.accentBg else palette.surface)
                        .border(1.dp, if (on) palette.accent else palette.border, shape)
                        .clickable(enabled = option.isLeft, role = if (most == 1) Role.RadioButton else Role.Checkbox) { onPick(option) }
                        .alpha(if (option.isLeft) 1f else SOLD_OUT_ALPHA)
                        .semantics { selected = on }
                        .padding(horizontal = Spacing.s3, vertical = 10.dp)
                        .testTag("storefront.choice.${option.id}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(
                    icon = if (on) PantopusIcon.CheckCircle else PantopusIcon.Circle,
                    contentDescription = null,
                    size = 18.dp,
                    strokeWidth = 2f,
                    tint = if (on) palette.accent else palette.textSecondary,
                )
                Text(
                    option.name,
                    color = palette.text,
                    fontSize = 14.5.sp,
                    fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
                    modifier = Modifier.weight(1f),
                )
                val more = option.priceDeltaCents ?: 0
                Text(
                    when {
                        !option.isLeft -> "Sold out"
                        more > 0 -> "+${MoneyText.money(more)}"
                        else -> "Included"
                    },
                    color = palette.textSecondary,
                    fontSize = 13.sp,
                )
            }
        }
    }
}
