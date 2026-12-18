@file:Suppress("MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.profile.sources

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.PantopusColors
import coil.compose.AsyncImage

/*
 * Which Work pieces a link for one purpose shows (contract P6): every piece, or the ones its maker ticks, each with its
 * title, kind, year and picture. Drawn under Work in the link's sheet; only the owner sees it.
 */

/** A piece a link can be given. [canShow] false: drawn with its [note], but it can't be picked. */
data class LinkPiece(
    val id: String,
    val title: String,
    val kind: String?,
    val year: String?,
    val coverUrl: String?,
    /** The piece's own "who sees it" isn't anyone with the link. */
    val narrower: Boolean,
    /** Whose work it is, for a piece they signed. */
    val with: String?,
    val canShow: Boolean,
    val note: String?,
)

/** "Work (3 of 5 pieces)" in the person's own list, for a link whose pieces were chosen; null for one that shows them all. */
internal fun chosenPiecesText(
    link: ShareLink,
    share: ProfileShareState,
): String? {
    val pieces = link.pieces?.takeIf { link.parts["work"] == true } ?: return null
    if (pieces.isEmpty()) return "no pieces"
    val total = share.linkPieces.count { it.canShow }
    return "${pieces.size} of $total ${if (total == 1) "piece" else "pieces"}"
}

/** [pieces] null: every piece the link may show. */
@Composable
internal fun LinkPiecesChooser(
    share: ProfileShareState,
    pieces: List<String>?,
    enabled: Boolean,
    onChange: (List<String>?) -> Unit,
) {
    val ticked = pieces.orEmpty().toSet()
    val can = share.linkPieces.filter { it.canShow }
    val count = can.count { it.id in ticked }
    Column(Modifier.fillMaxWidth().padding(bottom = 4.dp)) {
        ChoiceRow(
            title = "All pieces",
            note = "The ones you show to anyone with your link, and those you add later",
            on = pieces == null,
            enabled = enabled,
            tag = "profileSources.share.linkPieces.all",
        ) { onChange(null) }
        ChoiceRow(
            title = "Choose pieces",
            note =
                when {
                    pieces == null -> null
                    count == 0 -> "None chosen, so this link shows no Work"
                    else -> "$count of ${can.size} chosen"
                },
            on = pieces != null,
            enabled = enabled,
            tag = "profileSources.share.linkPieces.choose",
        ) {
            // Choosing starts from what the link shows now, so nothing changes until a tick does.
            if (pieces == null) onChange(can.filter { !it.narrower && it.with == null }.map { it.id })
        }
        if (pieces != null) {
            share.linkPiecesNote?.takeIf { share.linkPieces.any { it.id in ticked && it.narrower } }?.let { note ->
                Text(
                    note,
                    style = SourcesType.caption.copy(color = PantopusColors.appText),
                    modifier =
                        Modifier
                            .padding(start = 20.dp, end = 16.dp, top = 4.dp, bottom = 8.dp)
                            .testTag("profileSources.share.linkPieces.note"),
                )
            }
            share.linkPieces.forEach { piece ->
                LinkPieceRow(piece, on = piece.id in ticked, enabled = enabled) { on ->
                    onChange(share.linkPieces.map { it.id }.filter { if (it == piece.id) on else it in ticked })
                }
            }
        }
    }
}

@Composable
private fun ChoiceRow(
    title: String,
    note: String?,
    on: Boolean,
    enabled: Boolean,
    tag: String,
    onPick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .selectable(selected = on, enabled = enabled, role = Role.RadioButton, onClick = onPick)
                .padding(start = 20.dp, end = 16.dp, top = 8.dp, bottom = 8.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RadioButton(
            selected = on,
            onClick = null,
            colors = RadioButtonDefaults.colors(selectedColor = PantopusColors.primary600, unselectedColor = PantopusColors.appTextMuted),
        )
        Column(Modifier.weight(1f)) {
            Text(title, style = SourcesType.rowTitle)
            note?.let { Text(it, style = SourcesType.caption) }
        }
    }
}

@Composable
private fun LinkPieceRow(
    piece: LinkPiece,
    on: Boolean,
    enabled: Boolean,
    onToggle: (Boolean) -> Unit,
) {
    var coverFailed by remember(piece.coverUrl) { mutableStateOf(false) }
    val about = listOfNotNull(pieceKindWord(piece.kind), piece.year, piece.with?.let { "With $it" }).joinToString(" · ")
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .toggleable(value = on && piece.canShow, enabled = enabled && piece.canShow, role = Role.Checkbox, onValueChange = onToggle)
                .padding(start = 20.dp, end = 16.dp, top = 8.dp, bottom = 8.dp)
                .testTag("profileSources.share.linkPiece.${piece.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Checkbox(
            checked = on && piece.canShow,
            onCheckedChange = null,
            enabled = piece.canShow,
            colors = CheckboxDefaults.colors(checkedColor = PantopusColors.primary600, uncheckedColor = PantopusColors.appTextMuted),
        )
        if (piece.coverUrl != null && !coverFailed) {
            Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).background(PantopusColors.appSurfaceSunken)) {
                AsyncImage(
                    model = piece.coverUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    onError = { coverFailed = true },
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
        Column(Modifier.weight(1f)) {
            Text(
                piece.title,
                style =
                    SourcesType.rowTitle.copy(
                        color = if (piece.canShow) PantopusColors.appText else PantopusColors.appTextMuted,
                    ),
            )
            if (about.isNotEmpty()) Text(about, style = SourcesType.caption)
            piece.note?.let { Text(it, style = SourcesType.caption) }
        }
    }
}
