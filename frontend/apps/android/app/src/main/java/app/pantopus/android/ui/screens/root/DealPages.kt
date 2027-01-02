package app.pantopus.android.ui.screens.root

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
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
import app.pantopus.android.ui.screens.contentdetail.GigDealRoutes
import app.pantopus.android.ui.screens.deals.bid.BidFormScreen
import app.pantopus.android.ui.screens.deals.bid.BidFormViewModel
import app.pantopus.android.ui.screens.deals.bid.BidPurpose
import app.pantopus.android.ui.screens.deals.compare.AskForChangeScreen
import app.pantopus.android.ui.screens.deals.compare.BidPageScreen
import app.pantopus.android.ui.screens.deals.compare.BookingRoutes
import app.pantopus.android.ui.screens.deals.compare.CompareBidsScreen
import app.pantopus.android.ui.screens.deals.compare.CompareBidsViewModel
import app.pantopus.android.ui.screens.deals.compare.CompareRoutes
import app.pantopus.android.ui.screens.deals.handle.HandleItTaskSheet
import app.pantopus.android.ui.screens.deals.handle.HandleItViewModel
import app.pantopus.android.ui.screens.deals.items.GoalPage
import app.pantopus.android.ui.screens.deals.learning.RepeatRole
import app.pantopus.android.ui.screens.deals.recap.RecapScreen
import app.pantopus.android.ui.screens.deals.recap.RecapViewModel
import app.pantopus.android.ui.screens.deals.talk.TalkRoutes
import app.pantopus.android.ui.screens.deals.talk.TalkScreen
import app.pantopus.android.ui.screens.deals.talk.TalkViewModel
import app.pantopus.android.ui.screens.deals.verified.VerifyWays
import app.pantopus.android.ui.screens.deals.work.DealRoutes
import app.pantopus.android.ui.screens.deals.work.DealScreen
import app.pantopus.android.ui.screens.deals.work.DealViewModel
import app.pantopus.android.ui.screens.deals.work.FindWorkRoutes
import app.pantopus.android.ui.screens.deals.work.FindWorkScreen
import app.pantopus.android.ui.screens.deals.work.FindWorkViewModel
import app.pantopus.android.ui.screens.gigs.again.VisitPage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

/** The deal agent's pages (docs/product/deal-agent/02-pilot-contract.md, section 14), each with an address of its own. */
object DealPages {
    private const val GIG = CompareBidsViewModel.GIG_KEY
    private const val BID = CompareBidsViewModel.BID_KEY
    private const val TALK = TalkViewModel.TALK_KEY
    private const val DEAL = DealViewModel.DEAL_KEY
    private const val PURPOSE = BidFormViewModel.PURPOSE_KEY
    private const val REVIEW = DealViewModel.REVIEW_KEY
    private const val PERIOD = RecapViewModel.PERIOD_KEY
    private const val OF = RecapViewModel.OF_KEY

    const val COMPARE = "gigs/{$GIG}/bids"
    const val BID_PAGE = "gigs/{$GIG}/bids/{$BID}"
    const val ASK = "gigs/{$GIG}/bids/{$BID}/change"
    const val TALK_PAGE = "gigs/{$GIG}/talks/{$TALK}"
    private const val READ = BidFormViewModel.READ_KEY
    const val BID_FORM = "gigs/{$GIG}/bid?$PURPOSE={$PURPOSE}&$READ={$READ}"
    const val HANDLE_IT = "gigs/{$GIG}/handle-it"
    const val DEAL_PAGE = "deals/{$DEAL}?$REVIEW={$REVIEW}"
    private const val REPEAT = FindWorkViewModel.REPEAT_KEY
    const val FIND_WORK = "deals/find-work?$DEAL={$DEAL}&$REPEAT={$REPEAT}"
    const val RECAP = "taken-care-of/recap?$PERIOD={$PERIOD}&$OF={$OF}"

    /** Compare bids and what opens over it: all are left at once when somebody is hired. */
    internal val COMPARING = setOf(COMPARE, BID_PAGE, ASK, TALK_PAGE)

    fun compare(gigId: String) = "gigs/${Uri.encode(gigId)}/bids"

    fun bid(
        gigId: String,
        bidId: String,
    ) = "gigs/${Uri.encode(gigId)}/bids/${Uri.encode(bidId)}"

    fun ask(
        gigId: String,
        bidId: String,
    ) = bid(gigId, bidId) + "/change"

    fun talk(
        gigId: String,
        talkId: String,
    ) = "gigs/${Uri.encode(gigId)}/talks/${Uri.encode(talkId)}"

    fun bidForm(
        gigId: String,
        purpose: BidPurpose = BidPurpose.Bid,
        /** Of the task as the page shows it; none from a page that doesn't show it. */
        readKey: String? = null,
    ) = "gigs/${Uri.encode(gigId)}/bid?$PURPOSE=${purpose.wire}" + readKey?.let { "&$READ=${Uri.encode(it)}" }.orEmpty()

    fun handleIt(gigId: String) = "gigs/${Uri.encode(gigId)}/handle-it"

    fun deal(
        id: String,
        review: Boolean = false,
    ) = "deals/${Uri.encode(id)}?$REVIEW=$review"

    fun recap(
        period: String? = null,
        of: String? = null,
    ): String {
        val said = listOfNotNull(period?.let { "$PERIOD=${Uri.encode(it)}" }, of?.let { "$OF=${Uri.encode(it)}" })
        return "taken-care-of/recap" + if (said.isEmpty()) "" else said.joinToString("&", prefix = "?")
    }

    /** [repeats]: with "Repeat this" on. */
    fun findWork(
        dealId: String? = null,
        repeats: Boolean = false,
    ) = "deals/find-work?$REPEAT=$repeats" + dealId?.let { "&$DEAL=${Uri.encode(it)}" }.orEmpty()
}

@HiltViewModel
class DealGateViewModel
    @Inject
    constructor(
        private val switches: DealSwitches,
    ) : ViewModel() {
        val scopeOn: StateFlow<Boolean> = switches.scopeOn
        val dealsOn: StateFlow<Boolean> = switches.dealsOn

        val itemsOn: StateFlow<Boolean> = switches.itemsOn

        fun on(need: Need): StateFlow<Boolean> = switches.on(need)

        suspend fun checkAgain(need: Need): Boolean = switches.checkAgain(need)
    }

/**
 * A page of the deal agent stands only while its switch is on. Off as far as the phone knows, the switch is read once more
 * (it may have been turned on since), and then the page is left for [onOff].
 */
@Composable
internal fun WhileDealing(
    need: Need,
    /** Leaves this page by its own name: a sheet over it can be leaving at the same moment. */
    onOff: () -> Unit,
    gate: DealGateViewModel = hiltViewModel(),
    content: @Composable () -> Unit,
) {
    val on by gate.on(need).collectAsStateWithLifecycle()
    var asked by remember { mutableStateOf(false) }
    LaunchedEffect(on) {
        if (on) {
            asked = true
        } else if (asked || !gate.checkAgain(need)) {
            onOff()
        }
    }
    if (on) content()
}

/** On the page under the bid form: what it says once the form is closed. */
private const val SAID = "bidFormSaid"

private fun NavHostController.bookingRoutes() =
    BookingRoutes(
        onPermission = { dealId, gigId -> openOnce(HoldPages.permission(dealId, gigId)) },
        onHours = { dealId -> openOnce(HoldPages.hours(dealId)) },
        onReceipt = { bidId -> openOnce(HoldPages.receipt(bidId)) },
    )

/** From a page that waits for a verified home and identity, and back to it. */
internal fun NavHostController.verifyWays() =
    VerifyWays(
        onAddHome = { comesBack -> openOnce(addHomeRoute(comesBack)) },
        onVerifyHome = { homeId, method, address -> openPlaceVerify(method, homeId, address) },
        onHomeStatus = { homeId -> openOnce(homeStatusRoute(homeId)) },
        onEditName = { openOnce(editProfileRoute()) },
    )

/** The way from a task's own page to the deal agent's; null while `gig_scope` is off, and the page is as it was. */
@Composable
internal fun rememberGigDealRoutes(
    nav: NavHostController,
    gigId: String,
    gate: DealGateViewModel = hiltViewModel(),
): GigDealRoutes? {
    val scope by gate.scopeOn.collectAsStateWithLifecycle()
    val deals by gate.dealsOn.collectAsStateWithLifecycle()
    // The task's own page, whatever is over it.
    val page = LocalLifecycleOwner.current as? NavBackStackEntry
    return remember(nav, gigId, scope, deals, page) {
        if (!scope) {
            null
        } else {
            GigDealRoutes(
                bid = { purpose, readKey -> nav.openOnce(DealPages.bidForm(gigId, purpose, readKey)) },
                onCompare = { nav.openOnce(DealPages.compare(gigId)) },
                onAskForChange = { bidId -> nav.openOnce(DealPages.ask(gigId, bidId)) },
                onHandleIt = if (deals) ({ nav.openOnce(DealPages.handleIt(gigId)) }) else null,
                onTalk = { talkId -> nav.openOnce(DealPages.talk(gigId, talkId)) },
                onPayouts = { nav.openOnce(settingsPaymentsRoute()) },
                said = page?.savedStateHandle?.getStateFlow<String?>(SAID, null) ?: MutableStateFlow(null),
                onSaid = { page?.savedStateHandle?.set<String?>(SAID, null) },
                onReceipt = { bidId -> nav.openOnce(HoldPages.receipt(bidId)) },
            )
        }
    }
}

/** The way to the bid form from My bids, or null. */
@Composable
internal fun rememberBidFormOpener(
    nav: NavHostController,
    gate: DealGateViewModel = hiltViewModel(),
): ((gigId: String) -> Unit)? {
    val scope by gate.scopeOn.collectAsStateWithLifecycle()
    return if (scope) ({ gigId -> nav.openOnce(DealPages.bidForm(gigId)) }) else null
}

/** The way to "Find work for me" from the tasks' list, or null. */
@Composable
internal fun rememberFindWorkOpener(
    nav: NavHostController,
    gate: DealGateViewModel = hiltViewModel(),
): (() -> Unit)? {
    val deals by gate.dealsOn.collectAsStateWithLifecycle()
    return if (deals) ({ nav.openOnce(DealPages.findWork()) }) else null
}

/** The way back into a saved draft from the tasks' list, or null. */
@Composable
internal fun rememberDraftOpener(
    gate: DealGateViewModel = hiltViewModel(),
    onOpen: (draftId: String) -> Unit,
): ((draftId: String) -> Unit)? {
    val scope by gate.scopeOn.collectAsStateWithLifecycle()
    return onOpen.takeIf { scope }
}

private fun NavGraphBuilder.bidForm(nav: NavHostController) =
    composable(
        route = DealPages.BID_FORM,
        arguments =
            textArguments(BidFormViewModel.GIG_KEY) +
                navArgument(BidFormViewModel.PURPOSE_KEY) {
                    type = NavType.StringType
                    defaultValue = BidPurpose.Bid.wire
                } +
                navArgument(BidFormViewModel.READ_KEY) {
                    type = NavType.StringType
                    nullable = true
                    defaultValue = null
                },
    ) {
        val back: () -> Unit = { nav.popBackStack() }
        WhileDealing(Need.Scope, onOff = { nav.popBackStack(DealPages.BID_FORM, inclusive = true) }) {
            BidFormScreen(
                onBack = back,
                onSent = { said ->
                    nav.previousBackStackEntry?.savedStateHandle?.set(SAID, said)
                    back()
                },
                onOpenPayouts = { nav.openOnce(settingsPaymentsRoute()) },
            )
        }
    }

/** The page of a link of the deal agent's, or null for any other link. Its own gate leaves it when a switch is off. */
internal fun DeepLinkRouter.Destination.dealRoute(): String? =
    when (this) {
        is DeepLinkRouter.Destination.GigBids -> DealPages.compare(id)
        is DeepLinkRouter.Destination.GigBid -> DealPages.bid(id, bidId)
        is DeepLinkRouter.Destination.GigTalk -> DealPages.talk(id, talkId)
        is DeepLinkRouter.Destination.VisitRequest -> VisitPages.of(VisitPage.Request(id))
        is DeepLinkRouter.Destination.Deal -> DealPages.deal(id)
        DeepLinkRouter.Destination.FindWork -> DealPages.findWork()
        DeepLinkRouter.Destination.MemoryLearning -> LearningPages.LEARNING
        is DeepLinkRouter.Destination.MemoryPreference -> LearningPages.preference(id)
        DeepLinkRouter.Destination.PlanWeekend -> LearningPages.planWeekend()
        is DeepLinkRouter.Destination.RepeatThis -> RepeatRole.of(role)?.let(::repeatRoute)
        is DeepLinkRouter.Destination.HandleIt -> DealPages.handleIt(gigId)
        is DeepLinkRouter.Destination.DealRecap -> DealPages.recap(period, of)
        else -> null
    }

/** The task's own page in place of the comparison: the one underneath, or a new one. */
private fun NavHostController.toTask(gigId: String) {
    while (currentBackStackEntry?.destination?.route in DealPages.COMPARING) if (!popBackStack()) break
    val under = currentBackStackEntry
    val isTask = under?.destination?.route == gigDetailPattern() && under?.arguments?.getString(CompareBidsViewModel.GIG_KEY) == gigId
    if (!isTask) navigate(gigDetailRoute(gigId)) { launchSingleTop = true }
}

private fun NavBackStackEntry.text(key: String): String = arguments?.getString(key).orEmpty()

private fun textArguments(vararg keys: String) = keys.map { navArgument(it) { type = NavType.StringType } }

fun NavGraphBuilder.dealPages(nav: NavHostController) {
    comparePages(nav)
    itemPages(nav)
    talkPage(nav)
    handoverPage(nav)
    holdPages(nav)
    bidForm(nav)
    sheetOver(DealPages.HANDLE_IT, textArguments(HandleItViewModel.GIG_KEY)) { entry ->
        val close: () -> Unit = { nav.popBackStack(DealPages.HANDLE_IT, inclusive = true) }
        WhileDealing(Need.Deals, onOff = close) {
            HandleItTaskSheet(
                close,
                onTakenCareOf = { nav.openLink("pantopus://settings/rules") },
                onPreference = { nav.openOnce(LearningPages.preference(it)) },
                onRepeat = { terms, repeat ->
                    close()
                    nav.openRepeat(RepeatRole.Poster, terms, repeat)
                },
                onPermission = { nav.openOnce(HoldPages.permission(it, entry.text(HandleItViewModel.GIG_KEY))) },
            )
        }
    }
    composable(
        route = DealPages.DEAL_PAGE,
        arguments =
            textArguments(DealViewModel.DEAL_KEY) +
                navArgument(DealViewModel.REVIEW_KEY) {
                    type = NavType.BoolType
                    defaultValue = false
                },
    ) {
        val back: () -> Unit = { nav.popBackStack() }
        val routes =
            remember(nav) {
                DealRoutes(
                    onBack = back,
                    onOpenLink = nav::openLink,
                    onEditSearch = { id -> nav.openOnce(DealPages.findWork(id)) },
                    onEditInstructions = { gigId -> nav.openOnce(DealPages.handleIt(gigId)) },
                    verify = nav.verifyWays(),
                    onTalk = { gigId, talkId -> nav.openOnce(DealPages.talk(gigId, talkId)) },
                    onPayouts = { nav.openOnce(settingsPaymentsRoute()) },
                    onEditPlan = { id -> nav.openOnce(LearningPages.planWeekend(id)) },
                    booking = nav.bookingRoutes(),
                )
            }
        WhileDealing(Need.AnyDeal, onOff = { nav.popBackStack(DealPages.DEAL_PAGE, inclusive = true) }) {
            GoalPage(back, task = { DealScreen(routes) }, item = { ItemGoalPage(nav) }, repeats = { RepeatingPage(nav) })
        }
    }
    findWorkPage(nav)
    repeatForms(nav)
    recapPage(nav)
}

/** What was completed in a week or a month, for this person alone. */
private fun NavGraphBuilder.recapPage(nav: NavHostController) =
    composable(
        route = DealPages.RECAP,
        arguments =
            listOf(RecapViewModel.PERIOD_KEY, RecapViewModel.OF_KEY).map { key ->
                navArgument(key) {
                    type = NavType.StringType
                    nullable = true
                    defaultValue = null
                }
            },
    ) {
        WhileDealing(Need.AnyDeal, onOff = { nav.popBackStack(DealPages.RECAP, inclusive = true) }) {
            RecapScreen(onBack = { nav.popBackStack() }, onOpenLink = nav::openLink)
        }
    }

private fun NavGraphBuilder.findWorkPage(nav: NavHostController) {
    composable(
        route = DealPages.FIND_WORK,
        arguments =
            listOf(
                navArgument(FindWorkViewModel.DEAL_KEY) {
                    type = NavType.StringType
                    nullable = true
                    defaultValue = null
                },
                navArgument(FindWorkViewModel.REPEAT_KEY) {
                    type = NavType.BoolType
                    defaultValue = false
                },
            ),
    ) {
        val back: () -> Unit = { nav.popBackStack() }
        val routes =
            remember(nav) {
                FindWorkRoutes(
                    back,
                    onDeal = nav::toSearch,
                    verify = nav.verifyWays(),
                    onTakenCareOf = { nav.openLink("pantopus://settings/rules") },
                    onPayouts = { nav.openOnce(settingsPaymentsRoute()) },
                    onPreference = { nav.openOnce(LearningPages.preference(it)) },
                )
            }
        WhileDealing(Need.Deals, onOff = { nav.popBackStack(DealPages.FIND_WORK, inclusive = true) }) { FindWorkScreen(routes) }
    }
}

/** A search that was just turned on or changed: its own page in place of the form, and the one under it if it was there. */
private fun NavHostController.toSearch(dealId: String) {
    popBackStack(DealPages.FIND_WORK, inclusive = true)
    showDeal(dealId)
}

/** The page of a goal: the one that is there already, or its own. Another one's page underneath is not it. */
internal fun NavHostController.showDeal(dealId: String) {
    val under = currentBackStackEntry
    val isThere = under?.destination?.route == DealPages.DEAL_PAGE && under.arguments?.getString(DealViewModel.DEAL_KEY) == dealId
    if (!isThere) openOnce(DealPages.deal(dealId))
}

private fun NavGraphBuilder.comparePages(nav: NavHostController) {
    composable(DealPages.COMPARE, textArguments(CompareBidsViewModel.GIG_KEY)) { entry ->
        ComparePage(nav, entry) { CompareBidsScreen(it) }
    }
    composable(DealPages.BID_PAGE, textArguments(CompareBidsViewModel.GIG_KEY, CompareBidsViewModel.BID_KEY)) { entry ->
        ComparePage(nav, entry) { BidPageScreen(it) }
    }
    composable(DealPages.ASK, textArguments(CompareBidsViewModel.GIG_KEY, CompareBidsViewModel.BID_KEY)) { entry ->
        val gigId = entry.text(CompareBidsViewModel.GIG_KEY)
        WhileDealing(Need.Scope, onOff = { nav.toTask(gigId) }) { AskForChangeScreen(onBack = { nav.popBackStack() }) }
    }
}

/** Offers for discussion. Its own switch isn't asked for: one that is there can be read and ended with it off. */
private fun NavGraphBuilder.talkPage(nav: NavHostController) =
    composable(DealPages.TALK_PAGE, textArguments(TalkViewModel.GIG_KEY, TalkViewModel.TALK_KEY)) { entry ->
        val gigId = entry.text(TalkViewModel.GIG_KEY)
        val routes =
            remember(nav, gigId) {
                TalkRoutes(
                    onBack = { nav.popBackStack() },
                    onTask = { nav.toTask(gigId) },
                    onCompare = { nav.toCompare(gigId) },
                    onOpenLink = nav::openLink,
                    onProfile = { handle -> nav.openOnce(publicProfileRoute(Uri.encode(handle))) },
                    onDeal = { dealId -> nav.openOnce(DealPages.deal(dealId)) },
                    onPayouts = { nav.openOnce(settingsPaymentsRoute()) },
                )
            }
        WhileDealing(Need.Scope, onOff = routes.onTask) { TalkScreen(routes) }
    }

/** Compare bids in place of a discussion: the one underneath, or a new one. */
private fun NavHostController.toCompare(gigId: String) {
    popBackStack(DealPages.TALK_PAGE, inclusive = true)
    openOnce(DealPages.compare(gigId))
}

@Composable
private fun ComparePage(
    nav: NavHostController,
    entry: NavBackStackEntry,
    gate: DealGateViewModel = hiltViewModel(),
    page: @Composable (CompareRoutes) -> Unit,
) {
    val gigId = entry.text(CompareBidsViewModel.GIG_KEY)
    val deals by gate.dealsOn.collectAsStateWithLifecycle()
    val routes =
        remember(nav, gigId, deals) {
            CompareRoutes(
                onBack = { nav.popBackStack() },
                onTask = { nav.toTask(gigId) },
                onBid = { bidId -> nav.openOnce(DealPages.bid(gigId, bidId)) },
                onAskForChange = { bidId -> nav.openOnce(DealPages.ask(gigId, bidId)) },
                onProfile = { userId -> nav.openOnce(publicProfileRoute(userId)) },
                onTalk = { talkId -> nav.openOnce(DealPages.talk(gigId, talkId)) },
                onPayouts = { nav.openOnce(settingsPaymentsRoute()) },
                onHandleIt = if (deals) ({ nav.openOnce(DealPages.handleIt(gigId)) }) else null,
                booking = nav.bookingRoutes(),
            )
        }
    WhileDealing(Need.Scope, onOff = routes.onTask) { page(routes) }
}
