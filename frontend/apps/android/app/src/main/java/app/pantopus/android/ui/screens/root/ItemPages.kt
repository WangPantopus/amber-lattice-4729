@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.root

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.pantopus.android.data.deals.DealSwitches.Need
import app.pantopus.android.ui.screens.contentdetail.ListingItemRoutes
import app.pantopus.android.ui.screens.deals.items.ItemOfferScreen
import app.pantopus.android.ui.screens.deals.items.ItemOfferViewModel
import app.pantopus.android.ui.screens.deals.items.ItemQuestionsScreen
import app.pantopus.android.ui.screens.deals.items.ItemQuestionsViewModel
import app.pantopus.android.ui.screens.deals.items.MyItemOfferRoutes
import app.pantopus.android.ui.screens.deals.items.MyItemOfferScreen
import app.pantopus.android.ui.screens.deals.items.OfferInboxRoutes
import app.pantopus.android.ui.screens.deals.items.OfferInboxScreen
import app.pantopus.android.ui.screens.deals.items.OfferInboxViewModel
import app.pantopus.android.ui.screens.deals.items.OfferPageScreen
import kotlinx.coroutines.flow.MutableStateFlow

/** The pages about an item for sale (docs/product/deal-agent/07-items-contract.md), each with an address of its own. */
object ItemPages {
    private const val LISTING = ItemOfferViewModel.LISTING_KEY
    private const val OFFER = OfferInboxViewModel.OFFER_KEY
    private const val QUESTION = ItemQuestionsViewModel.QUESTION_KEY

    /** The form for a buyer's offer. */
    const val OFFER_FORM = "listings/{$LISTING}/offer"

    /** The buyer's own offer. */
    const val MY_OFFER = "listings/{$LISTING}/my-offer"

    /** One offer, for the seller. The list of them is at the address it always had. */
    const val OFFER_PAGE = "listings/{$LISTING}/offers/{$OFFER}"
    const val QUESTIONS = "listings/{$LISTING}/ask?$QUESTION={$QUESTION}"

    fun offerForm(listingId: String) = "listings/${Uri.encode(listingId)}/offer"

    fun myOffer(listingId: String) = "listings/${Uri.encode(listingId)}/my-offer"

    fun offer(
        listingId: String,
        offerId: String,
    ) = "listings/${Uri.encode(listingId)}/offers/${Uri.encode(offerId)}"

    fun questions(
        listingId: String,
        key: String? = null,
    ) = "listings/${Uri.encode(listingId)}/ask" + key?.let { "?$QUESTION=${Uri.encode(it)}" }.orEmpty()
}

/** On the listing under the offer's form: what it says once the form is closed. */
private const val SAID = "itemOfferSaid"

/** The ways from a listing to what the deal agent adds to it. They are only used where the listing has an `item`. */
@Composable
internal fun rememberListingItemRoutes(nav: NavHostController): ListingItemRoutes {
    val page = LocalLifecycleOwner.current as? NavBackStackEntry
    return remember(nav, page) {
        ListingItemRoutes(
            onEditAt = { id, step -> nav.openOnce(editListingRoute(id, step.name)) },
            onOffer = { id -> nav.openOnce(ItemPages.offerForm(id)) },
            onMyOffer = { id -> nav.openOnce(ItemPages.myOffer(id)) },
            onQuestion = { id, key -> nav.openOnce(ItemPages.questions(id, key)) },
            said = page?.savedStateHandle?.getStateFlow<String?>(SAID, null) ?: MutableStateFlow(null),
            onSaid = { page?.savedStateHandle?.set<String?>(SAID, null) },
        )
    }
}

/** A seller's list of offers while `deal_items` is on, at the address it always had; [otherwise] is the list as it was. */
@Composable
internal fun OfferInboxOr(
    nav: NavHostController,
    listingId: String,
    title: String,
    gate: DealGateViewModel = hiltViewModel(),
    otherwise: @Composable () -> Unit,
) {
    val on by gate.itemsOn.collectAsStateWithLifecycle()
    if (on) OfferInboxScreen(rememberInboxRoutes(nav, listingId, title)) else otherwise()
}

@Composable
private fun rememberInboxRoutes(
    nav: NavHostController,
    listingId: String,
    title: String,
): OfferInboxRoutes =
    remember(nav, listingId, title) {
        OfferInboxRoutes(
            onBack = { nav.popBackStack() },
            onOffer = { offerId -> nav.openOnce(ItemPages.offer(listingId, offerId)) },
            onListing = { nav.toListing(listingId) },
            onMessage = { userId, name -> nav.openOnce(listingChatRoute(userId, name, listingId, title.ifEmpty { "Listing" })) },
            onProfile = { handle -> nav.openOnce(publicProfileRoute(Uri.encode(handle))) },
        )
    }

/** The listing: the one underneath, or a new one. */
private fun NavHostController.toListing(listingId: String) {
    val under = previousBackStackEntry
    val isListing =
        under?.destination?.route == listingDetailPattern() && under.arguments?.getString(ItemOfferViewModel.LISTING_KEY) == listingId
    if (isListing) popBackStack() else openOnce(listingDetailRoute(listingId))
}

internal fun NavGraphBuilder.itemPages(nav: NavHostController) {
    val back: () -> Unit = { nav.popBackStack() }
    composable(ItemPages.OFFER_FORM, listingArgument()) {
        WhileDealing(Need.Items, onOff = { nav.popBackStack(ItemPages.OFFER_FORM, inclusive = true) }) {
            ItemOfferScreen(
                onBack = back,
                onSent = { said ->
                    nav.previousBackStackEntry?.savedStateHandle?.set(SAID, said)
                    back()
                },
                onAddHome = { nav.openOnce(addHomeRoute()) },
            )
        }
    }
    composable(ItemPages.MY_OFFER, listingArgument()) { entry ->
        val listingId = entry.arguments?.getString(ItemOfferViewModel.LISTING_KEY).orEmpty()
        val routes =
            remember(nav, listingId) {
                MyItemOfferRoutes(
                    onListing = { nav.toListing(listingId) },
                    onMessage = { listing ->
                        listing.userId?.let { sellerId ->
                            val title = listing.title ?: "Listing"
                            nav.openOnce(listingChatRoute(sellerId, listing.creator?.resolvedDisplayName() ?: title, listingId, title))
                        }
                    },
                )
            }
        WhileDealing(Need.Items, onOff = { nav.popBackStack(ItemPages.MY_OFFER, inclusive = true) }) { MyItemOfferScreen(routes) }
    }
    composable(
        ItemPages.OFFER_PAGE,
        listingArgument() + navArgument(OfferInboxViewModel.OFFER_KEY) { type = NavType.StringType },
    ) { entry ->
        val listingId = entry.arguments?.getString(ItemOfferViewModel.LISTING_KEY).orEmpty()
        WhileDealing(Need.Items, onOff = { nav.popBackStack(ItemPages.OFFER_PAGE, inclusive = true) }) {
            OfferPageScreen(rememberInboxRoutes(nav, listingId, title = ""))
        }
    }
    composable(
        ItemPages.QUESTIONS,
        listingArgument() +
            navArgument(ItemQuestionsViewModel.QUESTION_KEY) {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            },
    ) { entry ->
        val listingId = entry.arguments?.getString(ItemOfferViewModel.LISTING_KEY).orEmpty()
        WhileDealing(Need.Items, onOff = { nav.popBackStack(ItemPages.QUESTIONS, inclusive = true) }) {
            ItemQuestionsScreen(onBack = back, onListing = { nav.toListing(listingId) })
        }
    }
}

private fun listingArgument() = listOf(navArgument(ItemOfferViewModel.LISTING_KEY) { type = NavType.StringType })
