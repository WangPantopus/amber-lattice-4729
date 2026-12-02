@file:Suppress("MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.place.today.magazine.reader

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.isSpecified
import androidx.compose.ui.unit.sp

/*
 * A brief's paragraphs cite their sources as `[n]`, n a source's `citation_index` (`CONTRACT.md` §2). Each citation
 * draws as a small tinted chip inside the text; a tap scrolls to that source's card and flashes it. A number no source
 * carries draws as plain text.
 */

/** A piece of a cited paragraph: words, or a citation number. */
internal sealed interface CitedPiece {
    data class Words(
        val text: String,
    ) : CitedPiece

    data class Cite(
        val index: Int,
    ) : CitedPiece
}

private val CITATION = Regex("\\[(\\d{1,3})]")

/** [paragraph] split into its words and its `[n]` citations, in order. */
internal fun citedPieces(paragraph: String): List<CitedPiece> {
    val out = mutableListOf<CitedPiece>()
    var at = 0
    for (match in CITATION.findAll(paragraph)) {
        if (match.range.first > at) out += CitedPiece.Words(paragraph.substring(at, match.range.first))
        val number = match.groupValues[1].toIntOrNull()
        out += if (number != null) CitedPiece.Cite(number) else CitedPiece.Words(match.value)
        at = match.range.last + 1
    }
    if (at < paragraph.length) out += CitedPiece.Words(paragraph.substring(at))
    return out
}

/**
 * [text] with its `[n]` citations as tappable chips. [outlets] names the outlet behind each citation index (only those
 * become chips); [onCite] gets the index tapped.
 */
@Composable
internal fun CitedText(
    text: String,
    style: TextStyle,
    color: Color,
    outlets: Map<Int, String>,
    onCite: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val pieces = remember(text) { citedPieces(text) }
    val chipped = pieces.filterIsInstance<CitedPiece.Cite>().map { it.index }.filter { it in outlets }.distinct()
    if (chipped.isEmpty()) {
        Text(text = text, style = style, color = color, modifier = modifier)
        return
    }
    val annotated: AnnotatedString =
        remember(pieces, chipped) {
            buildAnnotatedString {
                pieces.forEach { piece ->
                    when (piece) {
                        is CitedPiece.Words -> append(piece.text)
                        is CitedPiece.Cite ->
                            if (piece.index in chipped) {
                                appendInlineContent(chipId(piece.index), alternateText = "[${piece.index}]")
                            } else {
                                append("[${piece.index}]")
                            }
                    }
                }
            }
        }
    val fontSize = if (style.fontSize.isSpecified) style.fontSize else 16.sp
    val inline =
        chipped.associate { index ->
            chipId(index) to
                InlineTextContent(
                    Placeholder(
                        width = (1.5f + 0.45f * index.toString().length).em,
                        height = 1.35.em,
                        placeholderVerticalAlign = PlaceholderVerticalAlign.TextCenter,
                    ),
                ) {
                    CitationChip(
                        index = index,
                        outlet = outlets[index].orEmpty(),
                        fontSize = fontSize,
                        onCite = onCite,
                        modifier = Modifier.fillMaxSize().padding(horizontal = 1.dp),
                    )
                }
        }
    Text(text = annotated, style = style, color = color, inlineContent = inline, modifier = modifier)
}

private fun chipId(index: Int) = "cite_$index"

/** One citation chip: "[2]" on a tint; a tap scrolls to the source's card. */
@Composable
internal fun CitationChip(
    index: Int,
    outlet: String,
    fontSize: TextUnit,
    onCite: (Int) -> Unit,
    modifier: Modifier = Modifier,
    innerPadding: Dp = 0.dp,
) {
    val colors = paper
    val label = if (outlet.isBlank()) "Citation $index" else "Citation $index, $outlet"
    Box(
        modifier =
            modifier
                .clip(RoundedCornerShape(4.dp))
                .background(colors.primaryTintStrong)
                .clickable(role = Role.Button, onClickLabel = "Go to the source") { onCite(index) }
                .semantics { contentDescription = label }
                .testTag("storyReader.citation_$index"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = "[$index]",
            fontSize = fontSize * 0.68f,
            lineHeight = fontSize * 0.8f,
            fontWeight = FontWeight.SemiBold,
            color = colors.primary,
            maxLines = 1,
            modifier = Modifier.padding(horizontal = innerPadding),
        )
    }
}

/** A citation chip on its own (the timeline's), sized for a 13 sp line. */
@Composable
internal fun StandaloneCitationChip(
    index: Int,
    outlet: String,
    onCite: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    CitationChip(
        index = index,
        outlet = outlet,
        fontSize = 17.sp,
        onCite = onCite,
        modifier = modifier.heightIn(min = 22.dp),
        innerPadding = 6.dp,
    )
}
