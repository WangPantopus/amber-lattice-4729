@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.businesses.orders

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import app.pantopus.android.core.security.SecureScreenEffect
import app.pantopus.android.data.posts.PostCameraPhotos
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.io.File

/** Why no photo was taken. */
internal enum class NoCamera { NotAllowed, NoneHere }

/** Opens the phone's camera, never its photos, and asks to use it first where the person hasn't said yes. */
@Composable
internal fun rememberDoorCamera(
    onTaken: (File) -> Unit,
    onNone: (NoCamera) -> Unit,
): () -> Unit {
    val context = LocalContext.current
    // Kept through the app being closed behind the camera. What the app leaves in this folder goes at sign-out and at a later launch.
    var waiting by rememberSaveable { mutableStateOf<String?>(null) }
    val camera =
        rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
            waiting?.let(::File)?.let { if (taken && it.exists()) onTaken(it) else it.delete() }
            waiting = null
        }

    fun open() {
        val file = PostCameraPhotos.newFile(context.cacheDir)
        waiting = file.path
        try {
            camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file))
        } catch (_: ActivityNotFoundException) {
            file.delete()
            waiting = null
            onNone(NoCamera.NoneHere)
        }
    }
    val ask =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) open() else onNone(NoCamera.NotAllowed) }
    return {
        val allowed = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (allowed) open() else ask.launch(Manifest.permission.CAMERA)
    }
}

/** Without a camera nobody can say that it was left at the door: why, and where to allow it. */
@Composable
internal fun NoCameraSheet(
    why: NoCamera,
    seals: Boolean,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    val purpose = if (seals) "take a photo of what is packed" else "say that it was left at the door"
    OrdersSheetFrame(
        title = "A photo is needed",
        text =
            when (why) {
                NoCamera.NotAllowed -> "Pantopus can't use the camera. Allow it in Settings to $purpose."
                NoCamera.NoneHere -> "This device has no camera. Use a phone to $purpose."
            },
        onDismiss = onClose,
        tag = if (seals) "sealPhoto.noCamera" else "doorPhoto.noCamera",
    ) {
        if (why == NoCamera.NotAllowed) {
            CommerceButton("Open Settings", { context.openAppSettings() }, modifier = Modifier.fillMaxWidth())
        }
        CommerceButton("Close", onClose, style = CommerceButtonStyle.Outline, modifier = Modifier.fillMaxWidth())
    }
}

private fun Context.openAppSettings() {
    runCatching { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) }
}

/** The photo just taken: where it was taken on a tap, then the order is marked as delivered. */
@Composable
internal fun DoorPhotoSheet(
    door: DoorPhoto,
    viewModel: BusinessOrderDeliveryViewModel,
) {
    // Neither a screenshot nor the list of recent apps keeps a picture of a customer's door.
    SecureScreenEffect()
    val customer = door.shot.customer
    val picture = remember(door.takenAt) { BitmapFactory.decodeByteArray(door.jpeg, 0, door.jpeg.size)?.asImageBitmap() }
    val reading = door.spot == DoorSpot.Reading
    OrdersSheetFrame(
        title = "Left at the door",
        text = "$customer gets the photo with the time. $customer sees where it was taken only if you share it.",
        onDismiss = viewModel::closeDoor,
        tag = "doorPhoto",
        error = door.problem,
        busy = door.saving,
    ) {
        picture?.let {
            Image(
                bitmap = it,
                contentDescription = "Your photo of the order at the door",
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxWidth().heightIn(max = 360.dp).clip(RoundedCornerShape(Radii.lg)),
            )
        }
        door.shot.toCheck?.let { SealAtDoor(it, door, viewModel::saySeal) }
        Spot(door.spot, viewModel)
        CommerceButton(
            title = "Mark as delivered",
            onClick = viewModel::markAtDoor,
            loading = door.saving,
            enabled = !reading && (door.shot.toCheck == null || door.seal != null),
            minHeight = 54.dp,
            modifier = Modifier.fillMaxWidth().testTag("doorPhoto.send"),
        )
        CommerceButton(
            title = "Take it again",
            onClick = viewModel::again,
            style = CommerceButtonStyle.Outline,
            enabled = !reading && !door.saving,
            modifier = Modifier.fillMaxWidth().testTag("doorPhoto.again"),
        )
    }
}

@Composable
private fun Spot(
    spot: DoorSpot,
    viewModel: BusinessOrderDeliveryViewModel,
) {
    val ask =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { answers ->
            viewModel.shareSpot(allowed = answers.values.any { it })
        }
    when (spot) {
        DoorSpot.NotAsked, DoorSpot.Reading -> {
            CommerceButton(
                title = "Share where it was taken",
                icon = PantopusIcon.MapPin,
                // Where it is allowed already, the phone answers at once and asks nothing.
                onClick = { ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) },
                style = CommerceButtonStyle.Outline,
                loading = spot == DoorSpot.Reading,
                modifier = Modifier.fillMaxWidth().testTag("doorPhoto.share"),
            )
            Text(
                "For this photo alone. Your shop sees only how far it is from the address.",
                color = commercePalette.textSecondary,
                fontSize = 13.5.sp,
                lineHeight = 19.sp,
            )
        }
        is DoorSpot.Shared ->
            Row(
                modifier = Modifier.fillMaxWidth().testTag("doorPhoto.shared").semantics { liveRegion = LiveRegionMode.Polite },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(icon = PantopusIcon.MapPin, contentDescription = null, size = 18.dp, tint = commercePalette.accent)
                Text(
                    "Place shared",
                    color = commercePalette.text,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                CommerceButton(
                    title = "Take it off",
                    onClick = viewModel::unshareSpot,
                    style = CommerceButtonStyle.Outline,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("doorPhoto.unshare"),
                )
            }
        is DoorSpot.Failed ->
            Text(
                spot.why,
                color = commercePalette.textSecondary,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                modifier = Modifier.testTag("doorPhoto.notShared").semantics { liveRegion = LiveRegionMode.Polite },
            )
    }
}

/** On the ticket: the photo isn't with the server yet, so the order isn't delivered yet, or why it can't be used. */
@Composable
internal fun WaitingDoorPhoto(actions: TicketDeliveryActions) {
    val photo = actions.photo ?: return
    val number = photo.orderNumber
    when {
        photo.said != null ->
            CommerceBanner(
                photo.said.orEmpty(),
                CommerceTone.Bad,
                title = "$number isn't marked as delivered",
                modifier =
                    Modifier
                        .testTag("businessOrders.delivery.photoRefused")
                        .semantics { liveRegion = LiveRegionMode.Assertive },
            )
        actions.sendingPhoto ->
            CommerceBanner(
                "Then $number is delivered.",
                CommerceTone.Business,
                title = "Sending your photo…",
                modifier = Modifier.testTag("businessOrders.delivery.photoWaits"),
            )
        else -> {
            CommerceBanner(
                "Your photo waits on this phone and goes by itself while Pantopus is open. Your customer isn't told until then.",
                CommerceTone.Wait,
                title = "$number isn't marked as delivered yet",
                modifier = Modifier.testTag("businessOrders.delivery.photoWaits").semantics { liveRegion = LiveRegionMode.Polite },
            )
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CommerceButton(
                    "Send it now",
                    actions.sendPhoto,
                    style = CommerceButtonStyle.Outline,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("businessOrders.delivery.photoSend"),
                )
                CommerceButton(
                    "Don't use this photo",
                    actions.dropPhoto,
                    style = CommerceButtonStyle.Outline,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("businessOrders.delivery.photoDrop"),
                )
            }
        }
    }
}
