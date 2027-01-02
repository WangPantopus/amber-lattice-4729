@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "LongParameterList", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.ChipPicker
import app.pantopus.android.ui.components.ChipPickerOption
import app.pantopus.android.ui.components.ChipPickerStyle
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.switchName
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontPlace
import app.pantopus.android.ui.screens.shared.form.FormFieldGroup
import app.pantopus.android.ui.screens.shared.form.FormShell
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** Sentinel id for the "None" category chip — null can't be a chip id. */
private const val NO_CATEGORY_ID = "__none__"

private val PICKED_UP = setOf(BusinessCatalogKind.Product, BusinessCatalogKind.MenuItem)

/**
 * Add / edit a catalog item. Reuses the A13 Form archetype ([FormShell] +
 * [FormFieldGroup] + [PantopusTextField] + [ChipPicker]) rather than a
 * bespoke sheet, and carries the same field vocabulary as the React Native
 * editor (`src/components/business/tabs/CatalogTab.tsx:296-369`): name ·
 * type · price · max price · price unit · duration · description ·
 * category · featured · active-vs-draft.
 *
 * Donation items hide the price inputs: the backend rejects a fixed price
 * on `kind = donation` (`DONATION_NO_FIXED_PRICE`,
 * `backend/routes/businesses.js:2350`).
 *
 * iOS twin: `Features/Businesses/Catalog/BusinessCatalogItemEditorView.swift`.
 */
@Composable
internal fun BusinessCatalogItemEditor(
    initialDraft: BusinessCatalogItemDraft,
    isEditing: Boolean,
    categories: List<BusinessCatalogCategoryRow>,
    isSaving: Boolean,
    onClose: () -> Unit,
    onSave: (BusinessCatalogItemDraft) -> Unit,
    canSave: Boolean = true,
    accessNotice: @Composable () -> Unit = {},
    /** Whether a new item can be ordered unless its owner says no; null while that isn't known, or it isn't a new one. */
    orderableAtFirst: Boolean? = null,
    /** A copy of another item can be saved as it is. */
    isCopy: Boolean = false,
    isUploadingPhoto: Boolean = false,
    onPickPhoto: PickItemPhoto = { _, _, _ -> },
    /** Where the business sells; with more than one, the item says which have it. */
    places: List<StorefrontPlace> = emptyList(),
    /** Opens online booking for this service (Wave C, launch cut #5); null leaves it out. */
    onOnlineBooking: (() -> Unit)? = null,
    /** The count as the server has it now, after it refused a save over an older one. */
    countNow: CatalogCountNow? = null,
    onCountTaken: () -> Unit = {},
    /** The shop ships this item and this person may say what it costs. */
    showsBigItem: Boolean = false,
) {
    val original = initialDraft
    // A location removed since is a change to save, or to put right when it was the only one.
    var draft by remember(initialDraft) { mutableStateOf(initialDraft.soldAmong(places)) }
    // The business's settings can come after the form opened: they fill the switch in, and what was typed stays.
    LaunchedEffect(initialDraft, orderableAtFirst) {
        if (draft.orderable == null && orderableAtFirst != null) draft = draft.copy(orderable = orderableAtFirst)
    }
    // What is typed stays, and the next save is over the counts as they are now.
    LaunchedEffect(countNow) {
        if (countNow != null) {
            draft = draft.saw(countNow)
            onCountTaken()
        }
    }
    // Once a new item's pickup part has shown, it stays while the price is changed: a field never goes while it is typed in.
    var showedOrdering by remember(initialDraft) { mutableStateOf(false) }
    LaunchedEffect(draft.canBeOrdered) { if (draft.canBeOrdered) showedOrdering = true }
    val staysOpen = draft.isNew && draft.isBought && showedOrdering
    val waitsForPrice = draft.orderable == true && !draft.canBeOrdered && draft.orderingError == null

    FormShell(
        title = if (isEditing) "Edit item" else "New item",
        isValid = draft.isValid && canSave && !isUploadingPhoto,
        isDirty = isCopy || draft != original.copy(orderable = original.orderable ?: orderableAtFirst),
        onClose = onClose,
        onCommit = { onSave(draft) },
        rightActionLabel = null,
        bottomActionLabel = if (isEditing) "Save item" else "Add item",
        isSaving = isSaving,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().testTag("businessCatalog.editor"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s5),
        ) {
            accessNotice()
            FormFieldGroup(title = "Item") {
                PantopusTextField(
                    label = "Name",
                    value = draft.name,
                    onValueChange = { draft = draft.copy(name = it) },
                    placeholder = "e.g. Deep clean, Large pizza",
                    isRequired = true,
                    fieldTestTag = "businessCatalog.editor.name",
                )
                FieldLabel("Photo")
                CatalogItemPhotoField(
                    imageUrl = draft.imageUrl,
                    isUploading = isUploadingPhoto,
                    onPick = onPickPhoto,
                    onChange = { url, fileId -> draft = draft.copy(imageUrl = url, imageFileId = fileId) },
                )
                FieldLabel("What it is")
                ChipPicker(
                    options =
                        BusinessCatalogKind.entries.map {
                            ChipPickerOption(id = it.wire, label = it.label, icon = it.icon)
                        },
                    selectedId = draft.kind.wire,
                    onSelectionChange = { draft = draft.copy(kind = BusinessCatalogKind.from(it)) },
                    style = ChipPickerStyle.Tinted,
                    testTag = "businessCatalog.editor.kind",
                )
                PantopusTextField(
                    label = "Description",
                    value = draft.description,
                    onValueChange = { draft = draft.copy(description = it) },
                    placeholder = "What's included?",
                    fieldTestTag = "businessCatalog.editor.description",
                )
            }

            if (draft.kind != BusinessCatalogKind.Donation) {
                FormFieldGroup(title = "Pricing") {
                    PantopusTextField(
                        label = "Price",
                        value = draft.price,
                        state = draft.priceError?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
                        onValueChange = { draft = draft.copy(price = it) },
                        placeholder = "15.00",
                        keyboardType = KeyboardType.Decimal,
                        fieldTestTag = "businessCatalog.editor.price",
                    )
                    PantopusTextField(
                        label = "Max price",
                        value = draft.priceMax,
                        state = draft.maxPriceError?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
                        onValueChange = { draft = draft.copy(priceMax = it) },
                        placeholder = "For a price range",
                        keyboardType = KeyboardType.Decimal,
                        fieldTestTag = "businessCatalog.editor.priceMax",
                    )
                    PantopusTextField(
                        label = "Price is per",
                        value = draft.priceUnit,
                        onValueChange = { draft = draft.copy(priceUnit = it) },
                        placeholder = "e.g. hour, person, lb",
                        fieldTestTag = "businessCatalog.editor.priceUnit",
                    )
                    // Nobody times a loaf of bread: asked of what is done for people, or kept where it was filled in.
                    if (draft.kind !in PICKED_UP || original.durationMinutes.isNotEmpty()) {
                        PantopusTextField(
                            label = "Minutes it takes",
                            value = draft.durationMinutes,
                            state = draft.durationError?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
                            onValueChange = { draft = draft.copy(durationMinutes = it) },
                            placeholder = "e.g. 60",
                            keyboardType = KeyboardType.Number,
                            fieldTestTag = "businessCatalog.editor.duration",
                        )
                    }
                }
            }

            if (draft.orderable != null && (draft.canBeOrdered || staysOpen)) {
                FormFieldGroup(title = "Pickup orders") {
                    ToggleRow(
                        title = "Order for pickup",
                        subtitle =
                            if (waitsForPrice) {
                                "Give it one price of at least $0.50 and people can order it."
                            } else {
                                "Customers can put this in their bag and pick it up."
                            },
                        checked = draft.orderable == true,
                        onToggle = { draft = draft.copy(orderable = it, orderableByHand = it) },
                        testTag = "businessCatalog.editor.orderable",
                    )
                    draft.orderingError?.let { FieldError(it, "businessCatalog.editor.orderable.error") }
                    if (draft.orderable == true) {
                        if (draft.countedGroup == null) {
                            PantopusTextField(
                                label = "How many you have (optional)",
                                value = draft.stockLeft,
                                state = draft.stockError?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
                                onValueChange = { draft = draft.copy(stockLeft = it) },
                                placeholder = "Leave blank if you don't count",
                                keyboardType = KeyboardType.Number,
                                fieldTestTag = "businessCatalog.editor.stock",
                            )
                        }
                        CatalogSizeCountsSection(draft) { draft = draft.copy(counting = it) }
                        PantopusTextField(
                            label = "Minutes to make it (optional)",
                            value = draft.prepMinutes,
                            state = draft.prepError?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
                            onValueChange = { draft = draft.copy(prepMinutes = it) },
                            placeholder = "Your usual time",
                            keyboardType = KeyboardType.Number,
                            fieldTestTag = "businessCatalog.editor.prep",
                        )
                        CatalogOptionsEditor(draft.options, counted = draft.countedGroup?.id) { draft = draft.copy(options = it) }
                        draft.optionsError?.let { FieldError(it, "businessCatalog.editor.options.error") }
                    }
                }
            }

            if (showsBigItem) {
                BigItemField(draft) { draft = draft.copy(bigItem = it) }
            }

            if (places.isNotEmpty() && (places.size > 1 || draft.soldAt != null)) {
                CatalogItemPlacesField(
                    places = places,
                    isBought = draft.kind in PICKED_UP,
                    soldAt = draft.soldAt,
                    onChange = { draft = draft.copy(soldAt = it) },
                )
            }

            if (onOnlineBooking != null) {
                FormFieldGroup(title = "Booking") { OnlineBookingRow(onClick = onOnlineBooking) }
            }

            FormFieldGroup(title = "Placement") {
                if (categories.isNotEmpty()) {
                    FieldLabel("Category")
                    ChipPicker(
                        options =
                            listOf(ChipPickerOption(id = NO_CATEGORY_ID, label = "None")) +
                                categories.map { ChipPickerOption(id = it.id, label = it.name) },
                        selectedId = draft.categoryId ?: NO_CATEGORY_ID,
                        onSelectionChange = {
                            draft = draft.copy(categoryId = if (it == NO_CATEGORY_ID) null else it)
                        },
                        style = ChipPickerStyle.Tinted,
                        testTag = "businessCatalog.editor.category",
                    )
                }
                ToggleRow(
                    title = "Featured",
                    subtitle = "Pin this to the top of your public page.",
                    checked = draft.isFeatured,
                    onToggle = { draft = draft.copy(isFeatured = it) },
                    testTag = "businessCatalog.editor.featured",
                )
                ToggleRow(
                    title = "Save as draft",
                    subtitle = "Drafts stay hidden from others until you switch them to active.",
                    checked = draft.isDraft,
                    onToggle = { draft = draft.copy(isDraft = it) },
                    testTag = "businessCatalog.editor.draft",
                )
            }
        }
    }
}

@Composable
private fun BigItemField(
    draft: BusinessCatalogItemDraft,
    onChange: (String) -> Unit,
) {
    FormFieldGroup(title = "Shipping") {
        PantopusTextField(
            label = "Big item: costs more to ship",
            value = draft.bigItem,
            state = draft.bigItemError?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
            onValueChange = onChange,
            placeholder = "Nothing extra",
            keyboardType = KeyboardType.Decimal,
            fieldTestTag = "businessCatalog.editor.bigItem",
        )
        FieldLabel("Added for each one. Buyers always see it, even when shipping is free.")
    }
}

@Composable
private fun OnlineBookingRow(onClick: () -> Unit) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .testTag("businessCatalog.editor.onlineBooking"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(text = "Online booking", color = PantopusColors.appText, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Text(text = "Let customers pick a time themselves.", color = PantopusColors.appTextSecondary, fontSize = 11.sp)
        }
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = 18.dp,
            tint = PantopusColors.appTextMuted,
        )
    }
}

@Composable
private fun FieldError(
    text: String,
    testTag: String,
) {
    Text(text = text, style = PantopusTextStyle.caption, color = PantopusColors.error, modifier = Modifier.testTag(testTag))
}

@Composable
private fun FieldLabel(text: String) {
    Text(
        text = text,
        style = PantopusTextStyle.caption,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun ToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onToggle: (Boolean) -> Unit,
    testTag: String,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                color = PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = subtitle,
                color = PantopusColors.appTextSecondary,
                fontSize = 11.sp,
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        Switch(
            checked = checked,
            onCheckedChange = onToggle,
            colors =
                SwitchDefaults.colors(
                    checkedThumbColor = PantopusColors.appTextInverse,
                    checkedTrackColor = PantopusColors.business,
                ),
            modifier = Modifier.switchName(title).testTag(testTag),
        )
    }
}
