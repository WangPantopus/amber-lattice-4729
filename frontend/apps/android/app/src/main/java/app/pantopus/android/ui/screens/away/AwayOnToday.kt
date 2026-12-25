package app.pantopus.android.ui.screens.away

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.away.AwayTodayDto
import app.pantopus.android.data.api.models.away.HomeClockDto
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private const val MINUTE_MS = 60_000L
private const val STEP_MS = 5_000L

/** "7:02 AM at home", running, and whose times the page tells. Only where this phone tells another time than home. */
@Composable
internal fun HomeClock(
    clock: HomeClockDto,
    modifier: Modifier = Modifier,
) {
    val zone = remember(clock.timeZone) { runCatching { ZoneId.of(clock.timeZone) }.getOrNull() } ?: return
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            now = System.currentTimeMillis()
            // In short steps: a wait stands still while the phone sleeps, and the time does not.
            delay((MINUTE_MS - now % MINUTE_MS + 1).coerceAtMost(STEP_MS))
        }
    }
    val time = Instant.ofEpochMilli(now).atZone(zone).format(CLOCK)
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)) { append("$time ${clock.label}.") }
            clock.timesLine?.let { append(" $it") }
        },
        fontSize = 14.sp,
        lineHeight = 19.sp,
        color = PantopusColors.appTextSecondary,
        modifier = modifier.fillMaxWidth().padding(horizontal = 4.dp).testTag("today.homeClock"),
    )
}

/** What is so at home, on Today, while the person is away: only they see it. */
@Composable
internal fun AtHomeLine(
    away: AwayTodayDto,
    onOpenLink: (String) -> Unit,
) = CareCard {
    val open: (() -> Unit)? = away.link?.takeIf(DeepLinkRouter::canRoute)?.let { link -> { onOpenLink(link) } }
    CareRow(PantopusIcon.Home, CareTone.Home, away.title, away.line, open, Modifier.testTag("today.atHome"))
}
