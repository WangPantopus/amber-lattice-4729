package app.pantopus.android.ui.screens.tables

import android.os.SystemClock
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.ui.screens.place.today.AfterAQuestion
import app.pantopus.android.ui.theme.PantopusColors
import kotlinx.coroutines.delay
import java.time.Instant

internal const val OFFLINE_LOOK = "You're offline. You can look, but not answer."

/** How often a page about a table looks again by itself: nobody may be touching the screen on a café's counter. */
internal const val LOOK_AGAIN_MS = 60_000L

/** Its end has passed, and nobody has told this page yet what came of it. */
internal const val LOOK_SOON_MS = 10_000L

internal fun instantOf(iso: String?): Instant? = iso?.let { runCatching { Instant.parse(it) }.getOrNull() }

/** Runs [look] now and then, while the page is on show. [soon] and the end of what is waited for ([endsAt]) make it sooner. */
@Composable
internal fun LookAgain(
    endsAt: String?,
    soon: Boolean,
    look: () -> Unit,
) {
    LaunchedEffect(endsAt, soon) {
        while (true) {
            val left = instantOf(endsAt)?.toEpochMilli()?.minus(System.currentTimeMillis())?.takeIf { it > 0 }
            delay(minOf(if (soon) LOOK_SOON_MS else LOOK_AGAIN_MS, left?.plus(END_MS) ?: Long.MAX_VALUE))
            look()
        }
    }
}

private const val END_MS = 1_000L

/** One question before something that can't be taken back. */
data class TableQuestion(
    val title: String,
    val body: String?,
    val yes: String,
    val no: String,
    val isFinal: Boolean = true,
    val onYes: () -> Unit,
)

@Composable
internal fun AskFirst(
    question: TableQuestion,
    onClose: () -> Unit,
) {
    // The second of two quick taps on the button isn't an answer to its question.
    val askedAt = remember(question) { SystemClock.uptimeMillis() }
    val close = {
        onClose()
        AfterAQuestion.closed()
    }
    AlertDialog(
        onDismissRequest = close,
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.testTag("table.question"),
        title = { Text(question.title) },
        text = question.body?.let { { Text(it) } },
        confirmButton = {
            TextButton(
                onClick = {
                    if (SystemClock.uptimeMillis() - askedAt >= REST_MS) {
                        close()
                        question.onYes()
                    }
                },
                modifier = Modifier.testTag("table.question.yes"),
            ) { Text(question.yes, color = if (question.isFinal) PantopusColors.error else PantopusColors.primary700) }
        },
        dismissButton = {
            TextButton(onClick = close, modifier = Modifier.testTag("table.question.no")) {
                Text(question.no, color = PantopusColors.appText)
            }
        },
    )
}

/** Letting a table go can't be taken back, so it asks once; [offered]: the café has only offered another time. */
internal fun letGoQuestion(
    offered: Boolean,
    onYes: () -> Unit,
): TableQuestion =
    if (offered) {
        TableQuestion("Say no to this time?", null, "Say no", "Not yet", onYes = onYes)
    } else {
        TableQuestion("Let the table go?", null, "Let it go", "Keep it", onYes = onYes)
    }

private const val REST_MS = 500L
