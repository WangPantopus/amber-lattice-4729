@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.reviews

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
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
import app.pantopus.android.data.reviews.ReviewPhoto
import app.pantopus.android.data.reviews.ReviewPhotos
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.quotes.QuoteAddChip
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheetError
import app.pantopus.android.ui.screens.my_bids.CommentField
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import kotlinx.coroutines.launch

/** The review sheet (Wave C) over a business's page or its chat: stars, words if wanted, Post. Nothing while closed. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BusinessReviewSheetHost(viewModel: BusinessReviewViewModel) {
    val open by viewModel.draft.collectAsStateWithLifecycle()
    val draft = open ?: return
    val posting by rememberUpdatedState(draft.posting)
    val scope = rememberCoroutineScope()
    // While it posts the sheet stays: out of sight then, it would still be over the page, with nothing to tap.
    val stays = remember { { value: SheetValue -> value != SheetValue.Hidden || !posting } }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = stays)
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = { if (posting) scope.launch { sheetState.show() } else viewModel.close() },
        sheetState = sheetState,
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
            // Posted already, with only its photos left to send: the rest is as it was saved.
            if (draft.savedId == null) {
                StarRow(rating = draft.rating, onRate = viewModel::setRating, starSize = 34.dp)
                CommentField(value = draft.comment, onValueChange = viewModel::setComment)
            }
            ReviewPhotoPicker(draft = draft, onPicked = viewModel::addPhotos, onRemove = viewModel::removePhoto)
            draft.error?.let { QuoteSheetError(it, "businessReview.error") }
            // Posted, and every photo taken out again: nothing is left to add or to leave out.
            val photosToAdd = draft.savedId != null && draft.photos.isNotEmpty()
            PrimaryButton(
                title =
                    when {
                        draft.savedId == null -> "Post review"
                        photosToAdd -> "Add the photos"
                        else -> "Done"
                    },
                onClick = viewModel::post,
                isLoading = draft.posting,
                isEnabled = draft.rating > 0 && draft.preparing == 0,
                modifier = Modifier.fillMaxWidth().testTag("businessReview.post"),
            )
            if (photosToAdd && !draft.posting) {
                GhostButton(title = "Leave them out", onClick = viewModel::close, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}

/** The photos picked for a review, each with its way out, and "Add photos" while there's room. */
@Composable
private fun ReviewPhotoPicker(
    draft: BusinessReviewDraft,
    onPicked: (List<Uri>) -> Unit,
    onRemove: (id: String) -> Unit,
) {
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(ReviewPhotos.MAX), onPicked)
    val room = ReviewPhotos.MAX - draft.photos.size - draft.preparing
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (draft.photos.isNotEmpty() || draft.preparing > 0) {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                draft.photos.forEachIndexed { index, photo ->
                    PickedPhoto(photo = photo, number = index + 1, enabled = !draft.posting, onRemove = { onRemove(photo.id) })
                }
                repeat(draft.preparing) { Shimmer(width = THUMBNAIL, height = THUMBNAIL, cornerRadius = Radii.md) }
            }
        }
        if (room > 0 && draft.savedId == null && !draft.posting) {
            QuoteAddChip(label = "Add photos", tag = "businessReview.addPhotos") {
                picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            }
        }
    }
}

@Composable
private fun PickedPhoto(
    photo: ReviewPhoto,
    number: Int,
    enabled: Boolean,
    onRemove: () -> Unit,
) {
    Box(modifier = Modifier.size(THUMBNAIL)) {
        AsyncImage(
            model = photo.jpeg,
            contentDescription = "Photo $number",
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(Radii.md)).background(PantopusColors.appSurfaceSunken),
        )
        Box(
            modifier =
                Modifier
                    .align(Alignment.TopEnd)
                    .size(36.dp)
                    .clickable(enabled = enabled, role = Role.Button, onClick = onRemove)
                    .semantics { contentDescription = "Remove photo $number" }
                    .testTag("businessReview.removePhoto"),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier.size(22.dp).clip(CircleShape).background(PantopusColors.appText.copy(alpha = 0.7f)),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 12.dp, tint = PantopusColors.appTextInverse)
            }
        }
    }
}

private val THUMBNAIL = 84.dp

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
