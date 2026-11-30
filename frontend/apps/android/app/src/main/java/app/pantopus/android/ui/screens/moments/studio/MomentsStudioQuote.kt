package app.pantopus.android.ui.screens.moments.studio

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.MomentPlayItemDto
import app.pantopus.android.data.api.models.moments.MomentPlayKinds
import app.pantopus.android.data.moments.MomentMediaFile
import app.pantopus.android.ui.screens.moments.compose.MomentsComposeViewModel
import app.pantopus.android.ui.screens.moments.studio.blur.MomentBlurFinder
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/*
 * "Pulse, reinvented" rows 28 and 29 on Android, as the iPhone's quote maker (CONTRACT 7g `quote`): the Studio's Play tray
 * gains "Quote", words lifted from a book page, a sign or a whiteboard, with where they're from. On a photo, "Lift words from
 * this photo" reads the photo's lines on the phone (the text model row 27 ships, fetched on that tap if it isn't here; nothing
 * is sent) and offers them to tap in. Readers see the quote card dev already draws (`MomentPlay.kt`); with the switch off, the
 * Studio isn't drawn and nothing here is reached.
 */

/** A quote's words: up to 280 letters (CONTRACT 7g). */
internal const val QUOTE_LETTERS = 280

/** Where a quote's words are from: up to 80 letters. */
internal const val QUOTE_SOURCE_LETTERS = 80

/** The most lifted lines offered at once. */
private const val MOST_LINES = 8

/** A quote as it goes out: its words and source trimmed and inside the limits (a source left empty goes as none). */
internal fun MomentPlayItemDto.sentQuote(): MomentPlayItemDto =
    copy(
        text = text?.trim()?.take(QUOTE_LETTERS),
        source = source?.trim()?.take(QUOTE_SOURCE_LETTERS)?.takeIf { it.isNotEmpty() },
    )

/** What "Lift words from this photo" found: the lines, whether it is reading, and whether it read and found none. */
@androidx.compose.runtime.Immutable
data class StudioQuoteLift(
    val lines: List<String> = emptyList(),
    val reading: Boolean = false,
    val none: Boolean = false,
)

/** Reads the Studio's photo for lines to lift, on the phone. */
@HiltViewModel
class MomentsStudioQuoteViewModel
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
    ) : ViewModel() {
        private val _lift = MutableStateFlow(StudioQuoteLift())
        val lift: StateFlow<StudioQuoteLift> = _lift.asStateFlow()

        private var reading: Job? = null

        /** Reads the lines of the Studio's picture, the first that [pictures] gives (the photo with what is drawn on it). */
        fun lift(pictures: Flow<Bitmap?>) {
            if (reading?.isActive == true) return
            _lift.update { it.copy(reading = true, none = false) }
            reading =
                viewModelScope.launch {
                    val picture = pictures.filterNotNull().first()
                    val lines = MomentBlurFinder.allLines(context, picture).distinct().take(MOST_LINES)
                    _lift.value = StudioQuoteLift(lines = lines, none = lines.isEmpty())
                }
        }
    }

/** The Play tray's quote form: the words, where they're from, and lifting words from the photo. */
@Composable
internal fun StudioQuoteForm(
    item: MomentPlayItemDto?,
    items: List<MomentPlayItemDto>,
    onItems: (List<MomentPlayItemDto>) -> Unit,
    onDone: () -> Unit,
    viewModel: MomentsStudioQuoteViewModel = hiltViewModel(),
    compose: MomentsComposeViewModel = hiltViewModel(),
) {
    var words by rememberSaveable(item?.id) { mutableStateOf(item?.text.orEmpty()) }
    var source by rememberSaveable(item?.id) { mutableStateOf(item?.source.orEmpty()) }
    val state by compose.state.collectAsStateWithLifecycle()
    val lift by viewModel.lift.collectAsStateWithLifecycle()
    Heading("Quote", "Words from a page, a sign or a whiteboard")
    Field(words, "The words", "moments.studio.play.quote") { words = it.take(QUOTE_LETTERS) }
    Field(source, "Where they're from (optional)", "moments.studio.play.quoteSource") { source = it.take(QUOTE_SOURCE_LETTERS) }
    if (state.media is MomentMediaFile.Photo) {
        LiftWords(lift) {
            compose.readLookPicture()
            viewModel.lift(compose.marksPicture)
        }
        lift.lines.forEach { line ->
            LiftedLine(line) { words = (if (words.isBlank()) line else "$words $line").take(QUOTE_LETTERS) }
        }
    }
    val made = (item ?: newPlayItem(MomentPlayKinds.QUOTE, items)).copy(text = words, source = source)
    SaveRow(item, made.sentCard() != null, items, made, onItems, onDone)
}

/** "Lift words from this photo", and what it says while it reads or when it found none. */
@Composable
private fun LiftWords(
    lift: StudioQuoteLift,
    onLift: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            text = if (lift.reading) "Reading the photo…" else "Lift words from this photo",
            color = Color.White,
            fontSize = 14.sp,
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(enabled = !lift.reading, role = Role.Button, onClick = onLift)
                    .padding(vertical = 12.dp)
                    .testTag("moments.studio.play.lift"),
        )
        if (lift.none) {
            Text("No words found in this photo. Type them instead.", color = PantopusColors.studioPillSecondary, fontSize = 12.sp)
        } else if (lift.lines.isNotEmpty()) {
            Text("Tap a line to add it.", color = PantopusColors.studioPillSecondary, fontSize = 12.sp)
        }
    }
}

/** One lifted line: a tap adds it to the words. */
@Composable
private fun LiftedLine(
    line: String,
    onAdd: () -> Unit,
) {
    Text(
        text = line,
        color = Color.White,
        fontSize = 14.sp,
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button, onClick = onAdd)
                .padding(vertical = Spacing.s2)
                .testTag("moments.studio.play.liftedLine"),
    )
}
