package app.pantopus.android.ui.screens.root

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.ui.screens.deals.handover.HandoverRoutes
import app.pantopus.android.ui.screens.deals.handover.HandoverScreen
import app.pantopus.android.ui.screens.deals.handover.HandoverViewModel

/** An item that is kept for its buyer, and how it changes hands (09-commitment-contract.md, section 5): one page for both. */
object HandoverPages {
    private const val LISTING = HandoverViewModel.LISTING_KEY
    private const val OFFER = HandoverViewModel.OFFER_KEY

    const val HANDOVER = "listings/{$LISTING}/offers/{$OFFER}/handover"

    fun handover(
        listingId: String,
        offerId: String,
    ) = "listings/${Uri.encode(listingId)}/offers/${Uri.encode(offerId)}/handover"
}

/** The ways from a kept item's page. */
@Composable
internal fun rememberHandoverRoutes(
    nav: NavHostController,
    listingId: String,
    offerId: String,
): HandoverRoutes =
    remember(nav, listingId, offerId) {
        HandoverRoutes(
            onBack = { nav.popBackStack() },
            onListing = { nav.toListing(listingId) },
            onMessage = { userId, name, title -> nav.openOnce(listingChatRoute(userId, name, listingId, title.ifBlank { "Listing" })) },
            onReceipt = { nav.openOnce(HoldPages.receipt(offerId)) },
        )
    }

/** Without a switch of its own: what the server says is kept is there, and without `deal_reserve` it says nothing. */
internal fun NavGraphBuilder.handoverPage(nav: NavHostController) {
    if (!LaunchFeatures.marketplace) return
    composable(
        HandoverPages.HANDOVER,
        listOf(HandoverViewModel.LISTING_KEY, HandoverViewModel.OFFER_KEY).map { navArgument(it) { type = NavType.StringType } },
    ) { entry ->
        val said = { key: String -> entry.arguments?.getString(key).orEmpty() }
        HandoverScreen(rememberHandoverRoutes(nav, said(HandoverViewModel.LISTING_KEY), said(HandoverViewModel.OFFER_KEY)))
    }
}
