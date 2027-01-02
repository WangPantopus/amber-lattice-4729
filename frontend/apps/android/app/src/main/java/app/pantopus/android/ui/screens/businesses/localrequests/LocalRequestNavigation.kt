package app.pantopus.android.ui.screens.businesses.localrequests

import android.net.Uri
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument

/** The two pages of a business's local requests. */
object LocalRequestPages {
    const val BUSINESS_KEY = "businessId"
    const val GIG_KEY = "gigId"
    const val SETTINGS = "businesses/{$BUSINESS_KEY}/local-requests"
    const val REQUEST = "businesses/{$BUSINESS_KEY}/local-requests/{$GIG_KEY}"

    fun settings(businessId: String): String = "businesses/${Uri.encode(businessId)}/local-requests"

    fun request(
        businessId: String,
        gigId: String,
    ): String = "${settings(businessId)}/${Uri.encode(gigId)}"
}

/** The app's own pages that these open. */
class LocalRequestExternalRoutes(
    val task: (gigId: String) -> String,
    val payouts: (businessId: String) -> String,
    val door: (businessId: String, door: LocalRequestDoor) -> String,
)

/** Registers both pages. Call inside the root `NavHost`. */
fun NavGraphBuilder.localRequestRoutes(
    nav: NavHostController,
    external: LocalRequestExternalRoutes,
) {
    composable(
        route = LocalRequestPages.SETTINGS,
        arguments = listOf(navArgument(LocalRequestPages.BUSINESS_KEY) { type = NavType.StringType }),
    ) { entry ->
        LocalRequestSettingsScreen(
            onBack = { nav.popBackStack() },
            onOpen = { nav.navigate(external.door(entry.businessId(), it)) },
        )
    }
    composable(
        route = LocalRequestPages.REQUEST,
        arguments =
            listOf(LocalRequestPages.BUSINESS_KEY, LocalRequestPages.GIG_KEY).map { navArgument(it) { type = NavType.StringType } },
    ) { entry ->
        LocalRequestScreen(
            onBack = { nav.popBackStack() },
            onOpenTask = { nav.navigate(external.task(it)) },
            onOpenPayouts = { nav.navigate(external.payouts(entry.businessId())) },
        )
    }
}

private fun NavBackStackEntry.businessId(): String = arguments?.getString(LocalRequestPages.BUSINESS_KEY).orEmpty()
