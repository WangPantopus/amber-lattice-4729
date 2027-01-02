@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.scheduling.bookings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.scheduling.business.BizCard
import app.pantopus.android.ui.screens.scheduling.business.BizNote
import app.pantopus.android.ui.screens.scheduling.business.BizNoteTone
import app.pantopus.android.ui.screens.scheduling.business.BizRowDivider
import app.pantopus.android.ui.screens.scheduling.business.BizTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import java.time.Duration
import java.time.Instant
import java.time.LocalDate

private const val READ_AGAIN_MS = 15_000L

/**
 * One visit of My day: when it is, how long, and where, until it ends. It is read again every 15 seconds, so one that was
 * moved, canceled or given to somebody else goes. The page closes when the visit ends or the app is left.
 */
@Composable
fun MyDayVisitScreen(
    businessName: String?,
    onBack: () -> Unit,
    viewModel: MyDayVisitViewModel = hiltViewModel(),
) {
    val phase by viewModel.phase.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val close by rememberUpdatedState {
        viewModel.clear()
        onBack()
    }
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                viewModel.read()
                delay(READ_AGAIN_MS)
            }
        }
    }
    LaunchedEffect(viewModel) {
        // One that is over already was opened to look back: it has no address, and stays.
        val left = Duration.between(Instant.now(), viewModel.end).toMillis()
        if (left > 0) {
            delay(left)
            close()
        }
    }
    AppLeftEffect { close() }
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("scheduling.myDayVisit")) {
        BizTopBar(title = (phase as? MyDayVisitPhase.Shown)?.row?.title ?: "Visit", onBack = onBack)
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            MyDayBusinessName(businessName)
            when (val now = phase) {
                MyDayVisitPhase.Checking -> Checking()
                is MyDayVisitPhase.Shown -> {
                    if (now.isOld) LastChecked(now.checked, viewModel)
                    Details(now.row, viewModel)
                }
                MyDayVisitPhase.Changed ->
                    BizCard {
                        Text(
                            text = "This visit has changed. Check My day for the latest schedule.",
                            modifier = Modifier.padding(vertical = Spacing.s4).testTag("scheduling.myDayVisit.changed"),
                            color = PantopusColors.appText,
                            fontSize = 14.sp,
                        )
                    }
                MyDayVisitPhase.Denied -> MyDayProblem("You don't have access to this team's schedule.", viewModel::refresh)
                MyDayVisitPhase.Failed -> MyDayProblem("We couldn't check this visit.", viewModel::refresh)
            }
        }
    }
}

@Composable
private fun LastChecked(
    at: Instant,
    viewModel: MyDayVisitViewModel,
) {
    BizNote(
        text = "No connection. Last checked ${MyDayTime.clock(at, LocalDate.now(viewModel.zone), viewModel.zone)}.",
        tone = BizNoteTone.Warning,
        icon = PantopusIcon.WifiOff,
        modifier = Modifier.testTag("scheduling.myDayVisit.lastChecked"),
    )
}

@Composable
private fun Checking() {
    BizCard(modifier = Modifier.clearAndSetSemantics { contentDescription = "Checking this visit" }) {
        Column(modifier = Modifier.padding(vertical = Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Shimmer(width = 110.dp, height = 13.dp)
            Shimmer(width = 190.dp, height = 20.dp)
            Shimmer(width = 150.dp, height = 13.dp)
        }
    }
}

@Composable
private fun Details(
    row: MyDayRow,
    viewModel: MyDayVisitViewModel,
) {
    BizCard {
        Column(modifier = Modifier.padding(vertical = Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(text = MyDayTime.name(viewModel.date), color = PantopusColors.appTextSecondary, fontSize = 13.sp)
            Text(
                text = MyDayTime.range(row, viewModel.date, viewModel.zone),
                color = PantopusColors.appText,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
            )
            Text(
                text = "${MyDayTime.length(row)} · ${MyDayTime.zoneName(viewModel.zone)}",
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
            )
            val place = row.visit?.whereText?.takeIf { it.isNotBlank() && row.end > Instant.now() }
            if (place != null) {
                BizRowDivider(modifier = Modifier.padding(vertical = Spacing.s1))
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s4)) {
                    Text(text = "Where", color = PantopusColors.appTextSecondary, fontSize = 14.sp)
                    SelectionContainer(modifier = Modifier.weight(1f)) {
                        Text(
                            text = place,
                            modifier = Modifier.fillMaxWidth().testTag("scheduling.myDayVisit.where"),
                            color = PantopusColors.appText,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            textAlign = TextAlign.End,
                        )
                    }
                }
            }
        }
    }
}
