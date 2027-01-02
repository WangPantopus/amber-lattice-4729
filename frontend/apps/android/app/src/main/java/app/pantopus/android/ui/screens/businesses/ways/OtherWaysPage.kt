package app.pantopus.android.ui.screens.businesses.ways

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.business_profile.telUri
import app.pantopus.android.ui.screens.contentdetail.GigOpenChatEvent
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Where a tap on [OtherWaysPage] leads outside it. */
data class OtherWaysDoors(
    val onOpenChat: (GigOpenChatEvent) -> Unit = {},
    /** The business's page at this service, by its username: an estimate is asked there when the link can't say with what. */
    val onOpenBusiness: (username: String, itemId: String?) -> Unit = { _, _ -> },
)

/**
 * A booking link that can't be used now, switched off or paused, where the business offers something else for the
 * service: walk in, an estimate, a call or its website. Opened again once booking is back, the same link books.
 */
@Composable
internal fun OtherWaysPage(
    other: OtherWays,
    doors: OtherWaysDoors,
    onBack: () -> Unit,
    viewModel: OtherWaysViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val links = LocalUriHandler.current
    var visits by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { viewModel.chats.collect { doors.onOpenChat(it) } }
    val call: (String) -> Unit = { number -> telUri(number)?.let { runCatching { links.openUri(it) } } }
    val pick: (ServiceWay) -> Unit = { way ->
        viewModel.problemRead()
        when (val action = way.action) {
            // Never among them: this link can't be booked now.
            is ServiceWayAction.Book -> Unit
            is ServiceWayAction.WalkIn -> visits = true
            is ServiceWayAction.Estimate -> {
                val business = other.businessId
                val item = other.itemId
                if (business == null || item == null) doors.onOpenBusiness(other.username, item) else viewModel.ask(other, business, item)
            }
            is ServiceWayAction.Call -> call(action.number)
            is ServiceWayAction.Website -> runCatching { links.openUri(action.url) }
        }
    }

    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("scheduling.otherWays")) {
        SchedulingTopBar(title = "Other ways", onLeading = onBack)
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Column(modifier = Modifier.panel()) {
                Text(
                    text = other.service,
                    color = PantopusColors.appText,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.semantics { heading() },
                )
                Text(text = "with ${other.businessName}", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
            }
            NoBookingNow()
            Column(modifier = Modifier.panel()) {
                ServiceWaysList(service = other.service, ways = other.ways, onPick = pick, enabled = !ui.asking)
                ui.problem?.let {
                    Text(
                        text = it,
                        color = PantopusColors.error,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(top = Spacing.s2).testTag("scheduling.otherWays.problem"),
                    )
                }
            }
        }
    }

    if (visits) {
        WalkInSheet(
            visit = WalkInVisit(other.service, other.businessName, other.ways.walkInPlaces(other.places)),
            onDirections = {},
            onCallNumber = call,
            onDismiss = { visits = false },
        )
    }
}

@Composable
private fun NoBookingNow() {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.warningBg)
                .padding(Spacing.s4),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = PantopusIcon.CalendarClock, contentDescription = null, size = 20.dp, tint = PantopusColors.warning)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(
                text = "No online booking right now",
                color = PantopusColors.appText,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.semantics { heading() },
            )
            Text(
                text = "Here is what you can do instead. Bookings already made still stand.",
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
            )
        }
    }
}

private fun Modifier.panel(): Modifier =
    fillMaxWidth()
        .clip(RoundedCornerShape(Radii.lg))
        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
        .background(PantopusColors.appSurface)
        .padding(Spacing.s4)
