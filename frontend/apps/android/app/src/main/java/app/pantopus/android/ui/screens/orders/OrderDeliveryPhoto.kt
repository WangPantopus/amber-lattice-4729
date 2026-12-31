@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.orders

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Build
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.security.SecureScreenEffect
import app.pantopus.android.data.api.models.orders.DeliveryPhotoDto
import app.pantopus.android.data.api.models.orders.DeliveryPlaceDto
import app.pantopus.android.data.api.models.orders.DeliveryProofDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.inbox.conversation.ChatLocationCard
import app.pantopus.android.ui.screens.inbox.conversation.ChatLocationMapDialog
import app.pantopus.android.ui.screens.inbox.conversation.hasPoint
import app.pantopus.android.ui.screens.shared.media.MediaViewerDialog
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.screens.shared.media.PostMediaKind
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.SubcomposeAsyncImage
import coil.compose.SubcomposeAsyncImageContent
import coil.request.CachePolicy
import coil.request.ImageRequest
import com.google.android.gms.maps.GoogleMapOptions
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.rememberCameraPositionState
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The photo an order was left at the door with, for its buyer and for the shop: when it was taken and what the server says of the place, and
 * on a tap the photo itself. Its link ends after ten minutes, so each opening asks for a new one, and nothing of it is kept. Only the buyer
 * sees where it was taken, on Pantopus's own map.
 */
@Composable
internal fun DeliveryPhotoRow(
    proof: DeliveryProofDto,
    tag: String,
    /** The shop's clock on the shop's ticket; null: the phone's. */
    timezone: String? = null,
    load: suspend () -> NetworkResult<DeliveryPhotoDto>,
) {
    var open by remember { mutableStateOf(false) }
    val taken = clockWords(proof.takenAt ?: proof.at, timezone)?.let { "${if (proof.isUpload) "Uploaded" else "Taken"} at $it" }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button, onClickLabel = "Open the photo") { open = true }
                .heightIn(min = 48.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.Camera, contentDescription = null, size = 20.dp, tint = commercePalette.accent)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Photo at the door", color = commercePalette.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(listOfNotNull(taken, proof.nearText).joinToString(" · "), color = commercePalette.textSecondary, fontSize = 13.sp)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = commercePalette.textSecondary)
    }
    if (open) DeliveryPhotoSheet(timezone, load) { open = false }
}

/** With its day; and for one that waited for a connection, whose clock said so and when it came. */
private fun wholeWords(
    proof: DeliveryProofDto,
    timezone: String?,
): List<String> {
    val zone = timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

    fun said(iso: String?) = commerceInstant(iso)?.atZone(zone)?.format(DAY_AND_CLOCK)
    val arrived = said(proof.at) ?: return emptyList()
    val taken = said(proof.takenAt)
    return when {
        proof.isUpload -> listOf("Uploaded $arrived")
        taken == null -> listOf("Taken $arrived")
        else -> listOf("Taken $taken, by the phone's clock", "It had no connection. Pantopus got it $arrived.")
    }
}

private val DAY_AND_CLOCK = DateTimeFormatter.ofPattern("EEEE, MMMM d 'at' h:mm a", Locale.US)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DeliveryPhotoSheet(
    timezone: String?,
    load: suspend () -> NetworkResult<DeliveryPhotoDto>,
    onClose: () -> Unit,
) {
    // A customer's door, and where it is.
    HiddenInRecents()
    var answer by remember { mutableStateOf<NetworkResult<DeliveryPhotoDto>?>(null) }
    var tries by remember { mutableIntStateOf(0) }
    LaunchedEffect(tries) {
        answer = null
        answer = load()
    }
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = commercePalette.background,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s6)
                    .testTag("orderDeliveryPhoto"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                "Photo at the door",
                color = commercePalette.text,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            when (val now = answer) {
                null -> Shimmer(width = 328.dp, height = 320.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                is NetworkResult.Success -> ShownPhoto(now.data, timezone)
                is NetworkResult.Failure -> {
                    CommerceBanner(
                        now.error.commerceProblem("The photo couldn't be shown. Try again.").message,
                        CommerceTone.Bad,
                        modifier = Modifier.testTag("orderDeliveryPhoto.problem").semantics { liveRegion = LiveRegionMode.Assertive },
                    )
                    CommerceButton(
                        "Try again",
                        { tries += 1 },
                        style = CommerceButtonStyle.Outline,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

@Composable
private fun ShownPhoto(
    photo: DeliveryPhotoDto,
    timezone: String?,
) {
    DeliveryPhotoImage(photo.photoUrl, "The photo of your order at the door", "orderDeliveryPhoto.image")
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        wholeWords(photo.proof, timezone).forEach { Text(it, color = commercePalette.text, fontSize = 15.sp, lineHeight = 21.sp) }
        photo.nearText?.let {
            Text(it, color = commercePalette.text, fontSize = 15.sp, modifier = Modifier.testTag("orderDeliveryPhoto.near"))
        }
    }
    photo.place?.let { Spot(it) }
}

/** A photo by a link that ends: in memory only, and large on a tap. */
@Composable
internal fun DeliveryPhotoImage(
    url: String,
    label: String,
    tag: String,
) {
    val context = LocalContext.current
    var large by remember { mutableStateOf(false) }
    val request =
        remember(url) {
            ImageRequest.Builder(context).data(url).diskCachePolicy(CachePolicy.DISABLED).crossfade(true).build()
        }
    SubcomposeAsyncImage(
        model = request,
        contentDescription = label,
        contentScale = ContentScale.Fit,
        success = { SubcomposeAsyncImageContent(Modifier.asPicture(painter.intrinsicSize.let { it.width / it.height }, most = 460.dp)) },
        loading = { Shimmer(width = 328.dp, height = 320.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) },
        error = {
            Text(
                "The photo couldn't be loaded. Close this and open it again.",
                color = commercePalette.textSecondary,
                fontSize = 14.sp,
                modifier = Modifier.padding(vertical = Spacing.s8),
            )
        },
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(max = 460.dp)
                .clickable(role = Role.Button, onClickLabel = "Open it large") { large = true }
                .testTag(tag),
    )
    if (large) {
        MediaViewerDialog(listOf(PostMediaItem(tag, PostMediaKind.Image, url)), startIndex = 0, onDismiss = { large = false })
    }
}

/** As wide as there is room or as tall as [most], in the middle, with its own corners round. */
internal fun Modifier.asPicture(
    ratio: Float,
    most: Dp,
): Modifier =
    fillMaxWidth()
        .wrapContentWidth()
        .heightIn(max = most)
        .aspectRatio(ratio.takeIf { it.isFinite() && it > 0f } ?: 1f)
        .clip(RoundedCornerShape(Radii.lg))

/** Where it was taken, and the large map on a tap. */
@Composable
private fun Spot(place: DeliveryPlaceDto) {
    val card = remember(place) { ChatLocationCard(place.latitude, place.longitude, "Where the photo of your order was taken") }
    if (!card.hasPoint) return
    var open by remember { mutableStateOf(false) }
    val options = remember { GoogleMapOptions().liteMode(true) }
    val camera =
        rememberCameraPositionState {
            position = CameraPosition.fromLatLngZoom(LatLng(place.latitude, place.longitude), SPOT_ZOOM)
        }
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(180.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .testTag("orderDeliveryPhoto.map"),
        contentAlignment = Alignment.Center,
    ) {
        GoogleMap(
            modifier = Modifier.fillMaxSize().clearAndSetSemantics {},
            cameraPositionState = camera,
            googleMapOptionsFactory = { options },
            uiSettings = remember { MapUiSettings(zoomControlsEnabled = false, mapToolbarEnabled = false) },
        )
        PantopusIconImage(icon = PantopusIcon.MapPin, contentDescription = null, size = 32.dp, tint = commercePalette.accent)
        // Over the still map, which would otherwise keep the tap to itself.
        Box(
            modifier =
                Modifier
                    .fillMaxSize()
                    .clickable(role = Role.Button, onClickLabel = "Open it large") { open = true }
                    .semantics { contentDescription = "Map of where the photo was taken" },
        )
    }
    Text("Only you see where it was taken. The shop doesn't.", color = commercePalette.textSecondary, fontSize = 13.sp)
    if (open) ChatLocationMapDialog(card) { open = false }
}

private const val SPOT_ZOOM = 16f

/**
 * The list of recent apps keeps no picture of this screen. What is their own stays theirs to take a picture of; a phone older than Android 13
 * can only forbid both.
 */
@Composable
internal fun HiddenInRecents() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return SecureScreenEffect()
    val activity = LocalContext.current.activity()
    DisposableEffect(activity) {
        // A sheet over the page that asked for it already: the last one to go takes it away.
        hiding += 1
        activity?.setRecentsScreenshotEnabled(false)
        onDispose {
            hiding -= 1
            if (hiding == 0) activity?.setRecentsScreenshotEnabled(true)
        }
    }
}

/** How many ask for it now, on the main thread alone. */
private var hiding = 0

private tailrec fun Context.activity(): Activity? =
    when (this) {
        is Activity -> this
        is ContextWrapper -> baseContext.activity()
        else -> null
    }
