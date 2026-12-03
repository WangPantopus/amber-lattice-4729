@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.place.today.magazine.reader

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.aroundyou.ReaderSettings
import app.pantopus.android.data.aroundyou.ReaderTextSize
import app.pantopus.android.ui.screens.place.today.magazine.EditorialSerif
import app.pantopus.android.ui.theme.ReaderPalette
import app.pantopus.android.ui.theme.ReaderPaperColors
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

/*
 * The Story Reader's paper and type (`CONTRACT.md` §4, the Aa sheet): the paper colours the reader's own surface only
 * (its chrome, page and sheets), never the magazine or the rest of the app; the size sets the body text (S/M/L/XL =
 * 14/16/18/20 sp), and everything is in sp, so the phone's own font size scales it again.
 */

/** The paper the reader draws on. */
internal val LocalReaderPaper = staticCompositionLocalOf { ReaderPalette.Light }

/** The reader's type for the Aa size. */
internal val LocalReaderType = staticCompositionLocalOf { ReaderType.of(ReaderTextSize.Medium) }

/** The reader's type scale: the body at the Aa size, with the headline, dek and section headings in step with it. */
@Immutable
internal data class ReaderType(
    val bodySp: Int,
    val headlineSp: Int,
) {
    /** Body paragraphs: 1.65 line height for an easy measure. */
    val body: TextStyle
        get() = TextStyle(fontSize = bodySp.sp, lineHeight = (bodySp * 1.65f).sp)

    /** "In 15 Seconds" lines: the body's size, a little tighter. */
    val quick: TextStyle
        get() = TextStyle(fontSize = bodySp.sp, lineHeight = (bodySp * 1.55f).sp)

    /** The serif display headline. */
    val headline: TextStyle
        get() =
            TextStyle(
                fontFamily = EditorialSerif,
                fontWeight = FontWeight.Medium,
                fontSize = headlineSp.sp,
                lineHeight = (headlineSp * 1.18f).sp,
                letterSpacing = (-0.015).em,
            )

    /** The dek under the headline. */
    val dek: TextStyle
        get() = TextStyle(fontSize = (bodySp + 1).sp, lineHeight = ((bodySp + 1) * 1.55f).sp)

    /** A section's serif heading ("What happened"). */
    val sectionHeading: TextStyle
        get() =
            TextStyle(
                fontFamily = EditorialSerif,
                fontWeight = FontWeight.SemiBold,
                fontSize = (bodySp + 4).sp,
                lineHeight = ((bodySp + 4) * 1.3f).sp,
                letterSpacing = (-0.01).em,
            )

    companion object {
        fun of(size: ReaderTextSize): ReaderType =
            when (size) {
                ReaderTextSize.Small -> ReaderType(bodySp = 14, headlineSp = 26)
                ReaderTextSize.Medium -> ReaderType(bodySp = 16, headlineSp = 28)
                ReaderTextSize.Large -> ReaderType(bodySp = 18, headlineSp = 29)
                ReaderTextSize.ExtraLarge -> ReaderType(bodySp = 20, headlineSp = 30)
            }
    }
}

/** Gives [content] the paper and type of [settings]. */
@Composable
internal fun ReaderTheme(
    settings: ReaderSettings,
    content: @Composable () -> Unit,
) {
    CompositionLocalProvider(
        LocalReaderPaper provides ReaderPalette.of(settings.paper.key),
        LocalReaderType provides ReaderType.of(settings.size),
        content = content,
    )
}

/**
 * The reading measure in ems of the body size: about 64 characters of body text (§4: 60–68ch) at every Aa size and font
 * scale, centred on a wide pane.
 */
private const val READER_MEASURE_EMS = 32

/** The reader's side margin on a phone. */
internal val READER_GUTTER: Dp = Spacing.s5

/** One reader block: full width up to the reading measure, centred, with the side margin. */
@Composable
internal fun ReaderColumn(
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val bodySp = LocalReaderType.current.bodySp
    val measure = with(LocalDensity.current) { (bodySp * READER_MEASURE_EMS).sp.toDp() } + READER_GUTTER * 2
    Box(
        modifier =
            modifier
                .fillMaxWidth()
                .wrapContentWidth(Alignment.CenterHorizontally)
                .widthIn(max = measure)
                .fillMaxWidth()
                .padding(horizontal = READER_GUTTER),
    ) { content() }
}

/** The colours of the paper in use. */
internal val paper: ReaderPaperColors
    @Composable get() = LocalReaderPaper.current

/** The time now, turning over each minute ("Updated 18m ago" stays true while the reader is open). */
@Composable
internal fun rememberReaderMinute(): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(MINUTE_MS - System.currentTimeMillis() % MINUTE_MS + 250L)
            now = System.currentTimeMillis()
        }
    }
    return now
}

private const val MINUTE_MS = 60_000L
