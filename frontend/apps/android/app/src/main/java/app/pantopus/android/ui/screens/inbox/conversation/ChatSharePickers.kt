@file:Suppress("MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatShareGigPickerSheet(
    gigs: List<ChatShareGigOption>,
    isLoading: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onSelect: (ChatShareGigOption) -> Unit,
    onLoad: () -> Unit,
) {
    LaunchedEffect(Unit) { onLoad() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PantopusColors.appSurface,
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.s4)) {
            Text(
                text = "Share a Task",
                modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s3),
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            when {
                isLoading ->
                    CircularProgressIndicator(
                        modifier = Modifier.align(Alignment.CenterHorizontally).padding(Spacing.s6),
                        color = PantopusColors.primary600,
                    )
                error != null ->
                    Text(
                        text = error,
                        modifier = Modifier.padding(horizontal = Spacing.s4),
                        color = PantopusColors.appTextSecondary,
                    )
                gigs.isEmpty() ->
                    Text(
                        text = "No tasks to share yet.",
                        modifier = Modifier.padding(horizontal = Spacing.s4),
                        color = PantopusColors.appTextSecondary,
                    )
                else ->
                    LazyColumn {
                        items(gigs, key = { it.id }) { gig ->
                            Row(
                                modifier =
                                    Modifier
                                        .fillMaxWidth()
                                        .clickable { onSelect(gig) }
                                        .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
                                verticalAlignment = Alignment.Top,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = gig.title,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = PantopusColors.appText,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                                        gig.category?.let {
                                            Text(it, fontSize = 12.sp, color = PantopusColors.appTextSecondary)
                                        }
                                        gig.price?.let {
                                            Text("$${it.toInt()}", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                        }
                                    }
                                }
                            }
                        }
                    }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatShareListingPickerSheet(
    listings: List<ChatShareListingOption>,
    isLoading: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onSelect: (ChatShareListingOption) -> Unit,
    onLoad: () -> Unit,
) {
    LaunchedEffect(Unit) { onLoad() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PantopusColors.appSurface,
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.s4)) {
            Text(
                text = "Share a Listing",
                modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s3),
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            when {
                isLoading ->
                    CircularProgressIndicator(
                        modifier = Modifier.align(Alignment.CenterHorizontally).padding(Spacing.s6),
                        color = PantopusColors.primary600,
                    )
                error != null ->
                    Text(
                        text = error,
                        modifier = Modifier.padding(horizontal = Spacing.s4),
                        color = PantopusColors.appTextSecondary,
                    )
                listings.isEmpty() ->
                    Text(
                        text = "No listings to share yet.",
                        modifier = Modifier.padding(horizontal = Spacing.s4),
                        color = PantopusColors.appTextSecondary,
                    )
                else ->
                    LazyColumn {
                        items(listings, key = { it.id }) { listing ->
                            Row(
                                modifier =
                                    Modifier
                                        .fillMaxWidth()
                                        .clickable { onSelect(listing) }
                                        .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
                                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                                verticalAlignment = Alignment.Top,
                            ) {
                                listing.imageUrl?.let { imageUrl ->
                                    AsyncImage(
                                        model = imageUrl,
                                        contentDescription = null,
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier.size(48.dp).clip(RoundedCornerShape(Radii.md)),
                                    )
                                }
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = listing.title,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = PantopusColors.appText,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        text =
                                            if (listing.isFree) {
                                                "FREE"
                                            } else {
                                                listing.price?.let { "$${it.toInt()}" } ?: "Make Offer"
                                            },
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = PantopusColors.appText,
                                    )
                                }
                            }
                        }
                    }
            }
        }
    }
}
