@file:Suppress("MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.inbox.conversation

import android.view.ViewGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import app.pantopus.android.core.routing.MapsPlace
import app.pantopus.android.core.routing.openInMapsApp
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.contentdetail.LocationMapPin
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusElevations
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import app.pantopus.android.ui.theme.pantopusShadow
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.MarkerComposable
import com.google.maps.android.compose.MarkerState
import com.google.maps.android.compose.rememberCameraPositionState
import kotlinx.coroutines.launch

private const val CLOSE_ZOOM = 16f

/**
 * The sender's app writes the numbers: ones that are no place on Earth show no map, and 0, 0 is a message without them.
 */
internal val ChatLocationCard.hasPoint: Boolean
    get() = latitude in -90.0..90.0 && longitude in -180.0..180.0 && !(latitude == 0.0 && longitude == 0.0)

/** Keeps the open location while the phone turns. */
internal val ShownLocationSaver =
    listSaver<ChatLocationCard?, Any>(
        save = { card -> card?.let { listOf(it.latitude, it.longitude, it.address) }.orEmpty() },
        restore = { kept ->
            if (kept.isEmpty()) null else ChatLocationCard(kept[0] as Double, kept[1] as Double, kept[2] as String)
        },
    )

/** A location someone sent in a chat, on Pantopus's own map. A maps app opens only from here, when asked for. */
@Composable
internal fun ChatLocationMapDialog(
    card: ChatLocationCard,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val point = remember(card) { LatLng(card.latitude, card.longitude) }
    val camera = rememberCameraPositionState { position = CameraPosition.fromLatLngZoom(point, CLOSE_ZOOM) }
    var cardHeight by remember { mutableStateOf(0.dp) }
    val density = LocalDensity.current
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        // The whole screen, no taller than its window (as MediaViewerDialog).
        SideEffect { window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT) }
        Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appSurface).testTag("chatLocationMap")) {
            GoogleMap(
                modifier = Modifier.fillMaxSize(),
                cameraPositionState = camera,
                uiSettings =
                    remember {
                        MapUiSettings(
                            compassEnabled = false,
                            mapToolbarEnabled = false,
                            myLocationButtonEnabled = false,
                            tiltGesturesEnabled = false,
                            zoomControlsEnabled = false,
                        )
                    },
                contentDescription = "Map of ${card.address}",
                // The place stays in the middle of what the card leaves in sight.
                contentPadding = PaddingValues(bottom = cardHeight),
            ) {
                MarkerComposable(
                    state = remember(point) { MarkerState(position = point) },
                    anchor = Offset(0.5f, 0.5f),
                ) { LocationMapPin(PantopusColors.primary600) }
            }
            RoundMapButton(PantopusIcon.X, "Close map", "chatLocationMapClose", Modifier.align(Alignment.TopStart), onDismiss)
            RoundMapButton(
                PantopusIcon.LocateFixed,
                "Center on the location",
                "chatLocationMapCenter",
                Modifier.align(Alignment.TopEnd),
            ) { scope.launch { camera.animate(CameraUpdateFactory.newLatLngZoom(point, CLOSE_ZOOM)) } }
            Column(
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .onSizeChanged { cardHeight = with(density) { it.height.toDp() } }
                        .systemBarsPadding()
                        .padding(Spacing.s4)
                        .widthIn(max = 480.dp)
                        .fillMaxWidth()
                        .pantopusShadow(PantopusElevations.md, RoundedCornerShape(Radii.xl))
                        .clip(RoundedCornerShape(Radii.xl))
                        .background(PantopusColors.appSurface)
                        .padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                Column {
                    Text("Location", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
                    Text(
                        text = card.address,
                        style = PantopusTextStyle.body,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.appText,
                        maxLines = 6,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                PrimaryButton(
                    title = "Open in a maps app",
                    onClick = {
                        context.openInMapsApp(MapsPlace.point(card.latitude, card.longitude, card.address, showsWay = false))
                    },
                    modifier = Modifier.fillMaxWidth().testTag("chatLocationMapOpenOutside"),
                )
            }
        }
    }
}

@Composable
private fun RoundMapButton(
    icon: PantopusIcon,
    label: String,
    testTag: String,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            modifier
                .systemBarsPadding()
                .padding(Spacing.s4)
                .size(48.dp)
                .clip(CircleShape)
                .background(PantopusColors.appSurface.copy(alpha = 0.94f))
                .border(1.dp, PantopusColors.appBorder.copy(alpha = 0.7f), CircleShape)
                .clickable(role = Role.Button, onClick = onClick)
                .testTag(testTag),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = label, size = 18.dp, tint = PantopusColors.appText)
    }
}
