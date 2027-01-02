package app.pantopus.android.ui.screens.root

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NamedNavArgument
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.compose.dialog
import androidx.navigation.navArgument
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.ai.AITakingCareLineDto
import app.pantopus.android.ui.screens.autopilot.TellGroupSheet
import app.pantopus.android.ui.screens.autopilot.TellKeys
import app.pantopus.android.ui.screens.autopilot.ideas.IdeaRoutes
import app.pantopus.android.ui.screens.autopilot.week.YourWeekRoutes
import app.pantopus.android.ui.screens.autopilot.week.YourWeekScreen
import app.pantopus.android.ui.screens.away.AWAY_TRIP_KEY
import app.pantopus.android.ui.screens.away.AwayScreen
import app.pantopus.android.ui.screens.place.today.NeedsPlanWays
import app.pantopus.android.ui.screens.place.today.NeedsYouScreen
import app.pantopus.android.ui.screens.place.today.SimplerTodayRoutes
import app.pantopus.android.ui.screens.plans.PlansRoutes
import app.pantopus.android.ui.screens.settings.rules.CareEarlierScreen
import app.pantopus.android.ui.screens.settings.rules.CareThingScreen
import app.pantopus.android.ui.screens.settings.rules.RulesSettingsScreen
import app.pantopus.android.ui.screens.settings.rules.TakenCareRoutes
import app.pantopus.android.ui.screens.settings.rules.TakenCareScreen
import app.pantopus.android.ui.screens.settings.rules.TakenCareViewModel

/** The simpler Today's pages (`taken_care_of`, founder 2026-12-24) and how they open one another. */
object TakenCarePages {
    /** Settings → What Pantopus does for you, which grew into Taken care of. */
    const val LIST = "settings/rules"

    /** One thing on Taken care of, by its id there. */
    const val THING = "$LIST/thing/{${TakenCareViewModel.THING_KEY}}"

    fun thing(id: String): String = "$LIST/thing/${Uri.encode(id)}"

    /** What Pantopus did before today. */
    const val EARLIER = "$LIST/earlier"

    /** Everything that needs the person, behind Today's "2 more". */
    const val NEEDS_YOU = "today/needs-you"

    /** Your week (`your_week`), from its item in Needs you. */
    const val WEEK = "today/week"

    /** Home while you're away (`home_while_away`). Its name doesn't say that anybody is. */
    const val AT_HOME = "today/at-home?$AWAY_TRIP_KEY={$AWAY_TRIP_KEY}"

    fun atHome(tripId: String? = null): String = "today/at-home?$AWAY_TRIP_KEY=${tripId.orEmpty()}"

    /** "Tell the group", over whatever it was asked from. */
    const val TELL =
        "today/tell/{${TellKeys.PLAN}}/{${TellKeys.ABOUT}}?${TellKeys.REQUEST}={${TellKeys.REQUEST}}"

    fun tell(
        planId: String,
        about: String,
        requestId: String? = null,
    ): String = "today/tell/${Uri.encode(planId)}/${Uri.encode(about)}?${TellKeys.REQUEST}=${Uri.encode(requestId.orEmpty())}"
}

/** What the app's root needs of `taken_care_of`. Off, everything here says so, and the app is as it was. */
@Stable
class TakenCareHost internal constructor(
    onNow: State<Boolean>,
    private val takingCare: State<AITakingCareLineDto?>,
    private val awayNow: State<Boolean>,
    private val seeHome: () -> Unit,
    private val todayRoutes: SimplerTodayRoutes,
    internal val routes: TakenCareRoutes,
) {
    val on: Boolean by onNow

    /** The menu row's number; null leaves the row out. Never above zero while everything is paused. */
    val menuCount: Int? get() = if (on) takingCare.value?.takeUnless { it.paused }?.count ?: 0 else null

    /** Today's one Ask bar and one thing at a time; null: Today as it was. */
    val today: SimplerTodayRoutes? get() = todayRoutes.takeIf { on }

    /** The way to Home while you're away, under the travel dates; null while either switch is off. */
    val onSeeHome: (() -> Unit)? get() = seeHome.takeIf { on && awayNow.value }

    /** The simpler Today says it is offline itself, with the time its page is from. */
    fun saysOffline(route: String?): Boolean = on && route == PantopusRoute.Today.path
}

@Composable
fun rememberTakenCareHost(
    nav: NavHostController,
    menuOpen: Boolean,
): TakenCareHost {
    val gate: TakenCareGateViewModel = hiltViewModel()
    val on = gate.on.collectAsStateWithLifecycle()
    val takingCare = gate.takingCare.collectAsStateWithLifecycle()
    val away = gate.homeWhileAway.collectAsStateWithLifecycle()
    // One for as long as the app's root stands, so a new number doesn't make the navigation graph again.
    val host =
        remember(nav, gate) {
            val seeHome = { nav.openAway(null) }
            TakenCareHost(on, takingCare, away, seeHome, simplerTodayRoutes(nav), takenCareRoutes(nav))
        }
    LaunchedEffect(menuOpen, host.on) { if (menuOpen && host.on) gate.menuOpened() }
    if (host.on) EverythingPausedQuestion(gate)
    LetTheTableGoQuestion(gate)
    return host
}

/** The first visit, or a question that is open now: the notices and the tip cards on Today and Place wait. */
@Composable
internal fun rememberNoticesHeld(): Boolean {
    val visit = hiltViewModel<TakenCareGateViewModel>().firstVisit
    val holds by visit.holds.collectAsStateWithLifecycle()
    val open by OpenQuestions.open.collectAsStateWithLifecycle()
    LifecycleStartEffect(visit) {
        visit.cameBack()
        onStopOrDispose { visit.left() }
    }
    return holds || open > 0
}

internal fun NavHostController.openOnce(route: String) {
    // The same page for another task is a page of its own: kept, it would go on showing the first one.
    val same = currentBackStackEntry?.filledPath() == route.substringBefore('?')
    navigate(route) { launchSingleTop = same }
}

private val ARGUMENT = Regex("""\{(\w+)\}""")

/** The address an entry was opened with, without its options. */
@Suppress("DEPRECATION") // An argument of any type, only to compare it.
private fun NavBackStackEntry.filledPath(): String? =
    destination.route?.substringBefore('?')?.replace(ARGUMENT) { found ->
        Uri.encode(arguments?.get(found.groupValues[1])?.toString().orEmpty())
    }

/**
 * What a row or a button opens. A plan, a check-back's notice, a post and Settings' pages open over the page they were
 * tapped on, so Back returns there; the app's own way for these links, made for notifications, moves to another tab.
 */
internal fun NavHostController.openLink(link: String) {
    val to = DeepLinkRouter.resolveString(link)
    if (to is DeepLinkRouter.Destination.Table) return openTable(to.requestId)
    if (to is DeepLinkRouter.Destination.HomeWhileAway) return openAway(to.tripId)
    val route =
        when (to) {
            DeepLinkRouter.Destination.YourWeek -> TakenCarePages.WEEK
            else -> to.planRoute() ?: to.dealRoute() ?: takenCareLinkRoute(to) ?: listRoute(link)
        }
    if (route != null) openOnce(route) else DeepLinkRouter.handleOver(link)
}

/** The dates of another home open over the ones on show, so Back returns to them. */
internal fun NavHostController.openAway(tripId: String?) {
    val shown = currentBackStackEntry?.takeIf { it.destination.route == TakenCarePages.AT_HOME }
    val same = shown?.arguments?.getString(AWAY_TRIP_KEY).orEmpty() == tripId.orEmpty()
    navigate(TakenCarePages.atHome(tripId)) { launchSingleTop = shown != null && same }
}

/** The household's list of tasks, which has no link of its own anywhere else. */
private val HOME_TASKS = Regex("^(?:pantopus://|/)homes/([0-9a-fA-F-]{36})/tasks$")

private fun listRoute(link: String): String? =
    HOME_TASKS.find(link)?.let { homeTasksRoute(it.groupValues[1].lowercase()) }
        ?: PantopusRoute.messagesTab.path.takeIf { link == "pantopus://chat" }

/** A link of Home while you're away that this build opens. */
internal fun opensFromAway(link: String): Boolean = DeepLinkRouter.canRoute(link) || listRoute(link) != null

private fun DeepLinkRouter.Destination.planRoute(): String? =
    when (val plan = takeIf { DeepLinkRouter.plansEnabled() }) {
        is DeepLinkRouter.Destination.Plan -> PlansRoutes.plan(plan.id, invite = plan.invite, open = plan.open, spot = plan.spot)
        is DeepLinkRouter.Destination.PlanRequests -> PlansRoutes.requests(plan.id)
        is DeepLinkRouter.Destination.PlanGuests -> PlansRoutes.guests(plan.id)
        is DeepLinkRouter.Destination.PlanCheck -> PlansRoutes.check(plan.id)
        else -> null
    }

private fun takenCareRoutes(nav: NavHostController) =
    TakenCareRoutes(
        onBack = { nav.popBackStack() },
        onOpenThing = { id -> nav.openOnce(TakenCarePages.thing(id)) },
        onEarlier = { nav.openOnce(TakenCarePages.EARLIER) },
        onMemory = { nav.openOnce(settingsMemoryRoute()) },
        onAsk = { nav.navigate(askAboutTodayRoute()) },
        onOpenLink = nav::openLink,
        onTell = { tell -> nav.openOnce(TakenCarePages.tell(tell.planId, tell.about, tell.requestId)) },
        onReviewDeal = { id -> nav.openOnce(DealPages.deal(id, review = true)) },
    )

/** What a plan's buttons open from Needs you: the sheet that tells its group, and its own change screen, filled in. */
internal fun NavHostController.planWays() =
    NeedsPlanWays(
        onTell = { tell -> openOnce(TakenCarePages.tell(tell.planId, tell.about, tell.requestId)) },
        onChange = { id, startsAt, place -> openOnce(PlansRoutes.change(id, startsAt, place)) },
        onElsewhere = { openOnce(TablePages.ELSEWHERE) },
    )

private fun simplerTodayRoutes(nav: NavHostController) =
    SimplerTodayRoutes(
        onOpenNeeds = { nav.openOnce(TakenCarePages.NEEDS_YOU) },
        onOpenTakenCare = { nav.openOnce(TakenCarePages.LIST) },
        onOpenLink = nav::openLink,
        plan = nav.planWays(),
        ideas =
            IdeaRoutes(
                onOpenLink = nav::openLink,
                onStartPlan = { nav.openOnce(PlansRoutes.host()) },
                onAsk = { nav.navigate(askInOwnWordsRoute()) },
            ),
        starts = { TodayStartLinks(nav) },
    )

/** Taken care of at Settings' own address, the page about one thing, Earlier, and Needs you's list. */
fun NavGraphBuilder.takenCarePages(
    nav: NavHostController,
    host: TakenCareHost,
) {
    val back: () -> Unit = { nav.popBackStack() }
    composable(TakenCarePages.LIST) { TakenCareOrRules(host, nav, back) }
    composable(
        route = TakenCarePages.THING,
        arguments = listOf(navArgument(TakenCareViewModel.THING_KEY) { type = NavType.StringType }),
    ) { WhileOn(host, back) { CareThingScreen(host.routes) } }
    composable(TakenCarePages.EARLIER) { WhileOn(host, back) { CareEarlierScreen(host.routes) } }
    composable(TakenCarePages.NEEDS_YOU) {
        WhileOn(host, back) { NeedsYouScreen(onBack = back, onPickupDays = back, onOpenLink = nav::openLink, plan = nav.planWays()) }
    }
    sheetOver(
        route = TakenCarePages.TELL,
        arguments =
            listOf(
                navArgument(TellKeys.PLAN) { type = NavType.StringType },
                navArgument(TellKeys.ABOUT) { type = NavType.StringType },
                navArgument(TellKeys.REQUEST) {
                    type = NavType.StringType
                    defaultValue = ""
                },
            ),
    ) {
        TellGroupSheet(
            onClose = { nav.popBackStack(TakenCarePages.TELL, inclusive = true) },
            onChangePlan = { change ->
                nav.navigate(PlansRoutes.change(change.planId.orEmpty(), change.startsAt, change.place)) {
                    popUpTo(TakenCarePages.TELL) { inclusive = true }
                }
            },
        )
    }
    composable(
        route = TakenCarePages.AT_HOME,
        arguments =
            listOf(
                navArgument(AWAY_TRIP_KEY) {
                    type = NavType.StringType
                    defaultValue = ""
                },
            ),
    ) {
        val leave: () -> Unit = { nav.popBackStack(TakenCarePages.AT_HOME, inclusive = true) }
        WhileOn(host, leave) { AwayScreen(onBack = leave, onOpenLink = nav::openLink) }
    }
    composable(TakenCarePages.WEEK) {
        // By its own name: both switches can close it at the same moment, and the page under it stays.
        val leave: () -> Unit = { nav.popBackStack(TakenCarePages.WEEK, inclusive = true) }
        val routes = remember(nav) { YourWeekRoutes(leave, { nav.openOnce(TakenCarePages.LIST) }, nav::openLink) }
        WhileOn(host, leave) { YourWeekScreen(routes) }
    }
}

@Composable
private fun TakenCareOrRules(
    host: TakenCareHost,
    nav: NavHostController,
    onBack: () -> Unit,
) {
    val findItem = rememberFindItemOpener(nav)
    if (host.on) {
        TakenCareScreen(
            host.routes,
            onFindItem = findItem?.let { open -> { open("", null) } },
            onPlanWeekend = rememberPlanOpener(nav),
            onRepeat = rememberRepeatOpener(nav),
            onSelling = rememberSellingOpener(nav),
        )
    } else {
        RulesSettingsScreen(onBack = onBack)
    }
}

/** A page of the simpler Today closes when the switch goes off under it. */
@Composable
private fun WhileOn(
    host: TakenCareHost,
    onOff: () -> Unit,
    content: @Composable () -> Unit,
) {
    LaunchedEffect(host.on) { if (!host.on) onOff() }
    if (host.on) content()
}

/** A sheet with an address of its own: over the page it was opened from, which stays drawn under it. */
internal fun NavGraphBuilder.sheetOver(
    route: String,
    arguments: List<NamedNavArgument>,
    content: @Composable (NavBackStackEntry) -> Unit,
) = dialog(
    route = route,
    arguments = arguments,
    dialogProperties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
) { entry ->
    // The sheet darkens the page itself: this window under it adds nothing.
    val window = (LocalView.current.parent as? DialogWindowProvider)?.window
    SideEffect { window?.setDimAmount(0f) }
    content(entry)
}
