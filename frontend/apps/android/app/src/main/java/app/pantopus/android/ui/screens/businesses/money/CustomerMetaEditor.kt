@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "LongParameterList")
@file:OptIn(ExperimentalLayoutApi::class)

package app.pantopus.android.ui.screens.businesses.money

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.BusinessCustomerDto
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.businesses.insights.insightsPalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The privacy line under the editor (§5.3), word for word on web, iOS and Android. */
const val CUSTOMER_NOTE_HELPER = "Visible only to your team. Do not enter personal contact info or addresses."

/**
 * Wave F §5.3 — the team's private tags (at most five) and service note (at most 500 characters) for one person.
 * Editable by a teammate with `insights.view` and `inbox.reply` (or an owner or admin); read-only otherwise. The server
 * wipes both when the person hides from the business or a block exists.
 */
@Composable
internal fun CustomerMetaSection(
    customer: BusinessCustomerDto,
    canEdit: Boolean,
    save: CustomerMetaSave,
    onSave: (tags: List<String>, note: String) -> Unit,
) {
    val savedTags = customer.tags.orEmpty()
    val savedNote = customer.privateNote.orEmpty()
    // Keyed on the person and what is saved, so a save (or another person) starts the draft from the server's copy.
    var tags by rememberSaveable(customer.userId, savedTags) { mutableStateOf(savedTags) }
    var note by rememberSaveable(customer.userId, savedNote) { mutableStateOf(savedNote) }
    val full = tags.size >= CustomerMetaRules.MAX_TAGS
    val addTag: (String) -> Unit = { raw ->
        val clean = CustomerMetaRules.clean(raw)
        if (clean != null && !full && tags.none { it.equals(clean, ignoreCase = true) }) tags = tags + clean
    }
    Column(
        modifier = Modifier.fillMaxWidth().testTag("businessCustomers.meta"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        MetaHeading()
        if (!canEdit) {
            MetaReadOnly(savedTags, savedNote)
            return@Column
        }
        if (tags.isNotEmpty()) TagPills(tags, onRemove = { gone -> tags = tags - gone })
        if (full) {
            MetaLine("Five tags is the most a person can have.")
        } else {
            TagPresets(tags, onAdd = addTag)
            TagField(customer.userId, onAdd = addTag)
        }
        NoteField(note, onChange = { note = it.take(CustomerMetaRules.MAX_NOTE_LENGTH) })
        (save as? CustomerMetaSave.Failed)?.let {
            Text(
                it.message,
                color = insightsPalette.down,
                fontSize = 13.sp,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        val changed = tags != savedTags || note.trim() != savedNote
        if (changed || save == CustomerMetaSave.Saving) {
            SaveButton(saving = save == CustomerMetaSave.Saving, onClick = { onSave(tags, note) })
        }
    }
}

@Composable
private fun MetaHeading() {
    val palette = insightsPalette
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        PantopusIconImage(icon = PantopusIcon.Lock, contentDescription = null, size = 14.dp, tint = palette.textSecondary)
        Text(
            text = "TAGS & PRIVATE NOTE",
            color = palette.textSecondary,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            modifier = Modifier.semantics { heading() },
        )
    }
}

@Composable
private fun MetaLine(text: String) {
    Text(text, color = insightsPalette.textSecondary, fontSize = 12.5.sp)
}

/** For someone who may read but not edit: the saved tags and note, and the privacy line. */
@Composable
private fun MetaReadOnly(
    tags: List<String>,
    note: String,
) {
    val palette = insightsPalette
    if (tags.isEmpty() && note.isEmpty()) {
        Text("No tags or note yet.", color = palette.textSecondary, fontSize = 14.sp)
    }
    if (tags.isNotEmpty()) TagPills(tags, onRemove = null)
    if (note.isNotEmpty()) {
        Text(note, color = palette.text, fontSize = 15.sp, modifier = Modifier.testTag("businessCustomers.meta.note"))
    }
    MetaLine(CUSTOMER_NOTE_HELPER)
}

/** The suggested tags the person doesn't carry yet. */
@Composable
private fun TagPresets(
    tags: List<String>,
    onAdd: (String) -> Unit,
) {
    val palette = insightsPalette
    val suggestions = CustomerMetaRules.PRESETS.filter { preset -> tags.none { it.equals(preset, ignoreCase = true) } }
    if (suggestions.isEmpty()) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        suggestions.forEach { preset ->
            Row(
                modifier =
                    Modifier
                        .heightIn(min = 36.dp)
                        .clip(RoundedCornerShape(Radii.pill))
                        .border(1.dp, palette.border, RoundedCornerShape(Radii.pill))
                        .clickable(role = Role.Button) { onAdd(preset) }
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                        .semantics { contentDescription = "Add tag $preset" }
                        .testTag("businessCustomers.meta.preset.$preset"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                PantopusIconImage(icon = PantopusIcon.Plus, contentDescription = null, size = 12.dp, tint = palette.textSecondary)
                Text(preset, color = palette.textStrong, fontSize = 13.sp)
            }
        }
    }
}

/** A tag of the team's own words; Done or Add puts it on, and a word the server would refuse says why. */
@Composable
private fun TagField(
    personKey: String,
    onAdd: (String) -> Unit,
) {
    val palette = insightsPalette
    var typed by rememberSaveable(personKey) { mutableStateOf("") }
    val typedClean = CustomerMetaRules.clean(typed)
    val add = {
        onAdd(typed)
        typed = ""
    }
    Row(
        modifier =
            Modifier
                .keepsKeyboard()
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(palette.surface)
                .border(1.dp, palette.border, RoundedCornerShape(Radii.lg))
                .padding(horizontal = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.Tag, contentDescription = null, size = 16.dp, tint = palette.textSecondary)
        BasicTextField(
            value = typed,
            onValueChange = { typed = it.take(CustomerMetaRules.MAX_TAG_LENGTH) },
            singleLine = true,
            textStyle = PantopusTextStyle.body.copy(color = palette.text),
            cursorBrush = SolidColor(palette.accent),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
            keyboardActions =
                KeyboardActions(onDone = {
                    add()
                    defaultKeyboardAction(ImeAction.Done)
                }),
            modifier = Modifier.weight(1f).semantics { contentDescription = "New tag" }.testTag("businessCustomers.meta.tagField"),
            decorationBox = { inner ->
                if (typed.isEmpty()) Text("Add your own tag", style = PantopusTextStyle.body, color = palette.textSecondary)
                inner()
            },
        )
        if (typedClean != null) {
            Text(
                text = "Add",
                color = palette.accent,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier.clickable(
                        role = Role.Button,
                        onClick = add,
                    ).padding(Spacing.s2).testTag("businessCustomers.meta.addTag"),
            )
        }
    }
    if (typed.isNotBlank() && typedClean == null) {
        Text(
            "Tags use letters, numbers, spaces and hyphens, up to ${CustomerMetaRules.MAX_TAG_LENGTH} characters.",
            color = palette.down,
            fontSize = 12.5.sp,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
}

/** The private note's box, its privacy line and its count. */
@Composable
private fun NoteField(
    note: String,
    onChange: (String) -> Unit,
) {
    val palette = insightsPalette
    Box(
        modifier =
            Modifier
                .keepsKeyboard()
                .fillMaxWidth()
                .heightIn(min = 96.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(palette.surface)
                .border(1.dp, palette.border, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3),
    ) {
        BasicTextField(
            value = note,
            onValueChange = onChange,
            textStyle = PantopusTextStyle.body.copy(color = palette.text),
            cursorBrush = SolidColor(palette.accent),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier =
                Modifier.fillMaxWidth().semantics { contentDescription = "Private service note" }.testTag(
                    "businessCustomers.meta.noteField",
                ),
            decorationBox = { inner ->
                if (note.isEmpty()) {
                    Text(
                        "A note for your team, like “Prefers morning visits”",
                        style = PantopusTextStyle.body,
                        color = palette.textSecondary,
                    )
                }
                inner()
            },
        )
    }
    Row(verticalAlignment = Alignment.Top) {
        Text(
            CUSTOMER_NOTE_HELPER,
            color = palette.textSecondary,
            fontSize = 12.5.sp,
            modifier = Modifier.weight(1f).testTag("businessCustomers.meta.helper"),
        )
        Text(
            "${note.length}/${CustomerMetaRules.MAX_NOTE_LENGTH}",
            color = palette.textSecondary,
            fontSize = 12.sp,
            modifier =
                Modifier.padding(start = Spacing.s2).semantics {
                    contentDescription = "${note.length} of ${CustomerMetaRules.MAX_NOTE_LENGTH} characters"
                },
        )
    }
}

@Composable
private fun SaveButton(
    saving: Boolean,
    onClick: () -> Unit,
) {
    val palette = insightsPalette
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(if (saving) palette.barIdle else palette.accent)
                .clickable(role = Role.Button, enabled = !saving, onClick = onClick)
                .testTag("businessCustomers.meta.save"),
        contentAlignment = Alignment.Center,
    ) {
        Text(if (saving) "Saving…" else "Save for your team", color = palette.onAccent, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** The tag pills; [onRemove] adds an × to each. */
@Composable
internal fun TagPills(
    tags: List<String>,
    onRemove: ((String) -> Unit)?,
    max: Int = Int.MAX_VALUE,
) {
    val palette = insightsPalette
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        tags.take(max).forEach { tag ->
            Row(
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(palette.accentBg)
                        .then(
                            if (onRemove != null) {
                                Modifier
                                    .heightIn(min = 36.dp)
                                    .clickable(role = Role.Button) { onRemove(tag) }
                                    .semantics { contentDescription = "Tag $tag. Remove" }
                            } else {
                                Modifier
                            },
                        ).padding(horizontal = 9.dp, vertical = 3.dp)
                        .testTag("businessCustomers.tag.$tag"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(tag, color = palette.accent, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                if (onRemove != null) {
                    PantopusIconImage(
                        icon = PantopusIcon.X,
                        contentDescription = null,
                        size = 11.dp,
                        tint = palette.accent,
                    )
                }
            }
        }
        if (tags.size > max) {
            Text("+${tags.size - max}", color = palette.textSecondary, fontSize = 12.5.sp, modifier = Modifier.padding(vertical = 3.dp))
        }
    }
}
