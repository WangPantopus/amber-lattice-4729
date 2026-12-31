@file:Suppress("MagicNumber", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.quotes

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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** What a line is for and its price, side by side; one above the other once the text is large. */
@Composable
internal fun QuoteLineFields(
    line: QuoteLineDraft,
    onDescription: (String) -> Unit,
    onAmount: (String) -> Unit,
    /** Null for a line that has to stay. */
    onRemove: (() -> Unit)?,
    modifier: Modifier = Modifier,
    descriptionModifier: Modifier = Modifier,
) {
    val stacked = LocalDensity.current.fontScale > LARGE_TEXT
    val description: @Composable (Modifier) -> Unit = { fill ->
        PantopusTextField(
            label = if (line.quantity > 1) "What's it for? (× ${line.quantity})" else "What's it for?",
            value = line.description,
            onValueChange = onDescription,
            placeholder = "Deep clean",
            modifier = fill.then(descriptionModifier),
            fieldTestTag = "quoteSheet.line.what",
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
        )
    }
    val price: @Composable (Modifier) -> Unit = { fill ->
        PantopusTextField(
            label = if (line.quantity > 1) "Price each" else "Price",
            value = line.amount,
            onValueChange = onAmount,
            placeholder = "$0.00",
            modifier = fill,
            fieldTestTag = "quoteSheet.line.price",
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
        )
    }
    if (stacked) {
        Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            description(Modifier.fillMaxWidth())
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                price(Modifier.weight(1f))
                onRemove?.let { RemoveButton(label = "Remove this line", tag = "quoteSheet.removeLine", onClick = it) }
            }
        }
    } else {
        Row(
            modifier = modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            description(Modifier.weight(1f))
            price(Modifier.width(112.dp))
            onRemove?.let { RemoveButton(label = "Remove this line", tag = "quoteSheet.removeLine", onClick = it) }
        }
    }
}

@Composable
internal fun VisitFields(
    terms: QuoteVisitTerms,
    change: (QuoteVisitTerms?) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        QuoteExtraField(removeLabel = "Remove visit terms", onRemove = { change(null) }) { fill ->
            Text("Visit terms", modifier = fill, color = PantopusColors.appText, fontWeight = FontWeight.SemiBold)
        }
        Text(
            "Price the first visit above, including any setup or deep clean. Leave out addresses and entry instructions.",
            color = PantopusColors.appTextSecondary,
            fontSize = 14.sp,
        )
        VisitField("What’s included each visit", "included", terms.included, "Rooms and work you can offer") {
            change(terms.copy(included = it))
        }
        VisitField("What’s excluded", "excluded", terms.excluded, "Other rooms or tasks") { change(terms.copy(excluded = it)) }
        VisitField("First visit setup", "setup", terms.setup, "Describe it or enter “None”") { change(terms.copy(setup = it)) }
        VisitCadence(terms, change)
        VisitField("Who will come, if known", "team", terms.team, "Same team or subject to availability") {
            change(terms.copy(team = it))
        }
        VisitField("Moving, skipping or cancelling", "changes", terms.changes, "Notice and any fees") {
            change(terms.copy(changes = it))
        }
    }
}

@Composable
private fun VisitField(
    label: String,
    tag: String,
    value: String,
    hint: String,
    onValueChange: (String) -> Unit,
) {
    PantopusTextField(
        label = label,
        value = value,
        onValueChange = onValueChange,
        modifier = Modifier.fillMaxWidth(),
        fieldTestTag = "quoteSheet.visits.$tag",
        placeholder = hint,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun VisitCadence(
    terms: QuoteVisitTerms,
    change: (QuoteVisitTerms) -> Unit,
) {
    Text("Visits you offer", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        QuoteVisitTerms.Cadence.entries.forEach { cadence ->
            QuoteChoiceChip(cadence.label, cadence == terms.cadence, "quoteSheet.visits.${cadence.name}") {
                val total = if (cadence == QuoteVisitTerms.Cadence.Once) "" else terms.repeatTotal
                change(terms.copy(cadence = cadence, repeatTotal = total))
            }
        }
    }
    if (terms.cadence != QuoteVisitTerms.Cadence.Once) {
        PantopusTextField(
            label = "Total per repeat visit, including tax",
            value = terms.repeatTotal,
            onValueChange = { change(terms.copy(repeatTotal = it)) },
            placeholder = "Leave blank for a separate quote",
            modifier = Modifier.fillMaxWidth(),
            fieldTestTag = "quoteSheet.visits.repeatTotal",
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
        )
    }
}

@Composable
internal fun VisitPreview(words: String) {
    Column(
        modifier = Modifier.fillMaxWidth().testTag("quoteSheet.visits.preview"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text("What the customer will see", color = PantopusColors.appText, fontWeight = FontWeight.SemiBold)
        Text(words, color = PantopusColors.appText, fontSize = 14.sp)
        Text("${words.length} of 1,000 characters", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
    }
}

/** A field the person asked for, with the way to put it away again. */
@Composable
internal fun QuoteExtraField(
    removeLabel: String,
    onRemove: () -> Unit,
    field: @Composable (Modifier) -> Unit,
) {
    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        field(Modifier.weight(1f))
        RemoveButton(label = removeLabel, tag = "quoteSheet.removeExtra", onClick = onRemove)
    }
}

@Composable
internal fun RemoveButton(
    label: String,
    tag: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(44.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label }
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
    }
}

/** "Add a line", "Deposit", "When"…: one tap shows the field and takes the button away. */
@Composable
internal fun QuoteAddChip(
    label: String,
    tag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .heightIn(min = 40.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurface)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = PantopusIcon.Plus, contentDescription = null, size = 14.dp, tint = PantopusColors.business)
        Text(text = label, color = PantopusColors.appText, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** One of a few set choices (how long the visit takes). */
@Composable
internal fun QuoteChoiceChip(
    label: String,
    chosen: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    Text(
        text = label,
        color = if (chosen) PantopusColors.appTextInverse else PantopusColors.appText,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (chosen) PantopusColors.business else PantopusColors.appSurface)
                .border(1.dp, if (chosen) PantopusColors.business else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .clickable(role = Role.RadioButton, onClick = onClick)
                .semantics { selected = chosen }
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag(tag),
    )
}

/** A tappable box that shows a date (or a date and time) and opens its picker. */
@Composable
internal fun QuotePickerBox(
    label: String,
    value: String?,
    placeholder: String,
    tag: String,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(text = label, color = PantopusColors.appTextSecondary, fontSize = 12.sp)
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .clickable(role = Role.Button, onClick = onClick)
                    .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                    .testTag(tag),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(icon = PantopusIcon.Calendar, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
            Text(
                text = value ?: placeholder,
                color = if (value == null) PantopusColors.appTextMuted else PantopusColors.appText,
                fontSize = 14.sp,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/** Text this much larger than normal gets one field to a row. */
private const val LARGE_TEXT = 1.3f
