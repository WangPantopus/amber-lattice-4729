package app.pantopus.android.ui.screens.marketplace

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import app.pantopus.android.ui.screens.place.today.hasLocationPermission

/**
 * "Try again". Without an area and a home the Marketplace needs the phone's location: it asks for it once as the page opens,
 * as the iPhone does, and again from this button.
 */
@Composable
internal fun rememberMarketRetry(
    state: MarketplaceUiState,
    onRefresh: () -> Unit,
): () -> Unit {
    val context = LocalContext.current
    val question =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.any { it }) onRefresh()
        }
    val ask = { question.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }
    val needsLocation = (state as? MarketplaceUiState.Error)?.needsLocation == true
    var asked by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(needsLocation) {
        if (needsLocation && !asked && !hasLocationPermission(context)) {
            asked = true
            ask()
        }
    }
    return { if (needsLocation && !hasLocationPermission(context)) ask() else onRefresh() }
}
