@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayThreadItemDto
import app.pantopus.android.ui.components.actionAccent
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The message on its way. */
data class CrewDayWritingState(
    val sending: Boolean = false,
    val problem: String? = null,
    /** Goes up with each message that arrived: the box empties then, never before. */
    val sent: Int = 0,
)

/**
 * The private conversation of one home with its crew: the messages, each quote as it was sent, and what happened. A
 * message never changes a price; the box says so. [crewSide]: read by the crew.
 */
@Composable
fun CrewDayThread(
    items: List<CrewDayThreadItemDto>,
    other: String,
    crewSide: Boolean,
    writing: CrewDayWritingState,
    /** Null: this conversation is closed. */
    onSend: ((String) -> Unit)?,
    modifier: Modifier = Modifier,
    /** Whether the box holds words that haven't arrived: typed, on their way, or refused. */
    onUnsent: (Boolean) -> Unit = {},
) {
    var all by rememberSaveable { mutableStateOf(false) }
    val shown = if (all) items else items.takeLast(SHOWN)
    Column(modifier = modifier.fillMaxWidth().testTag("crewDay.thread"), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        if (items.size > shown.size) {
            CrewDayButton("Show earlier (${items.size - shown.size})", onClick = { all = true }, style = CrewDayButtonStyle.Quiet)
        }
        if (items.isEmpty()) CrewDayQuiet("Nothing here yet. Ask anything about the visit.")
        shown.forEach { ThreadItem(it, other, crewSide) }
        onSend?.let { Composer(other, writing, onUnsent, it) }
    }
}

private const val SHOWN = 8

@Composable
@Suppress("CyclomaticComplexMethod")
private fun ThreadItem(
    item: CrewDayThreadItemDto,
    other: String,
    crewSide: Boolean,
) {
    val mine = item.from == "you"
    val quote = item.quote
    val extra = item.extra
    when {
        item.kind == "quote" && quote != null ->
            Framed {
                val name =
                    when {
                        quote.listed -> "Listed price"
                        mine -> "Your quote"
                        else -> "Quote from $other"
                    }
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    Text(name, style = smallBold, color = PantopusColors.appText, modifier = Modifier.weight(1f))
                    Text(crewDollars(quote.totalCents), style = semibold, color = PantopusColors.appText)
                }
                item.text?.takeIf(
                    String::isNotBlank,
                )?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        crewDayWhen(item.at) + if (quote.taxCents > 0) ", tax included" else "",
                        style = PantopusTextStyle.caption,
                        color = PantopusColors.appTextSecondary,
                        modifier = Modifier.weight(1f),
                    )
                    when {
                        quote.acceptedAt != null -> CrewDayChip("Accepted", "good")
                        quote.current -> CrewDayChip(if (crewSide) "Waiting" else "Yours to accept", "info")
                        else -> CrewDayChip("Replaced")
                    }
                }
            }
        item.kind == "extra" && extra != null ->
            Framed {
                Text("Extra work proposed", style = smallBold, color = PantopusColors.appText)
                Text(
                    "${item.text.orEmpty()}, ${crewDollars(extra.amountCents)} more.",
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appText,
                )
            }
        item.kind == "message" ->
            Bubble(
                item,
                if (mine) {
                    "You"
                } else if (item.from == "pantopus") {
                    "Pantopus"
                } else {
                    other.replaceFirstChar(Char::uppercase)
                },
                mine,
            )
        // What happened, and anything this build doesn't know that still has words.
        !item.text.isNullOrBlank() ->
            Text(
                item.text.orEmpty(),
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = "${item.text}, ${crewDayWhen(item.at)}" },
            )
    }
}

@Composable
private fun Framed(content: @Composable () -> Unit) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) { content() }
}

@Composable
private fun Bubble(
    item: CrewDayThreadItemDto,
    name: String,
    mine: Boolean,
) {
    val ink = if (mine) PantopusColors.appTextInverse else PantopusColors.appText
    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Column(
            modifier =
                Modifier
                    .padding(start = if (mine) Spacing.s10 else Spacing.s0, end = if (mine) Spacing.s0 else Spacing.s10)
                    .widthIn(max = BUBBLE)
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(if (mine) actionAccent() else PantopusColors.appSurfaceSunken)
                    .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                    .semantics(mergeDescendants = true) {},
        ) {
            Text("$name, ${crewDayWhen(item.at)}", style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold), color = ink)
            Text(item.text.orEmpty(), style = PantopusTextStyle.body, color = ink)
        }
    }
}

private val BUBBLE = 440.dp

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Composer(
    other: String,
    writing: CrewDayWritingState,
    onUnsent: (Boolean) -> Unit,
    onSend: (String) -> Unit,
) {
    var typed by rememberSaveable { mutableStateOf("") }
    var seen by rememberSaveable { mutableIntStateOf(writing.sent) }
    LaunchedEffect(writing.sent) {
        // Only a message sent just now empties the box; words brought back after the app was closed stay.
        if (writing.sent > seen) typed = ""
        seen = writing.sent
    }
    val unsent = typed.isNotBlank() || writing.sending
    val tell by rememberUpdatedState(onUnsent)
    LaunchedEffect(unsent) { tell(unsent) }
    DisposableEffect(Unit) { onDispose { tell(false) } }
    // "Send" stays in sight over the keyboard, also when the words take another line.
    val send = remember { BringIntoViewRequester() }
    var typing by remember { mutableStateOf(false) }
    var tall by remember { mutableIntStateOf(0) }
    val keyboard = WindowInsets.ime.getBottom(LocalDensity.current)
    LaunchedEffect(typing, keyboard, tall) {
        if (!typing || keyboard == 0) return@LaunchedEffect
        // The page takes its new size first.
        withFrameNanos { }
        send.bringIntoView()
    }
    Column(modifier = Modifier.onSizeChanged { tall = it.height }, verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayField(
            label = "Message $other",
            value = typed,
            onValue = { typed = it },
            modifier = Modifier.onFocusChanged { typing = it.hasFocus },
            hint = "Private. Only an approved quote can change the price.",
            lines = 2,
            max = 1000,
            enabled = !writing.sending,
            testTag = "crewDay.thread.message",
        )
        CrewDayProblem(writing.problem)
        CrewDayButton(
            "Send",
            onClick = { onSend(typed.trim()) },
            style = CrewDayButtonStyle.Secondary,
            busy = writing.sending,
            enabled = typed.isNotBlank(),
            modifier = Modifier.bringIntoViewRequester(send).keepsKeyboard().testTag("crewDay.thread.send"),
        )
    }
}

private val WHEN = DateTimeFormatter.ofPattern("MMM d, h:mm a", Locale.US)

/** "Dec 26, 2:05 PM", on this phone's clock. */
internal fun crewDayWhen(at: String?): String =
    at?.let { runCatching { OffsetDateTime.parse(it).atZoneSameInstant(ZoneId.systemDefault()).format(WHEN) }.getOrNull() }.orEmpty()
