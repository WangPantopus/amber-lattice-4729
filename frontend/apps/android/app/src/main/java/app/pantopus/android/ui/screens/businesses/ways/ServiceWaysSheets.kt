package app.pantopus.android.ui.screens.businesses.ways

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.State
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.business_profile.BusinessProfileContent
import app.pantopus.android.ui.screens.business_profile.BusinessServiceBooking
import app.pantopus.android.ui.screens.business_profile.BusinessServiceRow
import app.pantopus.android.ui.screens.business_profile.components.OtherLocationCards
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/** What the ways on a business's page lead to; each also counts the tap for the business. */
internal data class ServiceWayActions(
    val onBook: (BusinessServiceBooking) -> Unit,
    val onEstimate: (serviceId: String) -> Unit,
    val onCall: (number: String) -> Unit,
    val onWebsite: (url: String) -> Unit,
    /** Directions to one of the places to walk in; the card opens the map itself. */
    val onDirections: () -> Unit,
)

/** What a tap on a service's way does on the page it is on. */
internal class ServiceWayOpener(
    private val actions: State<ServiceWayActions?>,
    choosing: MutableState<String?>,
    visiting: MutableState<String?>,
) {
    /** The service whose ways are up in a sheet, by its id. */
    var choosing by choosing

    /** The service whose places to walk in are up. */
    var visiting by visiting

    fun open(
        serviceId: String,
        way: ServiceWay,
    ) {
        val now = actions.value ?: return
        when (val action = way.action) {
            is ServiceWayAction.Book -> now.onBook(action.booking)
            is ServiceWayAction.WalkIn -> visiting = serviceId
            is ServiceWayAction.Estimate -> now.onEstimate(serviceId)
            is ServiceWayAction.Call -> now.onCall(action.number)
            is ServiceWayAction.Website -> now.onWebsite(action.url)
        }
    }

    fun call(number: String) = actions.value?.onCall?.invoke(number) ?: Unit

    fun directions() = actions.value?.onDirections?.invoke() ?: Unit
}

/** Null in the owner's preview, where nothing opens. */
internal val LocalServiceWayOpener = compositionLocalOf<ServiceWayOpener?> { null }

/** Kept when the phone turns; null [actions] (the owner's preview) opens nothing. */
@Composable
internal fun rememberServiceWayOpener(actions: ServiceWayActions?): ServiceWayOpener? {
    val choosing = rememberSaveable { mutableStateOf<String?>(null) }
    val visiting = rememberSaveable { mutableStateOf<String?>(null) }
    val latest = rememberUpdatedState(actions)
    val opener = remember { ServiceWayOpener(latest, choosing, visiting) }
    return opener.takeIf { actions != null }
}

/** The sheets a service's ways open on its business's page. */
@Composable
internal fun ServiceWaysSheets(
    content: BusinessProfileContent,
    opener: ServiceWayOpener?,
) {
    if (opener == null) return
    content.services.firstOrNull { it.id == opener.choosing }?.let { service ->
        ServiceWaysSheet(
            service = service,
            onPick = { way ->
                opener.choosing = null
                opener.open(service.id, way)
            },
            onDismiss = { opener.choosing = null },
        )
    }
    content.services.firstOrNull { it.id == opener.visiting }?.let { service ->
        WalkInSheet(
            visit = WalkInVisit(service.name, content.header.displayName, service.ways.walkInPlaces(content.walkInPlaces)),
            onDirections = opener::directions,
            onCallNumber = opener::call,
            onDismiss = { opener.visiting = null },
        )
    }
}

/** Every way of one service of a menu, whose row has room for one button. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ServiceWaysSheet(
    service: BusinessServiceRow,
    onPick: (ServiceWay) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier = Modifier.waysSheet(rememberScrollState()).testTag("serviceWays"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column {
                SheetTitle(service.name)
                Text(text = service.priceLabel, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
            }
            ServiceWaysList(service = service.name, ways = service.ways, onPick = onPick)
        }
    }
}

/** Where a service can be had without booking, and when it is open. Nothing is sent. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun WalkInSheet(
    visit: WalkInVisit,
    onDirections: () -> Unit,
    onCallNumber: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier = Modifier.waysSheet(rememberScrollState()).testTag("walkIn"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                SheetTitle("Walk in")
                Text(text = visit.service, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    text = "Come by while ${visit.business} is open. Nothing is booked or sent, so no place is held for you.",
                    color = PantopusColors.appTextSecondary,
                    fontSize = 13.sp,
                )
            }
            visit.places.forEach { place ->
                OtherLocationCards(location = place, onDirectionsTapped = onDirections, onCallNumber = onCallNumber)
            }
        }
    }
}

@Composable
private fun SheetTitle(text: String) {
    Text(
        text = text,
        color = PantopusColors.appText,
        fontSize = 18.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.semantics { heading() },
    )
}

private fun Modifier.waysSheet(scroll: ScrollState): Modifier =
    fillMaxWidth()
        .verticalScroll(scroll)
        .navigationBarsPadding()
        .padding(horizontal = Spacing.s4)
        .padding(bottom = Spacing.s5)
