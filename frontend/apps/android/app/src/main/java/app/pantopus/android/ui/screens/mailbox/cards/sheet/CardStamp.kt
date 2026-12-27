@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardArt
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import coil.imageLoader
import coil.request.CachePolicy
import coil.request.ImageRequest
import java.util.Locale

private val stampFile = Regex("^[a-z0-9][a-z0-9-]{0,63}\\.(webp|png|jpg)$")

/** A stamp's file on the website, kept on the phone once loaded; null for a name that isn't one. */
private fun stampRequest(
    context: Context,
    file: String,
): ImageRequest? =
    if (stampFile.matches(file)) {
        ImageRequest
            .Builder(context)
            .data(BuildConfig.PANTOPUS_WEB_BASE_URL.trimEnd('/') + "/holiday-cards/table/" + file)
            // The image cache keeps on disk only what's asked for.
            .diskCachePolicy(CachePolicy.ENABLED)
            .build()
    } else {
        null
    }

/** Loads the stamps before they show, so the sheet has them at once; not while Data Saver holds this app back. */
fun loadStampsAhead(
    context: Context,
    kinds: List<CardSheetKind>,
) {
    if (HolidayCardArt.dataSaverOn(context)) return
    kinds.mapNotNull { stampRequest(context, it.stamp) }.forEach { context.imageLoader.enqueue(it) }
}

/**
 * A stamp of the sheet: one drawing for each occasion, leaning a little, its shadow in the picture. The server names its
 * file and the website keeps it, so a new occasion's stamp needs no new build; the phone keeps each one it has loaded.
 * [words]: a few for the pencil's foot, over the ones printed there: what someone typed, or whose words go on it.
 */
@Composable
fun CardStamp(
    file: String,
    modifier: Modifier = Modifier,
    words: String? = null,
) {
    BoxWithConstraints(modifier = modifier.aspectRatio(242f / 300f).clearAndSetSemantics { }) {
        val context = LocalContext.current
        var here by remember(file) { mutableStateOf(false) }
        // Plain paper until it's here, and where it can't come.
        if (!here) {
            val paper = Modifier.clip(RoundedCornerShape(Radii.xs)).background(PantopusColors.cardPressed)
            Box(Modifier.fillMaxSize().padding(Spacing.s2).rotate(-2f).then(paper))
        }
        AsyncImage(
            model = remember(context, file) { stampRequest(context, file) },
            contentDescription = null,
            contentScale = ContentScale.Fit,
            onSuccess = { here = true },
            modifier = Modifier.fillMaxSize(),
        )
        if (!words.isNullOrEmpty() && here) {
            val letters = words.codePointCount(0, words.length).coerceIn(9, 24)
            val size = with(LocalDensity.current) { (maxWidth * 0.88f / letters).toSp() }
            Box(
                contentAlignment = Alignment.Center,
                modifier =
                    Modifier
                        .offset(x = maxWidth * 0.126f, y = maxHeight * 0.783f)
                        .size(maxWidth * 0.782f, maxHeight * 0.131f)
                        .rotate(-2f)
                        .clipToBounds()
                        .background(PantopusColors.cardStampFoot),
            ) {
                Text(
                    words.uppercase(Locale.US),
                    fontSize = size,
                    lineHeight = size,
                    letterSpacing = 0.4.sp,
                    fontWeight = FontWeight.Bold,
                    fontFamily = FontFamily.Serif,
                    color = PantopusColors.tableEnvelopeTo,
                    maxLines = 1,
                    softWrap = false,
                    overflow = TextOverflow.Clip,
                )
            }
        }
    }
}
