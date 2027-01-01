@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.root

import android.net.Uri
import androidx.compose.runtime.remember
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.deals.DealSwitches.Need
import app.pantopus.android.ui.screens.deals.hold.HoldHoursScreen
import app.pantopus.android.ui.screens.deals.hold.HoldPermissionRoutes
import app.pantopus.android.ui.screens.deals.hold.HoldPermissionScreen
import app.pantopus.android.ui.screens.deals.hold.HoldPermissionViewModel
import app.pantopus.android.ui.screens.deals.hold.HoldReceiptScreen
import app.pantopus.android.ui.screens.deals.hold.HoldReceiptViewModel

/** One automatic hold for a search, and the receipt of what came of it. */
object HoldPages {
    private const val DEAL = HoldPermissionViewModel.DEAL_KEY
    private const val OFFER = HoldReceiptViewModel.OFFER_KEY

    private const val GIG = HoldPermissionViewModel.GIG_KEY

    const val PERMISSION = "deals/{$DEAL}/hold-permission?$GIG={$GIG}"
    const val HOURS = "deals/{$DEAL}/hold-permission/hours"
    const val RECEIPT = "hold-receipts/{$OFFER}"

    /** [gigId]: the task it is for, when it is for one. */
    fun permission(
        dealId: String,
        gigId: String? = null,
    ) = "deals/${Uri.encode(dealId)}/hold-permission" + gigId?.let { "?$GIG=${Uri.encode(it)}" }.orEmpty()

    fun hours(dealId: String) = "deals/${Uri.encode(dealId)}/hold-permission/hours"

    fun receipt(offerId: String) = "hold-receipts/${Uri.encode(offerId)}"
}

/**
 * For a thing and for a task, each without the other's switches. Without one of their own: what isn't there for somebody, the
 * server doesn't answer, and nothing leads here.
 */
internal fun NavGraphBuilder.holdPages(nav: NavHostController) {
    // What was reserved goes on to its end, and its receipt with it, also while the Marketplace is hidden.
    composable(HoldPages.RECEIPT, listOf(navArgument(HoldReceiptViewModel.OFFER_KEY) { type = NavType.StringType })) {
        HoldReceiptScreen(onBack = { nav.popBackStack(HoldPages.RECEIPT, inclusive = true) })
    }
    if (!LaunchFeatures.marketplace && !LaunchFeatures.openGigs) return
    composable(
        HoldPages.PERMISSION,
        listOf(
            navArgument(HoldPermissionViewModel.DEAL_KEY) { type = NavType.StringType },
            navArgument(HoldPermissionViewModel.GIG_KEY) {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            },
        ),
    ) {
        val routes =
            remember(nav) {
                HoldPermissionRoutes(
                    onBack = { nav.popBackStack(HoldPages.PERMISSION, inclusive = true) },
                    onEdit = { id -> nav.openOnce(ItemPages.findItem(id)) },
                    onInstructions = { gigId -> nav.openOnce(DealPages.handleIt(gigId)) },
                    onTask = { gigId -> nav.openOnce(editTaskRoute(gigId)) },
                    verify = nav.verifyWays(),
                    onAddCard = { nav.openOnce(settingsPaymentsRoute()) },
                    onHours = { id -> nav.openOnce(HoldPages.hours(id)) },
                )
            }
        WhileDealing(Need.AnyDeal, onOff = { nav.popBackStack(HoldPages.PERMISSION, inclusive = true) }) { HoldPermissionScreen(routes) }
    }
    composable(HoldPages.HOURS, listOf(navArgument(HoldPermissionViewModel.DEAL_KEY) { type = NavType.StringType })) {
        val onBack: () -> Unit = remember(nav) { { nav.popBackStack(HoldPages.HOURS, inclusive = true) } }
        WhileDealing(Need.AnyDeal, onOff = onBack) { HoldHoursScreen(onBack) }
    }
}
