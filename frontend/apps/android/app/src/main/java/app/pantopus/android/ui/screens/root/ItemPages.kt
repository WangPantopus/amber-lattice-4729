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
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealSwitches.Need
import app.pantopus.android.ui.screens.contentdetail.ListingItemRoutes
import app.pantopus.android.ui.screens.deals.items.ChangeFactsScreen
import app.pantopus.android.ui.screens.deals.items.FindItemRoutes
import app.pantopus.android.ui.screens.deals.items.FindItemScreen
import app.pantopus.android.ui.screens.deals.items.FindItemViewModel
import app.pantopus.android.ui.screens.deals.items.FindItemWords
import app.pantopus.android.ui.screens.deals.items.HandoverRoutes
import app.pantopus.android.ui.screens.deals.items.HandoverScreen
import app.pantopus.android.ui.screens.deals.items.HandoverViewModel
import app.pantopus.android.ui.screens.deals.items.HomeSearchRoutes
import app.pantopus.android.ui.screens.deals.items.HomeSearchScreen
import app.pantopus.android.ui.screens.deals.items.HomeSearchViewModel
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
import app.pantopus.android.ui.screens.deals.items.PrivateOfferSheet
import app.pantopus.android.ui.screens.deals.items.PrivateOfferViewModel
import app.pantopus.android.ui.screens.deals.items.PrivateThingRoutes
import app.pantopus.android.ui.screens.deals.items.SellRoutes
import app.pantopus.android.ui.screens.deals.items.SellScreen
import app.pantopus.android.ui.screens.deals.items.SellingRoutes
import app.pantopus.android.ui.screens.deals.items.SellingScreen
import app.pantopus.android.ui.screens.dispatch.goods.ItemOfferPrefill
import app.pantopus.android.ui.screens.dispatch.goods.ItemViewModel
import kotlinx.coroutines.flow.MutableStateFlow

/** The pages about an item for sale (docs/product/deal-agent/07-items-contract.md), each with an address of its own. */
@Suppress("TooManyFunctions") // one for each page
object ItemPages {
    private const val LISTING = ItemOfferViewModel.LISTING_KEY
    private const val THING = ItemViewModel.ITEM_ID_KEY
    private const val OFFER = OfferInboxViewModel.OFFER_KEY
    private const val QUESTION = ItemQuestionsViewModel.QUESTION_KEY
    private const val DEAL = FindItemViewModel.DEAL_KEY
    private const val TALK_ID = ItemTalkViewModel.TALK_KEY
    private const val SEARCH = FindItemViewModel.SEARCH_KEY
    private const val WATCH = FindItemViewModel.WATCH_KEY
    private const val HOME_SEARCH_ID = HomeSearchViewModel.ID_KEY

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
    const val FIND_ITEM = "deals/find-item?$DEAL={$DEAL}&$SEARCH={$SEARCH}&$WATCH={$WATCH}"

    /** A search somebody at home shared. */
    const val HOME_SEARCH = "home-searches/{$HOME_SEARCH_ID}"

    /** Handing over what is kept for a buyer: one page for both. */
    const val HANDOVER = "listings/{$LISTING}/handover/{$OFFER}"

    /** Everything this person sells, public and private together. */
    const val SELLING = "selling"

    /** A private match's own: one offer on it, what somebody asks, its facts and "Sell with Pantopus". */
    const val PRIVATE_OFFER = "dispatch-item/{$THING}/offers/{$OFFER}"
    const val PRIVATE_QUESTIONS = "dispatch-item/{$THING}/ask?$QUESTION={$QUESTION}"
    const val PRIVATE_FACTS = "dispatch-item/{$THING}/facts"
    const val PRIVATE_SELL = "dispatch-item/{$THING}/sell"

    fun privateOffer(
        id: String,
        offerId: String,
    ) = "dispatch-item/${Uri.encode(id)}/offers/${Uri.encode(offerId)}"

    fun privateQuestions(
        id: String,
        key: String,
    ) = "dispatch-item/${Uri.encode(id)}/ask?$QUESTION=${Uri.encode(key)}"

    fun privateFacts(id: String) = "dispatch-item/${Uri.encode(id)}/facts"

    fun privateSell(id: String) = "dispatch-item/${Uri.encode(id)}/sell"

    fun offerForm(listingId: String) = "listings/${Uri.encode(listingId)}/offer"

    fun talk(
        listingId: String,
        talkId: String,
    ) = "listings/${Uri.encode(listingId)}/talks/${Uri.encode(talkId)}"

    fun sell(listingId: String) = "listings/${Uri.encode(listingId)}/sell"

    fun findItem(
        dealId: String? = null,
        searchId: String? = null,
        watchId: String? = null,
    ): String {
        val said =
            listOf(DEAL to dealId, SEARCH to searchId, WATCH to watchId).mapNotNull { (key, id) -> id?.let { "$key=${Uri.encode(it)}" } }
        return "deals/find-item" + if (said.isEmpty()) "" else said.joinToString("&", prefix = "?")
    }

    fun handover(
        listingId: String,
        offerId: String,
    ) = "listings/${Uri.encode(listingId)}/handover/${Uri.encode(offerId)}"

    fun homeSearch(id: String) = "home-searches/${Uri.encode(id)}"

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
        is DeepLinkRouter.Destination.HomeSearch -> ItemPages.homeSearch(id)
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
            onHandover = { id, offerId -> nav.openOnce(ItemPages.handover(id, offerId)) },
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
                onPrivate = { id, start ->
                    start?.let { ItemOfferPrefill.handOver(id, it) }
                    nav.openOnce(privateItemRoute(id))
                },
                onOffers = { id -> nav.openOnce(listingOffersRoute(id)) },
                onOffer = { about, offerId ->
                    nav.openOnce(if (about.isPrivate) ItemPages.privateOffer(about.id, offerId) else ItemPages.offer(about.id, offerId))
                },
                onReview = { id, terms ->
                    ItemOfferStart.handOver(id, terms)
                    nav.openOnce(ItemPages.offerForm(id))
                },
                onTalk = { id, talkId -> nav.openOnce(ItemPages.talk(id, talkId)) },
                onEditFind = { dealId -> nav.openOnce(ItemPages.findItem(dealId)) },
                onEditSell = { about -> nav.openOnce(if (about.isPrivate) ItemPages.privateSell(about.id) else ItemPages.sell(about.id)) },
                onFindAnother = { nav.openOnce(ItemPages.findItem()) },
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
            onHandover = { offerId -> nav.openOnce(ItemPages.handover(listingId, offerId)) },
        )
    }

/** The listing: the one underneath, or a new one. */
private fun NavHostController.toListing(listingId: String) {
    val under = previousBackStackEntry
    val isListing =
        under?.destination?.route == listingDetailPattern() && under.arguments?.getString(ItemOfferViewModel.LISTING_KEY) == listingId
    if (isListing) popBackStack() else openOnce(listingDetailRoute(listingId))
}

/** It opens for its two people whatever the switches say: what is held can be confirmed and called off. */
private fun NavGraphBuilder.handoverPage(nav: NavHostController) =
    composable(ItemPages.HANDOVER, listingArgument() + navArgument(HandoverViewModel.OFFER_KEY) { type = NavType.StringType }) { entry ->
        val listingId = entry.arguments?.getString(ItemOfferViewModel.LISTING_KEY).orEmpty()
        val routes =
            remember(nav, listingId) {
                HandoverRoutes(
                    onBack = { nav.popBackStack() },
                    onListing = { nav.toListing(listingId) },
                    onMessage = { userId, name -> nav.openOnce(listingChatRoute(userId, name, listingId, "Listing")) },
                    onProfile = { handle -> nav.openOnce(publicProfileRoute(Uri.encode(handle))) },
                )
            }
        HandoverScreen(routes)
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

/** The ways from a private match's page to what the deal agent adds to it. */
@Composable
internal fun rememberPrivateThingRoutes(
    nav: NavHostController,
    id: String,
): PrivateThingRoutes =
    remember(nav, id) {
        PrivateThingRoutes(
            onQuestion = { key -> nav.openOnce(ItemPages.privateQuestions(id, key)) },
            onChangeFacts = { nav.openOnce(ItemPages.privateFacts(id)) },
            sell =
                SellRoutes(onSell = { nav.openOnce(ItemPages.privateSell(id)) }, onDeal = {
                        deal ->
                    nav.openOnce(DealPages.deal(deal))
                }),
        )
    }

/** The way to the one inbox; null while private matches are off. */
@Composable
internal fun rememberSellingOpener(
    nav: NavHostController,
    gate: DealGateViewModel = hiltViewModel(),
): (() -> Unit)? {
    val on by gate.on(Need.Private).collectAsStateWithLifecycle()
    return if (on) ({ nav.openOnce(ItemPages.SELLING) }) else null
}

/** The way from a quiet heads-up to a search with terms; null while either is off. */
@Composable
internal fun rememberHeadsUpHandler(
    nav: NavHostController,
    watchId: String,
    gate: DealGateViewModel = hiltViewModel(),
): (() -> Unit)? {
    val privates by gate.on(Need.Private).collectAsStateWithLifecycle()
    val deals by gate.on(Need.ItemDeals).collectAsStateWithLifecycle()
    return if (privates && deals) ({ nav.openOnce(ItemPages.findItem(watchId = watchId)) }) else null
}

/** A thing's own page, whichever kind it is. */
private fun NavHostController.openThing(about: ThingRefDto) =
    openOnce(if (about.isPrivate) privateItemRoute(about.id) else listingDetailRoute(about.id))

private fun NavGraphBuilder.privatePages(nav: NavHostController) {
    val back: () -> Unit = { nav.popBackStack() }
    val leave: (String) -> () -> Unit = { page -> { nav.popBackStack(page, inclusive = true) } }
    val thing = listOf(navArgument(ItemViewModel.ITEM_ID_KEY) { type = NavType.StringType })
    composable(ItemPages.SELLING) {
        val routes =
            remember(nav) {
                SellingRoutes(
                    onBack = back,
                    onThing = nav::openThing,
                    onOffer = { about, offerId ->
                        nav.openOnce(if (about.isPrivate) ItemPages.privateOffer(about.id, offerId) else ItemPages.offer(about.id, offerId))
                    },
                    onSellSomething = { nav.openOnce(composeListingRoute()) },
                )
            }
        WhileDealing(Need.Private, onOff = leave(ItemPages.SELLING)) { SellingScreen(routes) }
    }
    sheetOver(ItemPages.PRIVATE_OFFER, thing + navArgument(PrivateOfferViewModel.OFFER_KEY) { type = NavType.StringType }) {
        val close = leave(ItemPages.PRIVATE_OFFER)
        WhileDealing(Need.Private, onOff = close) {
            PrivateOfferSheet(
                onClose = close,
                onOpenThing = { id ->
                    close()
                    nav.openOnce(privateItemRoute(id))
                },
            )
        }
    }
    composable(
        ItemPages.PRIVATE_QUESTIONS,
        thing +
            navArgument(ItemQuestionsViewModel.QUESTION_KEY) {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            },
    ) {
        WhileDealing(Need.Private, onOff = leave(ItemPages.PRIVATE_QUESTIONS)) { ItemQuestionsScreen(onBack = back, onListing = back) }
    }
    composable(ItemPages.HOME_SEARCH, listOf(navArgument(HomeSearchViewModel.ID_KEY) { type = NavType.StringType })) {
        val routes = remember(nav) { HomeSearchRoutes(onBack = back, onThing = nav::openThing) }
        WhileDealing(Need.ItemDeals, onOff = leave(ItemPages.HOME_SEARCH)) { HomeSearchScreen(routes) }
    }
    composable(ItemPages.PRIVATE_FACTS, thing) {
        WhileDealing(Need.Private, onOff = leave(ItemPages.PRIVATE_FACTS)) { ChangeFactsScreen(onBack = back) }
    }
    composable(ItemPages.PRIVATE_SELL, thing) {
        WhileDealing(Need.Private, onOff = leave(ItemPages.PRIVATE_SELL)) {
            SellScreen(onBack = back, onDone = { back() }, onTakenCareOf = { nav.openLink("pantopus://settings/rules") })
        }
    }
}

internal fun NavGraphBuilder.itemPages(nav: NavHostController) {
    goalForms(nav)
    privatePages(nav)
    handoverPage(nav)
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
                    onHandover = { offerId -> nav.openOnce(ItemPages.handover(listingId, offerId)) },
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
    composable(
        ItemPages.FIND_ITEM,
        listOf(FindItemViewModel.DEAL_KEY, FindItemViewModel.SEARCH_KEY, FindItemViewModel.WATCH_KEY).map(optional),
    ) {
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
                    onHomeSearch = { id ->
                        nav.popBackStack(ItemPages.FIND_ITEM, inclusive = true)
                        nav.openOnce(ItemPages.homeSearch(id))
                    },
                )
            }
        WhileDealing(Need.ItemDeals, onOff = { nav.popBackStack(ItemPages.FIND_ITEM, inclusive = true) }) { FindItemScreen(routes) }
    }
}

private fun listingArgument() = listOf(navArgument(ItemOfferViewModel.LISTING_KEY) { type = NavType.StringType })
