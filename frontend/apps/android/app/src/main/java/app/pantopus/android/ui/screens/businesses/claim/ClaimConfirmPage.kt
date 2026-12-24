@file:Suppress("MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.claim

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.businesses.BusinessTrustLineDto
import app.pantopus.android.ui.components.ChipPicker
import app.pantopus.android.ui.components.ChipPickerOption
import app.pantopus.android.ui.components.ChipPickerStyle
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogItemDraft
import app.pantopus.android.ui.screens.businesses.create_business.steps.BusinessTypePicker
import app.pantopus.android.ui.screens.businesses.create_business.steps.HoursEditor
import app.pantopus.android.ui.screens.shared.wizard.blocks.HeadlineBlock
import app.pantopus.android.ui.screens.shared.wizard.blocks.SubcopyBlock
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** K4: "Verified with …", then the page filled in, every value with where it came from, to confirm or fix. */
@Composable
internal fun ClaimConfirmPage(
    state: ClaimUiState,
    onForm: ((ClaimForm) -> ClaimForm) -> Unit,
) {
    val name = state.form?.name?.value ?: state.picked?.name ?: "Your business"
    if (state.verified) {
        ClaimNote(
            title = state.verifiedWith?.let { "Verified with $it" } ?: "Verified",
            text =
                ClaimCopy.verifiedText(state.proof, name) +
                    if (state.nonprofitVerified) "\n" + ClaimCopy.NONPROFIT_VERIFIED else "",
            tone = ClaimNoteTone.Success,
            testTag = "businessClaim.verified",
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
    } else {
        ClaimNote(
            title = "Not verified yet",
            text = "Your page can go live now. Prove it's yours later from your business's page to get the verified badge.",
            tone = ClaimNoteTone.Info,
            testTag = "businessClaim.unverified",
        )
    }
    HeadlineBlock("We filled in your page")
    SubcopyBlock(
        state.form?.sourceSummary?.let { "From $it. Change anything before you publish." }
            ?: "Check what your page says before you publish.",
    )
    val form = state.form
    if (state.loadingForm || form == null) {
        ClaimCard {
            repeat(4) {
                Column(Modifier.padding(vertical = Spacing.s3), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    Shimmer(width = 90.dp, height = 12.dp)
                    Shimmer(width = 200.dp, height = 18.dp)
                }
            }
        }
        return
    }
    form.websiteNote?.let { ClaimNote(text = it, tone = ClaimNoteTone.Info) }
    ClaimOverline("Details")
    ClaimCard(modifier = Modifier.testTag("businessClaim.details")) {
        PrefillField("Business name", form.name, "businessClaim.name") { v -> onForm { it.copy(name = it.name.copy(value = v)) } }
        PrefillField("About", form.description, "businessClaim.description") { v ->
            onForm {
                it.copy(description = it.description.copy(value = v))
            }
        }
        PrefillField(
            "Phone",
            form.phone,
            "businessClaim.phone",
            KeyboardType.Phone,
        ) { v -> onForm { it.copy(phone = it.phone.copy(value = v)) } }
        PrefillField(
            "Email on your page",
            form.email,
            "businessClaim.email",
            KeyboardType.Email,
        ) { v -> onForm { it.copy(email = it.email.copy(value = v)) } }
        PrefillField("Website", form.website, "businessClaim.website", KeyboardType.Uri) { v ->
            onForm {
                it.copy(website = it.website.copy(value = v))
            }
        }
    }
    ClaimOverline("What you do")
    ClaimCard(modifier = Modifier.testTag("businessClaim.categories")) {
        if (form.categoryOptions.isNotEmpty()) {
            ChipPicker(
                options = form.categoryOptions.map { ChipPickerOption(id = it, label = it) },
                selectedIds = form.categories.toSet(),
                onSelectionChange = { picked ->
                    onForm { f -> f.copy(categories = f.categoryOptions.filter { it in picked }.take(MAX_CATEGORIES)) }
                },
                style = ChipPickerStyle.Tinted,
                testTag = "businessClaim.categoryChips",
                modifier = Modifier.padding(vertical = Spacing.s2),
            )
            ClaimSourceLine(form.categoriesSource?.let { "From $it" })
        }
        AddLine(
            label = if (form.categoryOptions.isEmpty()) "What you do" else "Something else you do",
            placeholder = "e.g. Gutter cleaning, Coffee shop",
            testTag = "businessClaim.addCategory",
            onAdd = { typed ->
                onForm { f ->
                    val name = typed.take(MAX_CATEGORY_LENGTH)
                    f.copy(
                        categoryOptions = (f.categoryOptions + name).distinct(),
                        categories = (f.categories + name).distinct().takeLast(MAX_CATEGORIES),
                    )
                }
            },
        )
        Column(Modifier.padding(top = Spacing.s3, bottom = Spacing.s2)) {
            BusinessTypePicker(
                selected = form.entityType,
                onSelect = { type -> onForm { it.copy(entityType = type) } },
                testTag = "businessClaim.businessType",
            )
        }
    }
    ClaimOverline("Where")
    WhereCard(form, onForm)
    ClaimOverline("Hours")
    HoursCard(form, onForm)
    ClaimOverline("Starter services")
    StarterItems(form, onForm)
    if (form.official.isNotEmpty()) {
        // The public page gets these lines only once a proof links the record: skipped, they wait for it.
        ClaimOverline(if (state.verified) "Shown on your page" else "Shown once you prove it's yours")
        ClaimTrustLines(lines = form.official, testTag = "businessClaim.official")
    }
    state.publishError?.let {
        RevealOnChange(it) {
            ClaimNote(
                text = it,
                tone = ClaimNoteTone.Warning,
                testTag = "businessClaim.publishError",
                modifier =
                    Modifier.semantics {
                        liveRegion = LiveRegionMode.Polite
                    },
            )
        }
    }
}

private const val MAX_CATEGORIES = 3
private const val MAX_CATEGORY_LENGTH = 50

/** A text box with an Add action: K4's own category, or a service of the owner's own. */
@Composable
private fun AddLine(
    label: String,
    placeholder: String,
    testTag: String,
    onAdd: (String) -> Unit,
) {
    var text by remember { mutableStateOf("") }
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s2),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusTextField(
            label = label,
            value = text,
            onValueChange = { text = it },
            placeholder = placeholder,
            fieldTestTag = testTag,
            modifier = Modifier.weight(1f),
        )
        Text(
            "Add",
            style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
            color = if (text.isBlank()) PantopusColors.appTextMuted else PantopusColors.primary600,
            modifier =
                Modifier
                    .heightIn(min = 48.dp)
                    .clickable(enabled = text.isNotBlank(), role = Role.Button) {
                        onAdd(text.trim())
                        text = ""
                    }
                    .padding(Spacing.s3)
                    .testTag("$testTag.add"),
        )
    }
}

@Composable
private fun PrefillField(
    label: String,
    prefill: ClaimPrefill,
    testTag: String,
    keyboardType: KeyboardType = KeyboardType.Text,
    onChange: (String) -> Unit,
) {
    Column(modifier = Modifier.padding(vertical = Spacing.s2)) {
        PantopusTextField(
            label = label,
            value = prefill.value,
            onValueChange = onChange,
            keyboardType = keyboardType,
            fieldTestTag = testTag,
            isDirty = prefill.changedByOwner,
        )
        val line =
            when {
                prefill.changedByOwner -> "Changed by you" + (prefill.sourceLabel?.let { " · $it said \"${prefill.filled}\"" } ?: "")
                prefill.sourceLabel != null -> sourceLine("Filled in from ${prefill.sourceLabel}", prefill.checkedOn)
                else -> null
            }
        ClaimSourceLine(line, icon = if (prefill.changedByOwner) PantopusIcon.Pencil else PantopusIcon.Shield)
        prefill.alternatives.forEach { alt ->
            Text(
                "Use \"${alt.value}\"" + (alt.sourceLabel?.let { " from $it" } ?: ""),
                style = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.primary600,
                modifier =
                    Modifier
                        .heightIn(min = 44.dp)
                        .clickable(role = Role.Button) { onChange(alt.value) }
                        .padding(vertical = Spacing.s2)
                        .testTag("$testTag.alternative"),
            )
        }
    }
}

@Composable
private fun WhereCard(
    form: ClaimForm,
    onForm: ((ClaimForm) -> ClaimForm) -> Unit,
) {
    ClaimCard(modifier = Modifier.testTag("businessClaim.where")) {
        if (!form.homeLike && form.street.isNotBlank()) {
            WhereOption(
                title = "Customers come to us",
                detail = "Your page shows ${form.street}.",
                selected = !form.serviceArea,
                testTag = "businessClaim.where.address",
                onClick = { onForm { it.copy(serviceArea = false) } },
            )
            ClaimDivider()
        }
        WhereOption(
            title = "We go to customers",
            detail = "Your page shows ${form.whereLine.ifBlank { "your city" }}. Your street is never shown.",
            selected = form.serviceArea,
            testTag = "businessClaim.where.serviceArea",
            onClick = { onForm { it.copy(serviceArea = true) } },
        )
        if (form.homeLike) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(vertical = Spacing.s2),
            ) {
                PantopusIconImage(icon = PantopusIcon.Lock, contentDescription = null, size = 14.dp, tint = PantopusColors.appTextSecondary)
                Text("Home-based. Your street is never shown.", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.padding(vertical = Spacing.s2)) {
            PantopusTextField(
                label = "City",
                value = form.city,
                onValueChange = { v -> onForm { it.copy(city = v) } },
                fieldTestTag = "businessClaim.city",
                modifier = Modifier.weight(2f),
            )
            PantopusTextField(
                label = "State",
                value = form.state,
                onValueChange = { v -> onForm { it.copy(state = v.take(2).uppercase()) } },
                fieldTestTag = "businessClaim.state",
                modifier = Modifier.weight(1f),
            )
        }
        ClaimSourceLine(sourceLine(form.whereSource, form.whereCheckedOn))
    }
}

@Composable
private fun WhereOption(
    title: String,
    detail: String,
    selected: Boolean,
    testTag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
                .padding(vertical = Spacing.s2)
                .testTag(testTag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold), color = PantopusColors.appText)
            Text(detail, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
        }
        RadioButton(selected = selected, onClick = null, colors = RadioButtonDefaults.colors(selectedColor = PantopusColors.business))
    }
}

@Composable
private fun HoursCard(
    form: ClaimForm,
    onForm: ((ClaimForm) -> ClaimForm) -> Unit,
) {
    if (!form.addHours) {
        ClaimCard(modifier = Modifier.testTag("businessClaim.hours")) {
            Text(
                if (form.hoursSource == null) "No public record has your hours. Add them and your page shows them." else "Hours are off.",
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(vertical = Spacing.s2),
            )
            ClaimActionRow(
                title = "Add your hours",
                icon = PantopusIcon.Clock,
                onClick = { onForm { it.copy(addHours = true) } },
                testTag = "businessClaim.addHours",
            )
        }
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.testTag("businessClaim.hours")) {
        HoursEditor(
            hours = form.hours,
            onToggleDayClosed = { day ->
                onForm { f ->
                    f.copy(
                        hours =
                            f.hours.map {
                                if (it.dayOfWeek != day) {
                                    it
                                } else if (it.isClosed) {
                                    it.copy(
                                        isClosed = false,
                                        openTime = it.openTime.ifBlank { "09:00" },
                                        closeTime = it.closeTime.ifBlank { "17:00" },
                                    )
                                } else {
                                    it.copy(isClosed = true)
                                }
                            },
                    )
                }
            },
            onDayChange = { day -> onForm { f -> f.copy(hours = f.hours.map { if (it.dayOfWeek == day.dayOfWeek) day else it }) } },
            onSkipHours = { onForm { it.copy(addHours = false) } },
            skipLabel = "Don't show hours",
        )
        ClaimSourceLine(form.hoursSource?.let { "From $it" })
        ExtraHours(form, onForm)
        val plan = BusinessClaimPublisher.hoursPlan(form)
        if (plan.folded || plan.closedLeftOut) {
            Text(
                if (plan.folded) {
                    "That's more than seven time ranges, the most a week holds. Each day with two ranges is saved as one span " +
                        "from its first opening to its last closing, with both ranges in that day's note, and closed days are " +
                        "left unset. You can change them later in Locations & Hours."
                } else {
                    "Closed days are left unset so the open times fit in a week's seven rows."
                },
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.testTag("businessClaim.hoursTrimmed"),
            )
        }
        if (form.serviceArea) {
            Text(
                "Hours show once your page has an address. You can add one on your page later.",
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextMuted,
            )
        }
    }
}

/** A split day's later openings ("Also open Mon, 17:00 – 21:00"), each one the owner can drop. */
@Composable
private fun ExtraHours(
    form: ClaimForm,
    onForm: ((ClaimForm) -> ClaimForm) -> Unit,
) {
    val extras = form.extraHours.filter { extra -> form.hours.any { it.dayOfWeek == extra.dayOfWeek && !it.isClosed } }
    if (extras.isEmpty()) return
    ClaimCard(modifier = Modifier.testTag("businessClaim.extraHours")) {
        extras.forEachIndexed { index, extra ->
            if (index > 0) ClaimDivider()
            Row(
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Also open ${extra.shortLabel}, ${extra.openTime} – ${extra.closeTime}",
                    style = PantopusTextStyle.body,
                    color = PantopusColors.appText,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    "Remove",
                    style = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold),
                    color = PantopusColors.primary600,
                    modifier =
                        Modifier
                            .heightIn(min = 44.dp)
                            .clickable(role = Role.Button) { onForm { f -> f.copy(extraHours = f.extraHours - extra) } }
                            .padding(Spacing.s2),
                )
            }
        }
    }
}

@Composable
private fun StarterItems(
    form: ClaimForm,
    onForm: ((ClaimForm) -> ClaimForm) -> Unit,
) {
    ClaimCard(modifier = Modifier.testTag("businessClaim.items")) {
        if (form.items.isEmpty()) {
            Text(
                "Add what you sell or the services you offer. Your page needs at least one before it goes live.",
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(vertical = Spacing.s2),
            )
        }
        form.items.forEachIndexed { index, item ->
            if (index > 0) ClaimDivider()
            Column(modifier = Modifier.padding(vertical = Spacing.s2)) {
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .toggleable(value = item.picked, role = Role.Checkbox) { checked ->
                                onForm {
                                        f ->
                                    f.copy(items = f.items.mapIndexed { i, row -> if (i == index) row.copy(picked = checked) else row })
                                }
                            },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    Checkbox(
                        checked = item.picked,
                        onCheckedChange = null,
                        colors = CheckboxDefaults.colors(checkedColor = PantopusColors.business),
                    )
                    Text(
                        item.name,
                        style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
                        color = PantopusColors.appText,
                        modifier = Modifier.weight(1f),
                    )
                }
                if (item.picked) {
                    PantopusTextField(
                        label = "Price",
                        value = item.price,
                        onValueChange = {
                                v ->
                            onForm {
                                    f ->
                                f.copy(items = f.items.mapIndexed { i, row -> if (i == index) row.copy(price = v) else row })
                            }
                        },
                        placeholder = "In dollars, or leave blank",
                        state =
                            if (item.price.isNotBlank() && BusinessCatalogItemDraft.centsOf(item.price) == null) {
                                PantopusFieldState.Error("Enter the price in dollars, like 15 or 15.50.")
                            } else {
                                PantopusFieldState.Default
                            },
                        keyboardType = KeyboardType.Decimal,
                        fieldTestTag = "businessClaim.itemPrice.$index",
                    )
                }
                item.sourceLabel?.let { ClaimSourceLine(it, icon = PantopusIcon.Sparkles) }
            }
        }
        if (form.items.any { it.sourceLabel != null }) {
            Text(
                "Suggested from your website — review before saving. Prices show only where your site printed one.",
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextMuted,
                modifier = Modifier.padding(vertical = Spacing.s2),
            )
        }
        AddLine(
            label = "Add a service",
            placeholder = "e.g. Gutter cleaning",
            testTag = "businessClaim.addItem",
            onAdd = { name ->
                onForm { f ->
                    f.copy(
                        items =
                            f.items +
                                ClaimStarterItem(name, kind = "service", price = "", description = null, sourceLabel = null, picked = true),
                    )
                }
            },
        )
    }
}

/** P1's card and K4's "Shown on your page": each official line with its state, then the source and its date. */
@Composable
internal fun ClaimTrustLines(
    lines: List<BusinessTrustLineDto>,
    testTag: String,
    source: String? = null,
    checkedOn: String? = null,
) {
    ClaimCard(modifier = Modifier.testTag(testTag)) {
        lines.forEachIndexed { index, line ->
            if (index > 0) ClaimDivider()
            TrustLineRow(line)
        }
        ClaimDivider()
        val first = lines.firstOrNull()
        ClaimSourceLine(
            listOfNotNull(source ?: first?.sourceLabel, ClaimDates.long(checkedOn ?: first?.checkedOn)?.let { "checked $it" })
                .joinToString(" · ")
                .takeIf { it.isNotBlank() },
            modifier = Modifier.padding(vertical = Spacing.s2),
        )
    }
}

@Composable
private fun TrustLineRow(line: BusinessTrustLineDto) {
    val (icon, tint, word) =
        when (line.state) {
            "warn" -> Triple(PantopusIcon.Clock, PantopusColors.warning, "Ends soon")
            "bad" -> Triple(PantopusIcon.AlertCircle, PantopusColors.error, "Not current")
            else -> Triple(PantopusIcon.CheckCircle, PantopusColors.success, "Current")
        }
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s3).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.Top,
    ) {
        PantopusIconImage(icon = icon, contentDescription = word, size = 20.dp, tint = tint)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                line.text,
                style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
                color = if (line.state == "bad") PantopusColors.error else PantopusColors.appText,
            )
            // Plan rule 3: the business's own words on this line, with their date.
            line.response?.takeIf { it.text.isNotBlank() }?.let { reply ->
                Text(
                    listOfNotNull("The business says", ClaimDates.short(reply.at)).joinToString(", ") + ": " + reply.text,
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}
