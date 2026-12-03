@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * "Add a tip" under an invoice that offers one (Wave A): the server's presets, Custom and No tip, all drawn alike and
 * none chosen at first. Custom asks the server to price the typed tip and shows the total it answers. The caption is
 * the server's `tip_note`.
 */
@Composable
fun InvoiceTipSelector(
    state: InvoiceTipState,
    onSelect: (InvoiceTipSelection) -> Unit,
    onCustomText: (String) -> Unit,
    onQuoteCustom: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val quote = state.quote
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .padding(Spacing.s4)
                .testTag("invoiceTip.selector"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text("Add a tip", color = PantopusColors.appText, fontSize = 16.sp, fontWeight = FontWeight.Bold)
        // Every choice is the same size: the row takes the tallest one's height.
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.height(IntrinsicSize.Min)) {
            quote.tipChoices.forEach { choice ->
                TipOption(
                    title = choice.label,
                    sub = choice.tipText,
                    selected = state.selection == InvoiceTipSelection.Preset(choice.key),
                    tag = "invoiceTip.${choice.key}",
                    modifier = Modifier.weight(1f).fillMaxHeight(),
                ) { onSelect(InvoiceTipSelection.Preset(choice.key)) }
            }
            if (quote.customTip != null) {
                TipOption(
                    title = "Custom",
                    sub = null,
                    selected = state.selection == InvoiceTipSelection.Custom,
                    tag = "invoiceTip.custom",
                    modifier = Modifier.weight(1f).fillMaxHeight(),
                ) { onSelect(InvoiceTipSelection.Custom) }
            }
            if (quote.noTip != null) {
                TipOption(
                    title = "No tip",
                    sub = null,
                    selected = state.selection == InvoiceTipSelection.NoTip,
                    tag = "invoiceTip.none",
                    modifier = Modifier.weight(1f).fillMaxHeight(),
                ) { onSelect(InvoiceTipSelection.NoTip) }
            }
        }
        if (state.selection == InvoiceTipSelection.Custom) {
            PantopusTextField(
                label = "Tip ($)",
                value = state.customText,
                onValueChange = onCustomText,
                placeholder = "0.00",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                fieldTestTag = "invoiceTip.customAmount",
            )
            GhostButton(
                title = "Update total",
                onClick = onQuoteCustom,
                isLoading = state.quoting,
                modifier = Modifier.testTag("invoiceTip.customQuote"),
            )
        }
        state.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("invoiceTip.error")) }
        if (state.chosen != null) {
            Text(
                "You pay ${state.totalText}",
                color = PantopusColors.appText,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.testTag("invoiceTip.total"),
            )
        }
        quote.tipNote?.let {
            Text(it, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp, modifier = Modifier.testTag("invoiceTip.note"))
        }
    }
}

/** One tip choice. Every choice is drawn the same way; only the chosen one is marked. */
@Composable
private fun TipOption(
    title: String,
    sub: String?,
    selected: Boolean,
    tag: String,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Column(
        modifier =
            modifier
                .heightIn(min = 56.dp)
                .clip(RoundedCornerShape(Radii.md))
                .border(
                    if (selected) 2.dp else 1.dp,
                    if (selected) PantopusColors.primary600 else PantopusColors.appBorder,
                    RoundedCornerShape(Radii.md),
                ).background(if (selected) PantopusColors.infoBg else PantopusColors.appSurface)
                .clickable(role = Role.RadioButton, onClick = onClick)
                .semantics { this.selected = selected }
                .padding(horizontal = Spacing.s1, vertical = Spacing.s2)
                .testTag(tag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            title,
            color = PantopusColors.appText,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            maxLines = 1,
        )
        sub?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 11.5.sp, textAlign = TextAlign.Center, maxLines = 1) }
    }
}
