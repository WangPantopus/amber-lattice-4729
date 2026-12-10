package app.pantopus.android.ui.screens.feed.reinvented

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

/**
 * "See what's near me" (founder, 2026-11-30). A person with no Home whose phone hasn't shared its location opens Pulse
 * far out: the map settles where things are, and a thin list is followed by "Alive elsewhere · Explore" (the server's).
 * The phone's location is asked for only when they tap this chip, at the top of Around me's list. Allowed, the map
 * glides to where they are and the list follows it; refused, they are told where to turn it on. As on iPhone
 * (`ReinventedNearMeChip`).
 */
@Composable
internal fun ReinventedNearMeChip(onFound: (ReinventedPoint) -> Unit) {
    val model: ReinventedNearMeViewModel = hiltViewModel()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // Read again each time Pulse is back at the front: allowed meanwhile in Settings, the chip stayed in the list though
    // the map had already gone to the person.
    var resumes by remember { mutableIntStateOf(0) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { resumes += 1 }
    val allowed =
        remember(resumes) {
            listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any {
                ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
            }
        }
    val offered = remember(allowed) { !allowed && model.noHome() }
    var found by rememberSaveable { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf(false) }
    val locate: () -> Unit = {
        asking = true
        scope.launch {
            val here = model.locate()
            asking = false
            if (here != null) {
                found = true
                onFound(ReinventedPoint(here.latitude, here.longitude))
            }
        }
    }
    val launcher =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.any { it }) locate() else refused = true
        }
    if (refused) {
        AlertDialog(
            onDismissRequest = { refused = false },
            title = { Text("Location is off for Pantopus") },
            text = { Text("Turn on location for Pantopus in Settings to see what's around you.") },
            confirmButton = {
                TextButton(onClick = {
                    refused = false
                    context.startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)),
                    )
                }) { Text("Open Settings") }
            },
            dismissButton = { TextButton(onClick = { refused = false }) { Text("Not now") } },
        )
    }
    // Kept while it finds the phone, after the permission is given, so the tap is never left without an answer.
    if (found || (!offered && !asking)) return
    LocateChip(if (asking) "Finding where you are…" else "See what's near me", "reinventedPulse.nearMe", enabled = !asking) {
        launcher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
    }
}

/**
 * "Back to where I am" (founder, 2026-12-04). The list at full height keeps the part of the map the person left it on;
 * when that is away from their own place, this chip over the list takes the map and the list back there. As on
 * iPhone (`ReinventedOwnPlaceChip`).
 */
@Composable
internal fun ReinventedOwnPlaceChip(onClick: () -> Unit) {
    Box(Modifier.padding(bottom = Spacing.s2)) {
        LocateChip("Back to where I am", "reinventedPulse.ownPlace", enabled = true, onClick = onClick)
    }
}

/** The chip's look: the locate mark and its words on a tinted pill, in the middle of its row. */
@Composable
private fun LocateChip(
    words: String,
    tag: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Box(Modifier.fillMaxWidth().padding(horizontal = Spacing.s3), contentAlignment = Alignment.Center) {
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.primary50)
                    .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                    .testTag(tag),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.LocateFixed,
                contentDescription = null,
                size = Spacing.s4,
                strokeWidth = 2f,
                tint = PantopusColors.primary600,
            )
            Text(text = words, color = PantopusColors.primary600, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}
