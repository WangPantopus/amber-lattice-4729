@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.gigs.inquiry

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val GOOD_UNTIL = DateTimeFormatter.ofPattern("EEE, MMM d, h:mm a z", Locale.US)

/** How many quotes there are. It opens the comparison. */
@Composable
internal fun TaskQuotesButton(
    ui: TaskQuotesUi,
    onOpen: () -> Unit,
    onRetry: () -> Unit,
) {
    val quotes = ui.quotes
    if (quotes == null) {
        if (!ui.failed) return
        Text("We couldn’t check for quotes.", fontSize = 15.sp, color = PantopusColors.appText)
        CareTextAction("Try again", onRetry, Modifier.testTag("taskQuotes.retry"))
    } else if (quotes.isNotEmpty()) {
        val verb = if (quotes.size == 1) "See" else "Compare"
        CareButton("$verb ${ui.count}", onOpen, Modifier.fillMaxWidth().testTag("taskQuotes.open"), CareButtonKind.Filled)
    }
}

/** The same terms of each quote in the same order. Nothing is accepted here. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TaskQuotesSheet(
    ui: TaskQuotesUi,
    onClose: () -> Unit,
    onOpenQuote: (roomId: String, messageId: String?, businessName: String) -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s5)
                    .testTag("taskQuotes"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            val quotes = ui.quotes.orEmpty()
            Text(
                ui.count,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            if (quotes.isEmpty()) {
                Said("None of these quotes is open any more. Their conversations have the latest.")
            } else {
                Text(
                    "Prices can cover different work. Check what each one includes before you choose. Only you see them together.",
                    fontSize = 15.sp,
                    color = PantopusColors.appTextSecondary,
                )
                if (ui.failed) {
                    Said("We couldn’t check these again, so one may have changed. Its conversation has the latest.")
                }
                quotes.forEach { QuoteCard(it, onOpenQuote) }
            }
        }
    }
}

@Composable
private fun Said(words: String) = Text(words, fontSize = 15.sp, color = PantopusColors.appText)

@Composable
private fun QuoteCard(
    quote: TaskQuote,
    onOpenQuote: (roomId: String, messageId: String?, businessName: String) -> Unit,
) {
    val card = quote.detail.card
    val note = comparedNote(quote.detail.note)
    CareCard(Modifier.testTag("taskQuotes.quote")) {
        Column(Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                card.business?.name ?: "A business",
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            card.title?.let { Text(it, fontSize = 15.sp, color = PantopusColors.appTextSecondary) }
            Text(card.totalText.orEmpty(), fontSize = 20.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            Term("To pay when you accept", card.depositText ?: "Nothing")
            Term("When", card.whenText ?: if (note.timeIsOpen) "To be agreed" else null)
            note.terms?.forEach { Term(it.label, it.value) }
            if (quote.detail.lines.size > 1) {
                val lines = quote.detail.lines.joinToString("\n") { "${it.description.orEmpty()}: ${it.totalText.orEmpty()}" }
                Term("Price made up of", lines)
            }
            if (note.rest.isNotEmpty() || note.terms == null) Term("Note", note.rest.ifEmpty { null })
            Term("Good until", goodUntil(card))
            quote.sent.roomId?.let { room ->
                val name = card.business?.name ?: "the business"
                CareButton(
                    "Ask or accept in the conversation",
                    { onOpenQuote(room, quote.sent.messageId, name) },
                    Modifier.fillMaxWidth().testTag("taskQuotes.conversation"),
                    CareButtonKind.Outlined,
                    saidAs = "Ask or accept in the conversation with $name",
                )
            }
        }
    }
}

@Composable
private fun Term(
    label: String,
    value: String?,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s1).semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(label, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        Text(value ?: "Not said", fontSize = 15.sp, color = if (value == null) PantopusColors.appTextSecondary else PantopusColors.appText)
    }
}

/** Where the business is, as the quote's own times are. */
private fun goodUntil(card: BusinessQuoteCardDto): String? {
    val zone = card.timeZone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
    val until = card.expiresAt?.let { runCatching { OffsetDateTime.parse(it) }.getOrNull() } ?: return null
    return until.atZoneSameInstant(zone).format(GOOD_UNTIL)
}
