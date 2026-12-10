@file:Suppress("MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteDetailDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteLineDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteRowDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.SupportLinkedText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The full quote over the chat: every line, the note, when, the deposit and the rest, and the card's own buttons. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatQuoteDetailSheet(
    open: ChatQuoteDetail,
    actions: ChatQuoteCardActions,
    onRetry: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s5)
                    .padding(bottom = Spacing.s5)
                    .testTag("quoteDetail"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            // A long quote scrolls; its buttons stay in reach.
            Column(
                modifier = Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                QuoteDetailBody(open, onRetry)
            }
            open.notice?.let {
                SupportLinkedText(
                    text = it,
                    supportUrl = open.noticeSupportUrl,
                    style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("quoteDetail.notice"),
                )
                // A refund still on its way: the same request again, never refunded twice.
                open.noticeRetry?.let { retry ->
                    GhostButton(title = "Try again", onClick = retry, modifier = Modifier.testTag("quoteDetail.retry"))
                }
            }
            QuoteButtons(card = open.card, actions = actions, tagPrefix = "quoteDetail")
        }
    }
}

@Composable
private fun QuoteDetailBody(
    open: ChatQuoteDetail,
    onRetry: () -> Unit,
) {
    val card = open.card
    val detail = open.detail
    QuoteHeading(card)
    card.title?.takeIf { it.isNotBlank() }?.let {
        Text(text = it, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        QuotePrice(card, tagPrefix = "quoteDetail")
        card.detailText?.takeIf { it.isNotBlank() }?.let {
            Text(text = it, fontSize = 14.sp, color = PantopusColors.appTextSecondary)
        }
    }
    QuoteWhen(card)
    card.visitText?.takeIf { it.isNotBlank() }?.let {
        Text(text = it, fontSize = 14.sp, color = PantopusColors.appText, modifier = Modifier.testTag("quoteDetail.visit"))
    }
    when {
        detail != null -> QuoteLines(detail, card)
        open.error != null -> {
            Text(text = open.error, fontSize = 14.sp, color = PantopusColors.appTextSecondary)
            GhostButton(title = "Try again", onClick = onRetry)
        }
        else -> repeat(LOADING_ROWS) { Shimmer(width = 320.dp, height = 20.dp, modifier = Modifier.fillMaxWidth()) }
    }
}

@Composable
private fun QuoteLines(
    detail: BusinessQuoteDetailDto,
    card: BusinessQuoteCardDto,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceSunken)
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(text = "What's included", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
        detail.lines.forEach { line -> QuoteLine(line.words(), line.totalText ?: line.amountText.orEmpty()) }
        if (detail.rows.isNotEmpty() || card.totalText != null) HorizontalDivider(color = PantopusColors.appBorder)
        val rows = detail.rows.ifEmpty { listOf(BusinessQuoteRowDto(key = "total", label = "Total", text = card.totalText)) }
        rows.forEach { row ->
            val label = row.label?.takeIf { it.isNotBlank() } ?: return@forEach
            val amount = row.text?.takeIf { it.isNotBlank() } ?: return@forEach
            QuoteLine(label, amount, bold = row.key == "total")
        }
    }
    detail.note?.trim()?.takeIf { it.isNotEmpty() }?.let { Words(heading = "Note", body = it) }
    // The card's own line already gives a declined quote's reason to the business.
    detail.declineReason
        ?.trim()
        ?.takeIf { it.isNotEmpty() && it != card.detailText }
        ?.let { Words(heading = "Why they declined", body = it) }
}

private fun BusinessQuoteLineDto.words(): String {
    val said = description?.trim().orEmpty().ifEmpty { "Item" }
    val count = quantity ?: 1
    return if (count > 1) "$said × $count" else said
}

@Composable
private fun QuoteLine(
    label: String,
    amount: String,
    bold: Boolean = false,
) {
    val weight = if (bold) FontWeight.Bold else FontWeight.Normal
    Row(
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(text = label, fontSize = 15.sp, fontWeight = weight, color = PantopusColors.appText, modifier = Modifier.weight(1f))
        Text(text = amount, fontSize = 15.sp, fontWeight = weight, color = PantopusColors.appText)
    }
}

@Composable
private fun Words(
    heading: String,
    body: String,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(text = heading, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
        Text(text = body, fontSize = 15.sp, color = PantopusColors.appText)
    }
}

private const val LOADING_ROWS = 3
