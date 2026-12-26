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
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealSwitches.Need
import app.pantopus.android.ui.screens.contentdetail.ListingItemRoutes
import app.pantopus.android.ui.screens.deals.handover.HandoverOr
import app.pantopus.android.ui.screens.deals.items.FindItemRoutes
import app.pantopus.android.ui.screens.deals.items.FindItemScreen
import app.pantopus.android.ui.screens.deals.items.FindItemViewModel
import app.pantopus.android.ui.screens.deals.items.FindItemWords
import app.pantopus.android.ui.screens.deals.items.ItemGoalRoutes
import app.pantopus.android.ui.screens.deals.items.ItemGoalScreen
import app.pantopus.android.ui.screens.deals.items.ItemOfferScreen
import app.pantopus.android.ui.screens.deals.items.ItemOfferStart
import app.pantopus.android.ui.screens.deals.items.ItemOfferViewModel
import app.pantopus.android.ui.screens.deals.items.ItemQuestionsScreen
import app.pantopus.android.ui.screens.deals.items.ItemQuestionsViewModel
import app.pantopus.android.ui.screens.deals.items.ItemTalkRoutes
import app.pantopus.android.ui.screens.deals.items.ItemTalkScreen
import app.pantopus.android.ui.screens.deals.items.ItemTalkViewModel
import app.pantopus.android.ui.screens.deals.items.MyItemOfferRoutes
import app.pantopus.android.ui.screens.deals.items.MyItemOfferScreen
import app.pantopus.android.ui.screens.deals.items.OfferInboxRoutes
import app.pantopus.android.ui.screens.deals.items.OfferInboxScreen
import app.pantopus.android.ui.screens.deals.items.OfferInboxViewModel
import app.pantopus.android.ui.screens.deals.items.OfferPageScreen
import app.pantopus.android.ui.screens.deals.items.SellRoutes
import app.pantopus.android.ui.screens.deals.items.SellScreen
import kotlinx.coroutines.flow.MutableStateFlow

/** The pages about an item for sale (docs/product/deal-agent/07-items-contract.md), each with an address of its own. */
object ItemPages {
    private const val LISTING = ItemOfferViewModel.LISTING_KEY
    private const val OFFER = OfferInboxViewModel.OFFER_KEY
    private const val QUESTION = ItemQuestionsViewModel.QUESTION_KEY
    private const val DEAL = FindItemViewModel.DEAL_KEY
    private const val TALK_ID = ItemTalkViewModel.TALK_KEY
    private const val SEARCH = FindItemViewModel.SEARCH_KEY

    /** The form for a buyer's offer. */
    const val OFFER_FORM = "listings/{$LISTING}/offer"

    /** The buyer's own offer. */
    const val MY_OFFER = "listings/{$LISTING}/my-offer"

    /** One offer, for the seller. The list of them is at the address it always had. */
    const val OFFER_PAGE = "listings/{$LISTING}/offers/{$OFFER}"
    const val QUESTIONS = "listings/{$LISTING}/ask?$QUESTION={$QUESTION}"

    /** Offers for discussion between two people. */
    const val TALK = "listings/{$LISTING}/talks/{$TALK_ID}"

    /** "Sell with Pantopus", for an item that is posted. */
    const val SELL = "listings/{$LISTING}/sell"

    /** "Find it for me", or a search that is changed. */
    private const val REPEAT = FindItemViewModel.REPEAT_KEY
    const val FIND_ITEM = "deals/find-item?$DEAL={$DEAL}&$SEARCH={$SEARCH}&$REPEAT={$REPEAT}"

    fun offerForm(listingId: String) = "listings/${Uri.encode(listingId)}/offer"

    fun talk(
        listingId: String,
        talkId: String,
    ) = "listings/${Uri.encode(listingId)}/talks/${Uri.encode(talkId)}"

    fun sell(listingId: String) = "listings/${Uri.encode(listingId)}/sell"

    fun findItem(
        dealId: String? = null,
        searchId: String? = null,
        /** With "Repeat this" on. */
        repeats: Boolean = false,
    ): String {
        val said =
            listOfNotNull(
                dealId?.let { "$DEAL=${Uri.encode(it)}" },
                searchId?.let { "$SEARCH=${Uri.encode(it)}" },
                "$REPEAT=true".takeIf { repeats },
            )
        return "deals/find-item" + if (said.isEmpty()) "" else said.joinToString("&", prefix = "?")
    }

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

/** The page of a link about an item, or null for any other link. */
internal fun DeepLinkRouter.Destination.itemRoute(): String? =
    when (this) {
        // Without `deal_items` such a link opens the listing, as it always did.
        is DeepLinkRouter.Destination.ListingOffers ->
            if (DealSwitches.isItemsOn) offerId?.let { ItemPages.offer(id, it) } ?: listingOffersRoute(id) else listingDetailRoute(id)
        is DeepLinkRouter.Destination.ListingQuestions -> ItemPages.questions(id, key)
        is DeepLinkRouter.Destination.ListingTalk -> ItemPages.talk(id, talkId)
        DeepLinkRouter.Destination.FindItem -> ItemPages.findItem()
        is DeepLinkRouter.Destination.SellWith -> ItemPages.sell(listingId)
        else -> null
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
            onSell = { id -> nav.openOnce(ItemPages.sell(id)) },
            onDeal = { id -> nav.openOnce(DealPages.deal(id)) },
            onTalk = { id, talkId -> nav.openOnce(ItemPages.talk(id, talkId)) },
            onKept = { id, offerId -> nav.openOnce(HandoverPages.handover(id, offerId)) },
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
    if (on) OfferInboxScreen(rememberInboxRoutes(nav, listingId, title), sell = rememberSellRoutes(nav, listingId)) else otherwise()
}

@Composable
private fun rememberSellRoutes(
    nav: NavHostController,
    listingId: String,
): SellRoutes =
    remember(nav, listingId) {
        SellRoutes(onSell = { nav.openOnce(ItemPages.sell(listingId)) }, onDeal = { id -> nav.openOnce(DealPages.deal(id)) })
    }

/** The way to "Find it for me" from the Marketplace, with the words that stand there; null while it is off. */
@Composable
internal fun rememberFindItemOpener(
    nav: NavHostController,
    gate: DealGateViewModel = hiltViewModel(),
): ((query: String, category: String?) -> Unit)? {
    val on by gate.on(Need.ItemDeals).collectAsStateWithLifecycle()
    return if (!on) {
        null
    } else {
        { query, category ->
            FindItemWords.handOver(query, category)
            nav.openOnce(ItemPages.findItem())
        }
    }
}

/** The page of a goal about an item: what fits a search, or what Pantopus does for a sale. */
@Composable
internal fun ItemGoalPage(nav: NavHostController) {
    val routes =
        remember(nav) {
            ItemGoalRoutes(
                onBack = { nav.popBackStack() },
                onListing = { id -> nav.openOnce(listingDetailRoute(id)) },
                onOffers = { id -> nav.openOnce(listingOffersRoute(id)) },
                onOffer = { id, offerId -> nav.openOnce(ItemPages.offer(id, offerId)) },
                onReview = { id, terms ->
                    ItemOfferStart.handOver(id, terms)
                    nav.openOnce(ItemPages.offerForm(id))
                },
                onTalk = { id, talkId -> nav.openOnce(ItemPages.talk(id, talkId)) },
                onEditFind = { dealId -> nav.openOnce(ItemPages.findItem(dealId)) },
                onEditSell = { id -> nav.openOnce(ItemPages.sell(id)) },
                onFindAnother = { nav.openOnce(ItemPages.findItem()) },
                onRepeating = { nav.openOnce(DealPages.deal(it)) },
            )
        }
    ItemGoalScreen(routes)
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
            onTalk = { talkId -> nav.openOnce(ItemPages.talk(listingId, talkId)) },
        )
    }

/** The listing: the one underneath, or a new one. */
internal fun NavHostController.toListing(listingId: String) {
    val under = previousBackStackEntry
    val isListing =
        under?.destination?.route == listingDetailPattern() && under.arguments?.getString(ItemOfferViewModel.LISTING_KEY) == listingId
    if (isListing) popBackStack() else openOnce(listingDetailRoute(listingId))
}

/** It opens for its two people whatever the switches say: one that is there can be read and ended. */
private fun NavGraphBuilder.itemTalkPage(nav: NavHostController) =
    composable(ItemPages.TALK, listingArgument() + navArgument(ItemTalkViewModel.TALK_KEY) { type = NavType.StringType }) { entry ->
        val listingId = entry.arguments?.getString(ItemOfferViewModel.LISTING_KEY).orEmpty()
        val routes =
            remember(nav, listingId) {
                ItemTalkRoutes(
                    onBack = { nav.popBackStack() },
                    onListing = { nav.toListing(listingId) },
                    onOffers = { nav.openOnce(listingOffersRoute(listingId)) },
                    onProfile = { handle -> nav.openOnce(publicProfileRoute(Uri.encode(handle))) },
                    onDeal = { id -> nav.openOnce(DealPages.deal(id)) },
                )
            }
        ItemTalkScreen(routes)
    }

internal fun NavGraphBuilder.itemPages(nav: NavHostController) {
    goalForms(nav)
    itemTalkPage(nav)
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
        WhileDealing(Need.Items, onOff = { nav.popBackStack(ItemPages.MY_OFFER, inclusive = true) }) {
            HandoverOr(rememberHandoverRoutes(nav, listingId)) { looked -> MyItemOfferScreen(routes, looked) }
        }
    }
    composable(
        ItemPages.OFFER_PAGE,
        listingArgument() + navArgument(OfferInboxViewModel.OFFER_KEY) { type = NavType.StringType },
    ) { entry ->
        val listingId = entry.arguments?.getString(ItemOfferViewModel.LISTING_KEY).orEmpty()
        WhileDealing(Need.Items, onOff = { nav.popBackStack(ItemPages.OFFER_PAGE, inclusive = true) }) {
            HandoverOr(rememberHandoverRoutes(nav, listingId)) { OfferPageScreen(rememberInboxRoutes(nav, listingId, title = "")) }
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

/** Closes a form; the listing under it says what it did. */
private fun NavHostController.leaveSaying(words: String) {
    previousBackStackEntry?.savedStateHandle?.set(SAID, words)
    popBackStack()
}

private fun NavGraphBuilder.goalForms(nav: NavHostController) {
    composable(ItemPages.SELL, listingArgument()) {
        WhileDealing(Need.ItemDeals, onOff = { nav.popBackStack(ItemPages.SELL, inclusive = true) }) {
            SellScreen(
                onBack = { nav.popBackStack() },
                onDone = nav::leaveSaying,
                onTakenCareOf = { nav.openLink("pantopus://settings/rules") },
                onPreference = { nav.openOnce(LearningPages.preference(it)) },
            )
        }
    }
    val optional = { key: String ->
        navArgument(key) {
            type = NavType.StringType
            nullable = true
            defaultValue = null
        }
    }
    val repeats =
        navArgument(FindItemViewModel.REPEAT_KEY) {
            type = NavType.BoolType
            defaultValue = false
        }
    composable(ItemPages.FIND_ITEM, listOf(optional(FindItemViewModel.DEAL_KEY), optional(FindItemViewModel.SEARCH_KEY), repeats)) {
        val routes =
            remember(nav) {
                FindItemRoutes(
                    onBack = { nav.popBackStack() },
                    onDeal = { id ->
                        nav.popBackStack(ItemPages.FIND_ITEM, inclusive = true)
                        nav.showDeal(id)
                    },
                    onAddHome = { nav.openOnce(addHomeRoute()) },
                    onTakenCareOf = { nav.openLink("pantopus://settings/rules") },
                    onPreference = { nav.openOnce(LearningPages.preference(it)) },
                )
            }
        WhileDealing(Need.ItemDeals, onOff = { nav.popBackStack(ItemPages.FIND_ITEM, inclusive = true) }) { FindItemScreen(routes) }
    }
}

private fun listingArgument() = listOf(navArgument(ItemOfferViewModel.LISTING_KEY) { type = NavType.StringType })
