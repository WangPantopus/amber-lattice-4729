@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.table

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.screens.mailbox.cards.LocalCardStrip
import app.pantopus.android.ui.screens.mailbox.cards.rememberCardLeaves
import app.pantopus.android.ui.screens.mailbox.cards.saidName

/** An opened card on a sideways phone, with room to read its two pages and reach the actions beside them. */
@Suppress("LongMethod")
@Composable
internal fun CardTableLandscape(
    state: CardTableState,
    actions: List<CardTableMenuItem>,
    passedLine: String?,
    onOpenPhoto: (CardPhotoOpened) -> Unit,
) {
    val card = state.card
    val leaves = rememberCardLeaves()
    BoxWithConstraints(
        modifier =
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)
                .padding(start = 14.dp, end = 14.dp, top = 58.dp, bottom = 12.dp),
    ) {
        val rail = (maxWidth * 0.25f).coerceIn(132.dp, 218.dp)
        val page = minOf((maxWidth - rail - 24.dp) / 2, maxHeight / 1.2f).coerceAtLeast(1.dp)
        Row(
            modifier = Modifier.fillMaxSize().testTag("cardTableOpenPages"),
            horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val covered = card.frontPhoto?.covered == true && !state.frontUncovered
            val revealPhoto =
                if (covered) {
                    Modifier.clickable(
                        role = Role.Button,
                        onClickLabel = PhotoFront.veilWords(card.fromFirst),
                    ) { state.frontUncovered = true }
                } else {
                    Modifier
                }
            val caption =
                PhotoStyles.spoken(card.front)?.takeIf { !covered }
                    ?: (card.front?.let { it.caption.orEmpty() } ?: card.caption).ifBlank { card.kind }
            CompositionLocalProvider(LocalCardStrip provides card.strip) {
                CardTableFront(
                    card.design, card.caption, card.paper, card.year, card.mailedOn,
                    modifier =
                        Modifier.width(
                            page,
                        ).shadow(4.dp).then(revealPhoto).semantics { contentDescription = "Card from ${card.fromFirst}: $caption" },
                    front = card.front,
                    frontPhoto = card.frontPhoto?.let { if (state.frontUncovered) it.copy(covered = false) else it },
                    from = card.fromFirst,
                    motion = rememberStyleMotion(rememberPhotoStyle(card.front?.style), state),
                )
                CardTableBack(
                    card.design, card.paper, card.from, card.year, card.note, writing = null,
                    modifier = Modifier.size(page, page * 1.2f).shadow(4.dp).semantics { contentDescription = card.note },
                    signature = card.signature,
                    leaves = leaves,
                )
            }
            Column(
                Modifier.width(rail).verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (leaves.onFirstLeaf(true)) {
                    HintLink(READ_ON, "cardTableReadOn") { leaves.press(true) {} }
                }
                actions.firstOrNull()?.let { TablePill(it.title, away = false, tag = it.tag, filled = true, onClick = it.onClick) }
                if (state.printable) HintLink(READ_IT_IN_PRINT, "cardTableReadInPrint", state::openPrint)
                if (card.verse != null) HintLink(READ_THE_VERSE, "cardTableReadVerse") { state.verseOpen = true }
                actions.drop(1).forEach { HintLink(it.title, it.tag, it.onClick) }
                passedLine?.let { PassedLine(it, away = false, tag = "cardTablePassedOn") }
                card.photo?.takeIf { card.front == null }?.let { photo ->
                    CardPrint(
                        photo,
                        modifier = Modifier.fillMaxWidth(0.72f),
                        fromFirst = card.fromFirst,
                        onOpen = { thumbnail -> onOpenPhoto(CardPhotoOpened(photo, card.fromFirst, thumbnail)) },
                    )
                }
                card.voice?.let { voice ->
                    CardGreeting(
                        voice,
                        saidName(card.to).ifEmpty { "you" },
                        card.fromFirst,
                        modifier = Modifier.fillMaxWidth(0.72f).padding(top = 8.dp),
                        gift = state.mood == CardMood.Reverence,
                    )
                }
            }
        }
    }
}
