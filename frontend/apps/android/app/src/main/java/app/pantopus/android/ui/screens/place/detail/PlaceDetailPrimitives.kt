package app.pantopus.android.ui.screens.place.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.openWeb
import app.pantopus.android.data.api.models.place.PlaceAddressRef
import app.pantopus.android.ui.screens.place.components.PlaceChip
import app.pantopus.android.ui.screens.place.components.PlaceChipModel
import app.pantopus.android.ui.screens.place.components.PlaceChipTone
import app.pantopus.android.ui.screens.place.components.PlaceIconTile
import app.pantopus.android.ui.screens.place.components.PlaceTileTone
import app.pantopus.android.ui.screens.place.components.placeCard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlinx.coroutines.delay

/**
 * Shared chrome for the Place group-detail pages — parity twin of iOS
 * `PlaceDetailPrimitives`: the header (back + title + address), the
 * section overline, the provider source caption, and small fact rows.
 */

@Composable
@Suppress("LongMethod")
fun PlaceDetailHeader(
    title: String,
    address: String,
    onBack: () -> Unit,
    /** Ask Pantopus about this section (AI assistant phase 1); null hides the button. */
    onAsk: (() -> Unit)? = null,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 7.dp)
                .padding(top = 6.dp, bottom = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // A 48 dp target around the 34 dp circle.
        Box(
            modifier = Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier =
                    Modifier
                        .size(34.dp)
                        .shadow(1.dp, CircleShape, clip = false)
                        .clip(CircleShape)
                        .background(PantopusColors.appSurface),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.ChevronLeft,
                    contentDescription = "Back",
                    size = 20.dp,
                    strokeWidth = 2.5f,
                    tint = PantopusColors.appTextStrong,
                )
            }
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.4).sp,
                lineHeight = 24.sp,
                color = PantopusColors.appText,
            )
            Text(
                text = address,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appTextMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (onAsk != null) {
            Box(
                modifier =
                    Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button, onClick = onAsk)
                        .testTag("placeDetail.askPantopus"),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier =
                        Modifier
                            .size(34.dp)
                            .shadow(1.dp, CircleShape, clip = false)
                            .clip(CircleShape)
                            .background(PantopusColors.appSurface),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Sparkles,
                        contentDescription = "Ask Pantopus",
                        size = 18.dp,
                        tint = PantopusColors.magic,
                    )
                }
            }
        }
    }
}

fun placeDetailAddress(place: PlaceAddressRef): String {
    val line1 = place.line1.trim()
    val city = place.city.trim()
    return if (line1.isNotEmpty() && city.isNotEmpty()) "$line1 · $city" else line1.ifEmpty { place.label }
}

@Composable
fun PlaceDetailSectionLabel(text: String) {
    Text(
        text = text.uppercase(),
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.88.sp,
        color = PantopusColors.appTextMuted,
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp)
                .padding(top = 26.dp, bottom = 9.dp)
                .semantics { heading() },
    )
}

@Composable
fun PlaceSourceNote(
    name: String,
    asOf: String? = null,
) {
    // One text: a long source ("AirNow · <monitor>, within 50 miles") wraps as a sentence with the time after it,
    // at any font size. Separate pieces put the dot at the start of its own line.
    val note =
        buildAnnotatedString {
            withStyle(SpanStyle(fontWeight = FontWeight.Medium)) { append(name) }
            if (asOf != null) {
                // The no-break space keeps the dot at the end of the source's line.
                append(' ')
                withStyle(SpanStyle(color = PantopusColors.appTextMuted.copy(alpha = 0.5f))) { append('·') }
                append(' ')
                append(asOf)
            }
        }
    Text(
        text = note,
        fontSize = 12.sp,
        color = PantopusColors.appTextMuted,
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = 10.dp)
                .semantics { contentDescription = if (asOf != null) "$name, $asOf" else name },
    )
}

/** A tappable link to an official page, e.g. the source behind a section's guidance. */
@Composable
fun PlaceExternalLink(
    text: String,
    url: String,
    testTag: String,
) {
    val uri = LocalUriHandler.current
    Text(
        text,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.primary600,
        modifier =
            Modifier
                .padding(top = 2.dp)
                .clickable(role = Role.Button) { uri.openWeb(url) }
                .testTag(testTag),
    )
}

@Composable
fun PlaceDetailCard(
    modifier: Modifier = Modifier,
    padding: Dp = 18.dp,
    content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit,
) {
    Column(
        modifier = modifier.fillMaxWidth().placeCard().padding(padding),
        content = content,
    )
}

@Composable
fun PlaceFactCell(
    icon: PantopusIcon,
    label: String,
    value: String,
    modifier: Modifier = Modifier,
) {
    Row(modifier = modifier, horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) {
        PlaceIconTile(icon = icon, tone = PlaceTileTone.HOME, size = 30.dp)
        Column {
            Text(text = label, fontSize = 12.sp, color = PantopusColors.appTextMuted)
            Text(
                text = value,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
fun PlaceComingSoonRow(
    icon: PantopusIcon,
    title: String,
    subtitle: String? = null,
) {
    PlaceDetailCard(padding = 14.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(11.dp), verticalAlignment = Alignment.CenterVertically) {
            PlaceIconTile(icon = icon, tone = PlaceTileTone.MUTED, size = 32.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(text = title, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
                if (subtitle != null) {
                    Text(text = subtitle, fontSize = 12.5.sp, color = PantopusColors.appTextMuted)
                }
            }
            PlaceChip(PlaceChipModel(PlaceChipTone.NEUTRAL, "Coming soon"))
        }
    }
}

/** A small status dot used in stat rows. */
@Composable
fun PlaceDot(
    color: Color,
    size: Dp = 6.dp,
) {
    Box(modifier = Modifier.size(size).clip(CircleShape).background(color))
}

/**
 * The claim/card composers' outcome line — parity twin of the iOS
 * sections' toast, tinted by outcome (a failed issue must never read
 * as a green confirmation). Shown in the [panel] it is about.
 * Auto-dismisses; consuming is the VM's.
 */
@Composable
fun PlaceActionToastLine(
    viewModel: PlaceDetailViewModel,
    panel: PlacePanel,
    retainErrors: Boolean = false,
) {
    val toast by viewModel.actionToast.collectAsStateWithLifecycle()
    val current = toast?.takeIf { it.panel == panel } ?: return
    LaunchedEffect(current, retainErrors) {
        if (!retainErrors || !current.isError) {
            delay(ACTION_TOAST_MS)
            viewModel.consumeActionToast()
        }
    }
    Text(
        current.message,
        fontSize = 13.sp,
        fontWeight = FontWeight.Medium,
        color = if (current.isError) PantopusColors.error else PantopusColors.success,
    )
}

private const val ACTION_TOAST_MS = 4000L
