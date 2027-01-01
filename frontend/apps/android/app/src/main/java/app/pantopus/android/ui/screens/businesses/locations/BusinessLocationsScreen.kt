@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.locations

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsScreen
import app.pantopus.android.ui.screens.shared.list_of_rows.TopBarAction
import app.pantopus.android.ui.theme.PantopusIcon

/** Locations & Hours: the business's locations, each opening its editor, and adding one. */
@Composable
fun BusinessLocationsScreen(
    onBack: () -> Unit = {},
    /** Opens a location's editor, or a new one ([NEW_LOCATION_ID]). */
    onOpenLocation: (locationId: String) -> Unit = {},
    viewModel: BusinessLocationsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()

    val canAdd by viewModel.canAdd.collectAsStateWithLifecycle()
    viewModel.onOpen = onOpenLocation

    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }

    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .testTag("businessLocations"),
    ) {
        ListOfRowsScreen(
            title = viewModel.title,
            state = state,
            onRefresh = viewModel::refresh,
            onEndReached = {},
            onBack = onBack,
            topBarAction =
                TopBarAction(
                    icon = PantopusIcon.Plus,
                    contentDescription = "Add a location",
                    onClick = { onOpenLocation(NEW_LOCATION_ID) },
                ).takeIf { canAdd },
        )
    }
}
