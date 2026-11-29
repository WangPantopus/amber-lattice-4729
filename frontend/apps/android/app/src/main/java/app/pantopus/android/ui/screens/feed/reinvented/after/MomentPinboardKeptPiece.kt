@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented.after

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.reinvented.PinboardPieceDto
import app.pantopus.android.ui.screens.moments.components.MomentFace
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * "Pulse, reinvented": a pinboard's piece that has ended for everyone (LEAD-9, 11-28; as the iPhone's
 * `MomentPinboardKeptPiece.swift`, #5342, and the web's #5328). A piece stays, kept as a post, but today's single-Moment
 * read answers 410 once its time is up and today's viewer plays only what is live; so a tap on an ended piece opens it as
 * its kept card: the board's prompt, the piece's picture, who added it and when. Nothing more is read: the board's own
 * answer carries it. It is its own small sheet over the board, so Back or Close comes back to the board.
 */

/** The kept card of [piece] on the board asking [prompt]; [onClose] returns to the board. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MomentPinboardKeptPiece(
    piece: PinboardPieceDto,
    prompt: String,
    onClose: () -> Unit,
) {
    val who = piece.author?.name ?: piece.author?.firstName ?: "Someone"
    val added = pieceTime(piece.at)
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
        modifier = Modifier.testTag("together.pinboard.keptPiece"),
    ) {
        Column(
            modifier =
                Modifier
                    .keepsSheetStill()
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s5)
                    .navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                if (prompt.isBlank()) "Pinboard · stays" else "Pinboard · $prompt",
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary600,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            AsyncImage(
                model = piece.picture,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .height(420.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(PantopusColors.appSurfaceRaised)
                        .clearAndSetSemantics {},
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                modifier =
                    Modifier.semantics(mergeDescendants = true) {
                        contentDescription = listOfNotNull("Added by $who", added).joinToString(", ")
                    },
            ) {
                piece.author?.let { MomentFace(it, 28.dp) }
                Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(who, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText, maxLines = 1)
                    added?.let { Text(it, fontSize = 12.sp, color = PantopusColors.appTextSecondary, maxLines = 1) }
                }
            }
            OutlinedButton(
                onClick = onClose,
                modifier = Modifier.heightIn(min = 44.dp).testTag("together.pinboard.keptPiece.close"),
            ) { Text("Close") }
        }
    }
}

/** "Nov 27 · 11:24 PM" in the phone's own zone; null when the time can't be read. */
private fun pieceTime(at: String?): String? =
    at?.let {
        runCatching {
            Instant.parse(it).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("MMM d · h:mm a", Locale.US))
        }.getOrNull()
    }
