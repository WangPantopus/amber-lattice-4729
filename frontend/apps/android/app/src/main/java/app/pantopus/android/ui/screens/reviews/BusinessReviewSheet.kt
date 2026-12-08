@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.reviews

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheetError
import app.pantopus.android.ui.screens.my_bids.CommentField
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The review sheet (Wave C) over a business's page or its chat: stars, words if wanted, Post. Nothing while closed. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BusinessReviewSheetHost(viewModel: BusinessReviewViewModel) {
    val open by viewModel.draft.collectAsStateWithLifecycle()
    val draft = open ?: return
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = viewModel::close,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s5)
                    .testTag("businessReview.sheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Text(
                    text = draft.about.prompt?.takeIf { it.isNotBlank() } ?: "How was it?",
                    color = PantopusColors.appText,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )
                draft.about.detailText?.takeIf { it.isNotBlank() }?.let {
                    Text(text = it, color = PantopusColors.appTextSecondary, fontSize = 14.sp)
                }
            }
            StarRow(rating = draft.rating, onRate = viewModel::setRating, starSize = 34.dp)
            CommentField(value = draft.comment, onValueChange = viewModel::setComment)
            draft.error?.let { QuoteSheetError(it, "businessReview.error") }
            PrimaryButton(
                title = "Post review",
                onClick = viewModel::post,
                isLoading = draft.posting,
                isEnabled = draft.rating > 0,
                modifier = Modifier.fillMaxWidth().testTag("businessReview.post"),
            )
        }
    }
}

/** Five stars to tap, sharing the width there is. */
@Composable
internal fun StarRow(
    rating: Int,
    onRate: (Int) -> Unit,
    starSize: Dp,
    modifier: Modifier = Modifier,
) {
    Row(modifier = modifier.widthIn(max = 260.dp).fillMaxWidth().selectableGroup()) {
        for (value in 1..5) {
            Box(
                modifier =
                    Modifier
                        .weight(1f)
                        .height(48.dp)
                        .clip(RoundedCornerShape(Radii.pill))
                        .clickable(role = Role.RadioButton) { onRate(value) }
                        .semantics {
                            contentDescription = if (value == 1) "1 star" else "$value stars"
                            selected = rating == value
                        }.testTag("businessReview.star.$value"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Star,
                    contentDescription = null,
                    size = starSize,
                    tint = if (value <= rating) PantopusColors.star else PantopusColors.appBorderStrong,
                )
            }
        }
    }
}

/** "How was it?" under a paid card in a chat: a tap on a star opens the review with that many. */
@Composable
internal fun HowWasIt(
    onRate: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().testTag("chatReview.howWasIt")) {
        Text(text = "How was it?", color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        StarRow(rating = 0, onRate = onRate, starSize = 28.dp)
    }
}

/** "Paid customer": this person paid the business through Pantopus before writing. */
@Composable
internal fun PaidCustomerPill(modifier: Modifier = Modifier) {
    StatusChip(
        text = "Paid customer",
        variant = StatusChipVariant.Success,
        icon = PantopusIcon.Check,
        modifier = modifier.clearAndSetSemantics { contentDescription = "Paid customer" },
    )
}
