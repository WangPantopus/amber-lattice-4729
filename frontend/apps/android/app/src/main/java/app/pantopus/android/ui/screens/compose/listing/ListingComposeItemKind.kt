@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.compose.listing

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.listings.ListingBestByDay
import app.pantopus.android.data.api.models.listings.ListingCategory
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate

// "Kind of item" in the listing wizard: what a listing of Goods, Free or Wanted is filed under, and what an offer of
// food has to say about itself. The manual step draws its boxes here; the snap review draws the same choices in its own
// style (ListingComposeWizardScreen.kt). Mirrors iOS `ListingComposeItemKind.swift`.

/** Goods, Free and Wanted ask what kind of item it is. */
internal val ListingComposeFormState.asksItemKind: Boolean
    get() = category?.itemKinds.orEmpty().isNotEmpty()

/** The kind picked, suggested from the photos, or stored with the listing being edited. */
internal val ListingComposeFormState.itemKind: ListingCategory?
    get() = ListingCategory.from(backendCategory)

/** What the box offers. A listing made on the website can hold a kind its category doesn't offer here: it stays. */
internal val ListingComposeFormState.itemKindChoices: List<ListingCategory>
    get() {
        val offered = category?.itemKinds.orEmpty()
        return ListingCategory.entries.filter { it in offered || it == itemKind }
    }

/**
 * The server refuses an offer of food without its ingredients and a best-by date. Someone looking for food gives neither.
 */
internal val ListingComposeFormState.needsFoodDetails: Boolean
    get() = asksItemKind && itemKind == ListingCategory.FoodBakedGoods && category?.isWanted == false

internal val ListingComposeFormState.foodDetailsSatisfied: Boolean
    get() = !needsFoodDetails || (ingredientList.isNotEmpty() && ingredientsProblem == null && bestByDay != null)

internal val ListingComposeFormState.ingredientList: List<String>
    get() = ingredients.split(',', '\n').map { it.trim() }.filter { it.isNotEmpty() }

/** What the server would refuse the ingredients for. */
internal val ListingComposeFormState.ingredientsProblem: String?
    get() =
        when {
            ingredientList.size > ListingComposeFormState.MAX_INGREDIENTS ->
                "List at most ${ListingComposeFormState.MAX_INGREDIENTS} ingredients."
            ingredientList.any { it.length > ListingComposeFormState.INGREDIENT_MAX_LENGTH } ->
                "Keep each ingredient under ${ListingComposeFormState.INGREDIENT_MAX_LENGTH} characters."
            else -> null
        }

/**
 * The backend `category` to send: the kind of item, or what the category stands for when none was picked. A photo draft
 * can call a rental food; no box shows that, and the server would ask for its ingredients.
 */
internal fun ListingComposeFormState.submittedCategory(category: ListingComposeCategory): String {
    if (!asksItemKind && itemKind == ListingCategory.FoodBakedGoods) return category.fallbackBackendCategory
    return backendCategory ?: category.fallbackBackendCategory
}

internal val ListingComposeFormState.submittedIngredients: List<String>?
    get() = ingredientList.takeIf { needsFoodDetails && it.isNotEmpty() }

internal val ListingComposeFormState.submittedBestByDate: String?
    get() = bestByDay.takeIf { needsFoodDetails }

// MARK: - The manual step

/** Under the category picked: the kind of item, then the food details when it is food. */
@Composable
internal fun ItemKindFields(
    form: ListingComposeFormState,
    onPickKind: (ListingCategory) -> Unit,
    onIngredients: (String) -> Unit,
    onBestBy: (LocalDate) -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s1),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        val kind = form.itemKind?.label
        ItemKindMenu(form = form, testTag = "listingCompose_itemKind", onPick = onPickKind) { open ->
            ChoiceBox(
                label = "Kind of item",
                value = kind,
                placeholder = "Choose one",
                modifier = Modifier.opensChoice("Kind of item", kind, "listingCompose_itemKind", onOpen = open),
                trailingIcon = PantopusIcon.ChevronDown,
            )
        }
        if (form.needsFoodDetails) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                PantopusTextField(
                    label = "Ingredients",
                    value = form.ingredients,
                    onValueChange = onIngredients,
                    placeholder = "Flour, butter, eggs",
                    state = ingredientsState(form),
                    isRequired = true,
                    fieldTestTag = "listingCompose_ingredients",
                    minLines = 2,
                )
                Text(
                    text = "Separate them with commas.",
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                )
            }
            val day = ListingBestByDay.label(form.bestByDay)
            BestByPicker(day = form.bestByDay, onPick = onBestBy) { open ->
                ChoiceBox(
                    label = "Best by",
                    value = day,
                    placeholder = "Choose a date",
                    modifier = Modifier.opensChoice("Best by", day, "listingCompose_bestBy", isRequired = true, onOpen = open),
                    isRequired = true,
                    leadingIcon = PantopusIcon.Calendar,
                )
            }
        }
    }
}

private fun ingredientsState(form: ListingComposeFormState): PantopusFieldState {
    val problem = form.ingredientsProblem
    return when {
        problem != null -> PantopusFieldState.Error(problem)
        form.ingredientList.isEmpty() -> PantopusFieldState.Default
        else -> PantopusFieldState.Valid
    }
}

/** A labelled box that opens a choice, drawn as [PantopusTextField] is. [modifier] goes on the box. */
@Composable
private fun ChoiceBox(
    label: String,
    value: String?,
    placeholder: String,
    modifier: Modifier = Modifier,
    isRequired: Boolean = false,
    leadingIcon: PantopusIcon? = null,
    trailingIcon: PantopusIcon? = null,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(text = label, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
            if (isRequired) {
                Text(text = "*", style = PantopusTextStyle.caption, color = PantopusColors.error)
            }
        }
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                    .then(modifier)
                    .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            leadingIcon?.let {
                PantopusIconImage(icon = it, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
            }
            Text(
                text = value ?: placeholder,
                style = PantopusTextStyle.body,
                color = if (value == null) PantopusColors.appTextMuted else PantopusColors.appText,
                modifier = Modifier.weight(1f),
            )
            trailingIcon?.let {
                PantopusIconImage(icon = it, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
            }
        }
    }
}

// MARK: - Shared with the snap review

/** Makes a box open a choice, and say to TalkBack what it is for and what was chosen. */
internal fun Modifier.opensChoice(
    label: String,
    value: String?,
    testTag: String,
    isRequired: Boolean = false,
    onOpen: () -> Unit,
): Modifier =
    clickable(role = Role.Button, onClick = onOpen)
        .testTag(testTag)
        .semantics { contentDescription = "$label${if (isRequired) ", required" else ""}: ${value ?: "not chosen"}" }

/** The kinds in a menu under the step's own [box], which calls back to open it. */
@Composable
internal fun ItemKindMenu(
    form: ListingComposeFormState,
    testTag: String,
    onPick: (ListingCategory) -> Unit,
    box: @Composable (open: () -> Unit) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier = Modifier.fillMaxWidth()) {
        box { expanded = true }
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false },
            containerColor = PantopusColors.appSurface,
        ) {
            form.itemKindChoices.forEach { kind ->
                val isPicked = kind == form.itemKind
                DropdownMenuItem(
                    text = { Text(kind.label, style = PantopusTextStyle.body, color = PantopusColors.appText) },
                    onClick = {
                        expanded = false
                        onPick(kind)
                    },
                    trailingIcon = {
                        if (isPicked) {
                            PantopusIconImage(
                                icon = PantopusIcon.Check,
                                contentDescription = null,
                                size = 18.dp,
                                tint = PantopusColors.primary600,
                            )
                        }
                    },
                    modifier = Modifier.testTag("${testTag}_${kind.key}").semantics { selected = isPicked },
                )
            }
        }
    }
}

/** The best-by calendar, from today on, behind the step's own [box], which calls back to open it. */
@Composable
internal fun BestByPicker(
    day: String?,
    onPick: (LocalDate) -> Unit,
    box: @Composable (open: () -> Unit) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    box { picking = true }
    if (picking) {
        val today = LocalDate.now()
        FutureDatePickerDialog(
            // Nobody offers food that is past its day: a listing edited after it starts from today.
            initial = ListingBestByDay.date(day)?.takeUnless { it.isBefore(today) },
            onSelect = {
                onPick(it)
                picking = false
            },
            onDismiss = { picking = false },
            confirmLabel = "Done",
        )
    }
}
