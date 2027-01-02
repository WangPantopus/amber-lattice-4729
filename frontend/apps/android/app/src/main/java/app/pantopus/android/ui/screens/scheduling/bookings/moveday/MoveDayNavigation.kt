package app.pantopus.android.ui.screens.scheduling.bookings.moveday

import androidx.navigation.NamedNavArgument
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes

/** Registers "Move a day's visits". Call inside the root `NavHost`. */
fun NavGraphBuilder.moveDayRoute(
    nav: NavHostController,
    ownerArgs: List<NamedNavArgument>,
) {
    composable(route = SchedulingRoutes.MOVE_DAY, arguments = ownerArgs) {
        MoveDayScreen(onBack = { nav.popBackStack() }, onNavigate = { nav.navigate(it) })
    }
}
