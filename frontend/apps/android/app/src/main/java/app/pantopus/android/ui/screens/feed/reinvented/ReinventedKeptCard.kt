@file:OptIn(ExperimentalMaterial3Api::class)
@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.ui.screens.feed.pulse.PulseAuthorLink
import app.pantopus.android.ui.screens.moments.components.MomentCardBackground
import app.pantopus.android.ui.screens.moments.components.momentCardGradient
import app.pantopus.android.ui.theme.PantopusColors
import coil.compose.AsyncImage
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * A Moment its author kept as a post that stays opens as its kept card once the Moment has ended (LEAD-9, 13:45: on the
 * iPhone and the web a kept Moment's ended pin or row showed "Moment ended"). Today's viewer reads a Moment through today's
 * route, which answers an ended Moment as ended, so the new Pulse shows the kept card itself, from what the list or the map
 * already holds: its picture, who, when and where, its words. A kept Moment still live plays in the viewer as before.
 */

/** Whether this Moment's time is over (its `expires_at` passed, or the server says ended). */
internal fun MomentDto.endedNow(nowMs: Long = System.currentTimeMillis()): Boolean =
    state == "ended" || expiresAt?.let { runCatching { Instant.parse(it).toEpochMilli() < nowMs }.getOrNull() } == true

/** Link opened while the new Pulse is on. Closing the card or changing the reader drops its contents. */
@Composable
internal fun reinventedMomentLink(
    gate: ReinventedPulseGateViewModel,
    onWatch: () -> Unit,
    onUnavailable: () -> Unit,
    onOpenAuthor: (PulseAuthorLink) -> Unit,
): suspend (String) -> Unit {
    val session by gate.session.collectAsStateWithLifecycle()
    val reader = (session as? AuthRepository.State.SignedIn)?.user?.id
    var card by remember(reader) { mutableStateOf<MomentDto?>(null) }
    card?.let { moment ->
        ReinventedKeptCardSheet(moment, onOpenAuthor = { link ->
            card = null
            onOpenAuthor(link)
        }) { card = null }
    }
    return { id ->
        card = null
        gate.openLinked(id, reader, onWatch, { card = it }, onUnavailable)
    }
}

/** The kept card as a sheet: "Kept · stays", the picture as its author left it, who · when · where, the words, Close. */
@Composable
internal fun ReinventedKeptCardSheet(
    moment: MomentDto,
    /** The byline opens the author's profile; null (or a made-up name, the Pantopus account) leaves it plain. */
    onOpenAuthor: ((PulseAuthorLink) -> Unit)? = null,
    onDismiss: () -> Unit,
) {
    val link = moment.author.authorLink()
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
        modifier = Modifier.testTag("reinventedPulse.keptCard"),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp)
                    .navigationBarsPadding()
                    .padding(bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("Kept · stays", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
            KeptPicture(moment)
            Text(
                keptByline(moment),
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
                modifier =
                    Modifier
                        .then(
                            if (link != null && onOpenAuthor != null) {
                                Modifier.clickable(role = Role.Button, onClickLabel = "Open their profile") { onOpenAuthor(link) }
                            } else {
                                Modifier
                            },
                        ).testTag("reinventedPulse.keptCard.byline"),
            )
            moment.caption?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 15.sp, color = PantopusColors.appText) }
            TextButton(
                onClick = onDismiss,
                modifier = Modifier.align(Alignment.End).heightIn(min = 44.dp).testTag("reinventedPulse.keptCard.close"),
            ) { Text("Close", fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
        }
    }
}

/** The picture (a video's still), whole at its own shape; a text card in its colours with its words; nothing when none was given. */
@Composable
private fun KeptPicture(moment: MomentDto) {
    val shape = RoundedCornerShape(12.dp)
    val words = moment.text?.takeIf { it.isNotBlank() }
    when {
        moment.kind == "text" ->
            Box(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .aspectRatio(TEXT_CARD_RATIO)
                        .clip(shape)
                        .momentCardGradient(MomentCardBackground.fromWire(moment.background))
                        .padding(20.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(words.orEmpty(), fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = Color.White, textAlign = TextAlign.Center)
            }
        else -> {
            val url = (if (moment.kind == "video") moment.posterUrl else moment.mediaUrl) ?: return
            val ratio = moment.width?.toFloat()?.let { w -> moment.height?.takeIf { it > 0 }?.let { w / it } } ?: PHOTO_RATIO
            AsyncImage(
                model = url,
                contentDescription = moment.caption ?: "The kept picture",
                contentScale = ContentScale.Fit,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .aspectRatio(ratio.coerceIn(MIN_RATIO, MAX_RATIO))
                        .clip(shape)
                        .background(PantopusColors.appSurface),
            )
        }
    }
}

/** "Avi Lund · Today · 12:56 PM · Nearby", in the phone's own zone. */
private fun keptByline(moment: MomentDto): String {
    val who = moment.author.name ?: moment.author.firstName
    val time =
        moment.createdAt?.let { at ->
            runCatching {
                val zoned = Instant.parse(at).atZone(ZoneId.systemDefault())
                val day = if (zoned.toLocalDate() == LocalDate.now()) "Today" else zoned.format(DAY)
                "$day · ${zoned.format(CLOCK)}"
            }.getOrNull()
        }
    return listOfNotNull(who, time, moment.placeLabel?.takeIf { it.isNotBlank() }).joinToString(" · ")
}

private val DAY = DateTimeFormatter.ofPattern("MMM d", Locale.US)
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private const val TEXT_CARD_RATIO = 9f / 16f
private const val PHOTO_RATIO = 3f / 4f
private const val MIN_RATIO = 0.5f
private const val MAX_RATIO = 2f
