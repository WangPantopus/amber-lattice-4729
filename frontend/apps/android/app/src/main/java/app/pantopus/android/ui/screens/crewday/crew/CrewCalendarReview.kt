package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayField
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject

/**
 * One refusal on one visible form. Leaving it discards both the question and the answer. [mayStep]: the page is still this
 * person's; asked before the question and again before the second send.
 */
internal class CrewCalendarReview(
    private val mayStep: () -> Boolean = { true },
) {
    class Question(
        val message: String,
        val calendars: List<String>,
        val tick: String,
    ) {
        val answer = CompletableDeferred<Boolean>()
    }

    private val pending = MutableStateFlow<Question?>(null)
    val question = pending.asStateFlow()
    private var visit: Any? = null

    fun arrive() {
        visit = Any()
    }

    fun leave() {
        visit = null
        drop()
    }

    /** An open question can name a teammate: a loss found on another page takes both away. */
    suspend fun watch(losses: Flow<*>) = losses.collect { if (pending.value != null) mayStep() }

    /** The question goes unanswered. The page is still in front, and may ask another once it was read again. */
    fun drop() {
        pending.value?.answer?.complete(false)
        pending.value = null
    }

    /** The caller captures its original body. A second refusal never reuses the tick. */
    suspend fun <T : Any> submit(
        stillCurrent: () -> Boolean = { true },
        send: suspend (Boolean?) -> NetworkResult<T>,
    ): NetworkResult<T> {
        val here = visit
        val current = { here != null && visit === here && mayStep() && stillCurrent() }
        val first = send(null)
        val request = (first as? NetworkResult.Failure)?.error?.question() ?: return first
        if (!current()) return first
        pending.value = request
        val agreed =
            try {
                request.answer.await()
            } finally {
                pending.compareAndSet(request, null)
            }
        return if (agreed && current()) send(true) else first
    }

    private fun NetworkError.question(): Question? {
        if (this !is NetworkError.ClientError || code != CONFLICT || crewDayField != "calendar_checked") return null
        if (crewDayCode !in setOf("CALENDAR_STALE", "CALENDAR_SAME")) return null
        return runCatching {
            val data = JSONObject(requireNotNull(body))
            val tick = data.getString("tick_text").takeIf { it.isNotBlank() && it != "null" } ?: return null
            val calendars = data.getJSONArray("calendars")
            val lines =
                List(calendars.length()) { index ->
                    val row = calendars.getJSONObject(index)
                    val read = row.optString("read_text").takeUnless { row.isNull("read_text") || it.isBlank() }
                    listOfNotNull(row.getString("name"), read).joinToString(" · ")
                }
            Question(crewDayMessage, lines, tick)
        }.getOrNull()
    }

    private companion object {
        const val CONFLICT = 409
    }
}

@Composable
internal fun CrewCalendarPrompt(review: CrewCalendarReview) {
    LifecycleResumeEffect(review) {
        review.arrive()
        onPauseOrDispose { review.leave() }
    }
    val pending by review.question.collectAsStateWithLifecycle()
    val question = pending ?: return
    var checked by remember(question) { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { question.answer.complete(false) },
        title = { Text("Check the calendar") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Text(question.message)
                question.calendars.forEach { CrewDayQuiet(it) }
                CrewDayChoice(
                    checked,
                    { checked = !checked },
                    question.tick,
                    Modifier.testTag("crewDay.calendar.checked"),
                    multiple = true,
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { question.answer.complete(true) }, enabled = checked) { Text("Try again") }
        },
        dismissButton = { TextButton(onClick = { question.answer.complete(false) }) { Text("Cancel") } },
    )
}
