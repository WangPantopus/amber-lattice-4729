@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.screens.reviews.StarRow
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * The review a paid invoice asks its payer for (Growth G2.3). [post] is what the server said to send back with the
 * stars, as it came; null once [reviewed], when only the thanks is drawn.
 */
data class InvoiceReviewState(
    val businessName: String,
    val post: Map<String, Any?>? = null,
    /** The server's "How was Marlow & Co.?"; null from one that sent none. */
    val prompt: String? = null,
    /** They paid through Pantopus for this: the card says so. */
    val paidCustomer: Boolean = false,
    val rating: Int = 0,
    val comment: String = "",
    val posting: Boolean = false,
    val error: String? = null,
    /** Posted here just now, or before: the thanks. */
    val reviewed: Boolean = false,
)

/**
 * Under a paid invoice: "How was {business}?", the stars, a note if wanted and "Post verified review", which becomes a
 * line of thanks in place. The web's paid screen draws the same card (`PaidScreen.tsx`).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun InvoiceReviewCard(
    state: InvoiceReviewState,
    onRate: (Int) -> Unit,
    onComment: (String) -> Unit,
    onPost: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.lg)
    if (state.reviewed) {
        Text(
            text = "Your verified paying-customer review is live on ${state.businessName}’s page.",
            color = PantopusColors.success,
            fontSize = 14.sp,
            fontWeight = FontWeight.Medium,
            modifier =
                modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                    .clip(shape)
                    .background(PantopusColors.successBg)
                    .padding(Spacing.s4)
                    .testTag("invoiceReview.thanks"),
        )
        return
    }
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .clip(shape)
                .border(1.dp, PantopusColors.appBorder, shape)
                .background(PantopusColors.appSurface)
                .padding(Spacing.s4)
                .testTag("invoiceReview.card"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = state.prompt ?: "How was ${state.businessName}?",
                color = PantopusColors.appText,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.align(Alignment.CenterVertically).semantics { heading() },
            )
            if (state.paidCustomer) {
                StatusChip(
                    text = "Verified paying customer",
                    variant = StatusChipVariant.Success,
                    icon = PantopusIcon.Check,
                    modifier = Modifier.align(Alignment.CenterVertically),
                )
            }
        }
        StarRow(rating = state.rating, onRate = onRate, starSize = 30.dp)
        if (state.rating > 0) {
            PantopusTextField(
                label = "Note for neighbors (optional)",
                value = state.comment,
                onValueChange = onComment,
                placeholder = "On time, quality, price…",
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                enabled = !state.posting,
                fieldTestTag = "invoiceReview.comment",
            )
            state.error?.let {
                Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("invoiceReview.error"))
            }
            PrimaryButton(
                title = "Post verified review",
                onClick = onPost,
                isLoading = state.posting,
                modifier = Modifier.fillMaxWidth().testTag("invoiceReview.post"),
            )
        }
    }
}
