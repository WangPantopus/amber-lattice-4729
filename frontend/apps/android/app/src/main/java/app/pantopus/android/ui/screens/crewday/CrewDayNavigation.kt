package app.pantopus.android.ui.screens.crewday

import android.net.Uri
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import app.pantopus.android.data.api.models.crewday.CrewDayVia
import app.pantopus.android.data.ideas.AskWords
import app.pantopus.android.ui.screens.crewday.crew.CrewCalendarsScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDayBoardActions
import app.pantopus.android.ui.screens.crewday.crew.CrewDayBoardScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDayBoardSheet
import app.pantopus.android.ui.screens.crewday.crew.CrewDayBoardViewModel
import app.pantopus.android.ui.screens.crewday.crew.CrewDayCalendarScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDayCalendarViewModel
import app.pantopus.android.ui.screens.crewday.crew.CrewDayEditorScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDayEditorViewModel
import app.pantopus.android.ui.screens.crewday.crew.CrewDayGrowActions
import app.pantopus.android.ui.screens.crewday.crew.CrewDayGrowScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDayHomeScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDayHomeViewModel
import app.pantopus.android.ui.screens.crewday.crew.CrewDayPreviewScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDayReportScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDayResultsScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDayStatementScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewDaysTab
import app.pantopus.android.ui.screens.crewday.crew.CrewDaysTabActions
import app.pantopus.android.ui.screens.crewday.crew.CrewDaysTabViewModel
import app.pantopus.android.ui.screens.crewday.crew.CrewScheduleScreen
import app.pantopus.android.ui.screens.crewday.crew.CrewTeamsScreen
import app.pantopus.android.ui.screens.crewday.invite.AskCrew
import app.pantopus.android.ui.screens.crewday.invite.CrewDayInvitationActions
import app.pantopus.android.ui.screens.crewday.invite.CrewDayInvitationScreen
import app.pantopus.android.ui.screens.crewday.invite.CrewDayInvitationViewModel
import app.pantopus.android.ui.screens.crewday.mine.AskForCrewDayScreen
import app.pantopus.android.ui.screens.crewday.mine.AskForCrewDayViewModel
import app.pantopus.android.ui.screens.crewday.mine.CrewDayRequestScreen
import app.pantopus.android.ui.screens.crewday.mine.CrewDayRequestViewModel
import app.pantopus.android.ui.screens.crewday.mine.CrewDayReserveScreen
import app.pantopus.android.ui.screens.crewday.mine.CrewDayReserveViewModel
import app.pantopus.android.ui.screens.crewday.mine.MyCrewDaysActions
import app.pantopus.android.ui.screens.crewday.mine.MyCrewDaysScreen
import app.pantopus.android.ui.screens.crewday.visit.CrewDayVisitActions
import app.pantopus.android.ui.screens.crewday.visit.CrewDayVisitScreen
import app.pantopus.android.ui.screens.crewday.visit.CrewDayVisitViewModel

/** Crew Day's pages (docs/product/crew-day/README.md), a household's and the crew's. Kept out of `RootTabScreen`, as Plans' are. */
@Suppress("TooManyFunctions")
object CrewDayRoutes {
    private const val CODE = CrewDayInvitationViewModel.CODE_KEY
    private const val VIA = CrewDayInvitationViewModel.VIA_KEY
    private const val BOOKING = CrewDayVisitViewModel.BOOKING_ID_KEY
    private const val REVIEW = CrewDayVisitViewModel.REVIEW_KEY
    private const val CREW = AskForCrewDayViewModel.CREW_ID_KEY
    private const val CREW_NAME = AskForCrewDayViewModel.CREW_NAME_KEY
    private const val BUSINESS = CrewDaysTabViewModel.BUSINESS_ID_KEY
    private const val DAY = CrewDayBoardViewModel.DAY_ID_KEY
    private const val HOME = CrewDayHomeViewModel.HOME_ID_KEY
    private const val STEP = CrewDayHomeViewModel.STEP_KEY
    private const val REPEAT = CrewDayEditorViewModel.REPEAT_KEY
    private const val REQUEST = CrewDayEditorViewModel.REQUEST_KEY
    private const val FILL = CrewDayEditorViewModel.FILL_KEY
    private const val OFFER = CrewDayEditorViewModel.OFFER_KEY

    /** An invitation, by its share code. */
    const val INVITATION = "crew-day/{$CODE}?$VIA={$VIA}"

    /** One household's visit; `review` opens its reservation at once. */
    const val VISIT = "crew-days/visits/{$BOOKING}?$REVIEW={$REVIEW}"

    /** Your Crew Days. */
    const val MINE = "crew-days/mine"

    /** One request for a day, with the crews' offers. */
    const val REQUEST_PAGE = "crew-days/requests/{${CrewDayRequestViewModel.REQUEST_ID_KEY}}"
    private const val RESERVE_OFFER = CrewDayReserveViewModel.OFFER_KEY
    private const val RESERVE_HOME = CrewDayReserveViewModel.HOME
    const val RESERVE = "$REQUEST_PAGE/reserve?$RESERVE_OFFER={$RESERVE_OFFER}&$RESERVE_HOME={$RESERVE_HOME}"

    /** Ask one crew, or any, for a day. */
    const val ASK = "crew-days/ask?$CREW={$CREW}&$CREW_NAME={$CREW_NAME}"

    /** A business's Crew Days on a page of their own, for a team member whose Business Mode isn't open. */
    const val CREW_LIST = "businesses/{$BUSINESS}/crew-days"

    /** One day for its crew. */
    const val BOARD = "businesses/{$BUSINESS}/crew-days/d/{$DAY}"

    /** A day as homes will see it, before it opens. */
    const val PREVIEW = "businesses/{$BUSINESS}/crew-days/d/{$DAY}/preview"

    /** One home of a day; `step` opens one of its steps. */
    const val CREW_HOME = "businesses/{$BUSINESS}/crew-days/homes/{$HOME}?$STEP={$STEP}"

    /** The report of one home's finished work. */
    const val CREW_REPORT = "businesses/{$BUSINESS}/crew-days/homes/{$HOME}/report"

    /** A new day (blank, a repeat, for a street that asked, or what is left of a day), or a saved one to change. */
    const val EDITOR =
        "businesses/{$BUSINESS}/crew-days/edit?$DAY={$DAY}&$REPEAT={$REPEAT}&$REQUEST={$REQUEST}&$FILL={$FILL}" +
            "&$OFFER={$OFFER}"

    /** The homes chose this crew: it checks its calendar before anything opens. */
    const val CALENDAR = "businesses/{$BUSINESS}/crew-days/offers/{${CrewDayCalendarViewModel.OFFER_ID_KEY}}"

    /** How finished days went; `day` opens it on one of them. */
    const val RESULTS = "businesses/{$BUSINESS}/crew-days/results?$DAY={$DAY}"

    /** What can still be done for the coming days. */
    const val GROW = "businesses/{$BUSINESS}/crew-days/grow"

    /** The crew's teams, and each one's time. */
    const val TEAMS = "businesses/{$BUSINESS}/crew-days/teams"
    const val CALENDARS = "businesses/{$BUSINESS}/crew-days/calendars"
    const val SCHEDULE = "businesses/{$BUSINESS}/crew-days/schedule"

    /** Every dollar of one day, by home. */
    const val STATEMENT = "businesses/{$BUSINESS}/crew-days/d/{$DAY}/statement"

    /** [via]: from where; opened inside Pantopus it is a day nearby unless its page says otherwise. Null: a link that didn't say. */
    fun invitation(
        code: String,
        via: String? = CrewDayVia.NEARBY,
    ): String = "crew-day/${Uri.encode(code)}?$VIA=${CrewDayVia.known(via).orEmpty()}"

    fun visit(
        bookingId: String,
        review: Boolean = false,
    ): String = "crew-days/visits/${Uri.encode(bookingId)}?$REVIEW=$review"

    fun requestPage(requestId: String): String = "crew-days/requests/${Uri.encode(requestId)}"

    /** Reserving there before a crew has said yes; [offerId]: the offer it was opened from; [homeId]: whose reservation it is. */
    fun reserve(
        requestId: String,
        offerId: String?,
        homeId: String?,
    ): String =
        "${requestPage(requestId)}/reserve?$RESERVE_OFFER=${Uri.encode(offerId.orEmpty())}&$RESERVE_HOME=${Uri.encode(homeId.orEmpty())}"

    fun ask(
        crewId: String? = null,
        crewName: String? = null,
    ): String = "crew-days/ask?$CREW=${Uri.encode(crewId.orEmpty())}&$CREW_NAME=${Uri.encode(crewName.orEmpty())}"

    fun crewList(businessId: String): String = "businesses/${Uri.encode(businessId)}/crew-days"

    fun board(
        businessId: String,
        dayId: String,
    ): String = "businesses/${Uri.encode(businessId)}/crew-days/d/${Uri.encode(dayId)}"

    fun preview(
        businessId: String,
        dayId: String,
    ): String = board(businessId, dayId) + "/preview"

    fun results(
        businessId: String,
        dayId: String? = null,
    ): String = "businesses/${Uri.encode(businessId)}/crew-days/results?$DAY=${Uri.encode(dayId.orEmpty())}"

    fun grow(businessId: String): String = crewList(businessId) + "/grow"

    fun teams(businessId: String): String = crewList(businessId) + "/teams"

    fun calendars(businessId: String): String = crewList(businessId) + "/calendars"

    fun schedule(businessId: String): String = crewList(businessId) + "/schedule"

    fun statement(
        businessId: String,
        dayId: String,
    ): String = board(businessId, dayId) + "/statement"

    fun crewHome(
        businessId: String,
        homeId: String,
        step: String? = null,
    ): String = "businesses/${Uri.encode(businessId)}/crew-days/homes/${Uri.encode(homeId)}?$STEP=${Uri.encode(step.orEmpty())}"

    fun crewReport(
        businessId: String,
        homeId: String,
    ): String = "businesses/${Uri.encode(businessId)}/crew-days/homes/${Uri.encode(homeId)}/report"

    fun editor(
        businessId: String,
        dayId: String? = null,
        repeat: String? = null,
        request: String? = null,
        fill: Boolean = false,
        offer: Boolean = false,
    ): String =
        "businesses/${Uri.encode(businessId)}/crew-days/edit?$DAY=${Uri.encode(dayId.orEmpty())}&$REPEAT=${Uri.encode(repeat.orEmpty())}" +
            "&$REQUEST=${Uri.encode(request.orEmpty())}&$FILL=$fill&$OFFER=$offer"

    fun calendar(
        businessId: String,
        offerId: String,
    ): String = "businesses/${Uri.encode(businessId)}/crew-days/offers/${Uri.encode(offerId)}"

    internal fun words(vararg keys: String) =
        keys.map { key ->
            navArgument(key) {
                type = NavType.StringType
                defaultValue = ""
            }
        }

    internal fun flag(key: String) =
        navArgument(key) {
            type = NavType.BoolType
            defaultValue = false
        }
}

/** Where Crew Day hands off to the rest of the app (routes `RootTabScreen` owns). */
data class CrewDayExternalRoutes(
    /** The receipt: the invoice screen. */
    val openInvoice: (invoiceId: String) -> Unit,
    /** A business's own public page. */
    val openBusiness: (businessId: String) -> Unit,
    val openAddHome: () -> Unit,
    /** The business's page, to publish it. */
    val openPublish: (businessId: String) -> Unit,
    val openPayouts: (businessId: String) -> Unit,
    /** The crew's chat with words in the message box, not sent. */
    val askCrew: AskCrew? = null,
    /** Ask Pantopus about what the context names, with the words handed over ([AskWords]) in its box. */
    val askPantopus: AskPantopus? = null,
    /** The person's own profile, to change it. */
    val openEditProfile: (() -> Unit)? = null,
)

/**
 * Opens the page a link or a notification names. The same visit, day or invitation already on top stays as it is; another
 * one opens over it. (`launchSingleTop` would keep showing the first: it goes by the route, not by which visit it is.)
 */
private fun NavHostController.openFromLink(
    pattern: String,
    key: String,
    value: String,
    route: String,
) {
    val top = currentBackStackEntry
    if (top?.destination?.route == pattern && top.arguments?.getString(key).orEmpty() == value) return
    navigate(route)
}

/** [via]: what the link itself says about where it came from. */
fun NavHostController.openCrewDayInvitation(
    code: String,
    via: String? = null,
) = openFromLink(CrewDayRoutes.INVITATION, CrewDayInvitationViewModel.CODE_KEY, code, CrewDayRoutes.invitation(code, via))

fun NavHostController.openCrewDayVisit(bookingId: String) =
    openFromLink(CrewDayRoutes.VISIT, CrewDayVisitViewModel.BOOKING_ID_KEY, bookingId, CrewDayRoutes.visit(bookingId))

fun NavHostController.openAskForCrewDay(crewId: String?) =
    openFromLink(CrewDayRoutes.ASK, AskForCrewDayViewModel.CREW_ID_KEY, crewId.orEmpty(), CrewDayRoutes.ask(crewId))

private fun NavBackStackEntry?.shows(
    pattern: String,
    key: String,
    value: String,
): Boolean = this?.destination?.route == pattern && arguments?.getString(key) == value

/**
 * The crew's day and, when the notice is about one home, that home over it. [enterMode] opens Business Mode's Orders first,
 * which starts that tab over; so not when the day is already open here, where a report may be half written.
 */
fun NavHostController.openCrewDayBoard(
    businessId: String,
    dayId: String,
    homeId: String?,
    enterMode: () -> Unit,
) {
    val top = currentBackStackEntry
    val onDay = top.shows(CrewDayRoutes.BOARD, CrewDayBoardViewModel.DAY_ID_KEY, dayId)
    val onHome = homeId != null && top.shows(CrewDayRoutes.CREW_HOME, CrewDayHomeViewModel.HOME_ID_KEY, homeId)
    if (onHome || (onDay && homeId == null)) return
    val under = previousBackStackEntry.shows(CrewDayRoutes.BOARD, CrewDayBoardViewModel.DAY_ID_KEY, dayId)
    if (!onDay && !under) enterMode()
    if (!onDay && (!under || homeId == null)) navigate(CrewDayRoutes.board(businessId, dayId))
    homeId?.let { navigate(CrewDayRoutes.crewHome(businessId, it)) }
}

/** What the crew's list opens, in Business Mode's Orders tab and on its own page. */
fun crewDaysTabActions(
    nav: NavHostController,
    external: CrewDayExternalRoutes,
    onBack: () -> Unit,
) = CrewDaysTabActions(
    onBack = onBack,
    onOpenDay = { businessId, dayId -> nav.navigate(CrewDayRoutes.board(businessId, dayId)) },
    onCreate = { businessId, request, fill -> nav.navigate(CrewDayRoutes.editor(businessId, request = request, fill = fill)) },
    onPublish = external.openPublish,
    onPayouts = external.openPayouts,
    onReport = nav::openCrewDayReport,
    onOffer = { businessId, request -> nav.navigate(CrewDayRoutes.editor(businessId, request = request, offer = true)) },
    onCalendar = { businessId, offer -> nav.navigate(CrewDayRoutes.calendar(businessId, offer)) },
    onResults = { businessId -> nav.navigate(CrewDayRoutes.results(businessId)) },
    onGrow = { businessId -> nav.navigate(CrewDayRoutes.grow(businessId)) },
    onTeams = { businessId -> nav.navigate(CrewDayRoutes.teams(businessId)) },
    onCalendars = { businessId -> nav.navigate(CrewDayRoutes.calendars(businessId)) },
)

private fun NavHostController.openCrewDayReport(
    businessId: String,
    homeId: String,
) = navigate(CrewDayRoutes.crewReport(businessId, homeId)) { launchSingleTop = true }

/** Registers every Crew Day page. Call inside the root `NavHost`. */
fun NavGraphBuilder.crewDayRoutes(
    nav: NavHostController,
    external: CrewDayExternalRoutes,
) {
    householdPages(nav, external)
    crewPages(nav, external.askPantopus)
    crewLists(nav, external)
    moneyPages(nav)
}

private fun NavGraphBuilder.householdPages(
    nav: NavHostController,
    external: CrewDayExternalRoutes,
) {
    val back: () -> Unit = { nav.popBackStack() }
    composable(CrewDayRoutes.INVITATION, CrewDayRoutes.words(CrewDayInvitationViewModel.CODE_KEY, CrewDayInvitationViewModel.VIA_KEY)) {
        CrewDayInvitationScreen(
            CrewDayInvitationActions(
                onBack = back,
                onOpenVisit = { id, review -> nav.navigate(CrewDayRoutes.visit(id, review)) },
                onOpenDay = { businessId, dayId -> nav.navigate(CrewDayRoutes.board(businessId, dayId)) },
                onOpenBusiness = external.openBusiness,
                onAskCrew = external.askCrew,
                onAskPantopus = external.askPantopus,
            ),
        )
    }
    composable(
        CrewDayRoutes.VISIT,
        CrewDayRoutes.words(CrewDayVisitViewModel.BOOKING_ID_KEY) + CrewDayRoutes.flag(CrewDayVisitViewModel.REVIEW_KEY),
    ) { entry ->
        CrewDayVisitScreen(
            CrewDayVisitActions(
                onBack = back,
                onOpenInvoice = external.openInvoice,
                onOpenBusiness = external.openBusiness,
                onEditProfile = external.openEditProfile,
                onAskCrew = external.askCrew,
                onAskPantopus = external.askPantopus,
            ),
            review = entry.arguments?.getBoolean(CrewDayVisitViewModel.REVIEW_KEY) == true,
        )
    }
    composable(CrewDayRoutes.MINE) {
        MyCrewDaysScreen(
            MyCrewDaysActions(
                onBack = back,
                onOpenVisit = { nav.navigate(CrewDayRoutes.visit(it)) },
                onOpenInvitation = { code, via -> nav.navigate(CrewDayRoutes.invitation(code, via)) },
                onAsk = { nav.navigate(CrewDayRoutes.ask()) },
                onOpenRequest = { nav.navigate(CrewDayRoutes.requestPage(it)) },
                onReport = nav::openCrewDayReport,
            ),
        )
    }
    composable(CrewDayRoutes.REQUEST_PAGE, CrewDayRoutes.words(CrewDayRequestViewModel.REQUEST_ID_KEY)) {
        CrewDayRequestScreen(
            onBack = back,
            onOpenInvitation = { nav.navigate(CrewDayRoutes.invitation(it, CrewDayVia.REQUEST)) },
            onOpenVisit = { nav.navigate(CrewDayRoutes.visit(it)) },
            onReserve = { request, offer, home -> nav.navigate(CrewDayRoutes.reserve(request, offer, home)) },
            onAskPantopus = external.askPantopus,
        )
    }
    composable(
        CrewDayRoutes.RESERVE,
        CrewDayRoutes.words(CrewDayRequestViewModel.REQUEST_ID_KEY, CrewDayReserveViewModel.OFFER_KEY, CrewDayReserveViewModel.HOME),
    ) {
        CrewDayReserveScreen(onBack = back, onOpenVisit = { nav.navigate(CrewDayRoutes.visit(it)) })
    }
    composable(CrewDayRoutes.ASK, CrewDayRoutes.words(AskForCrewDayViewModel.CREW_ID_KEY, AskForCrewDayViewModel.CREW_NAME_KEY)) {
        AskForCrewDayScreen(
            onBack = back,
            // The request waits in Your Crew Days; Back from there skips the sent form.
            onSent = {
                nav.navigate(CrewDayRoutes.MINE) {
                    popUpTo(CrewDayRoutes.ASK) { inclusive = true }
                    launchSingleTop = true
                }
            },
            onAddHome = external.openAddHome,
        )
    }
}

@Suppress("LongMethod")
private fun NavGraphBuilder.crewPages(
    nav: NavHostController,
    askPantopus: AskPantopus?,
) {
    val back: () -> Unit = { nav.popBackStack() }
    val business = CrewDaysTabViewModel.BUSINESS_ID_KEY
    val day = CrewDayBoardViewModel.DAY_ID_KEY
    composable(CrewDayRoutes.BOARD, CrewDayRoutes.words(business, day)) { entry ->
        val businessId = entry.arguments?.getString(business).orEmpty()
        val dayId = entry.arguments?.getString(day).orEmpty()
        CrewDayBoardScreen(
            CrewDayBoardActions(
                onBack = back,
                onOpenHome = { homeId, step -> nav.navigate(CrewDayRoutes.crewHome(businessId, homeId, step)) },
                onReport = nav::openCrewDayReport,
                onEdit = { nav.navigate(CrewDayRoutes.editor(businessId, dayId = dayId)) },
                onRepeat = { nav.navigate(CrewDayRoutes.editor(businessId, repeat = dayId)) },
                onPreview = { nav.navigate(CrewDayRoutes.preview(businessId, dayId)) },
                onOpenInvitation = { nav.navigate(CrewDayRoutes.invitation(it)) },
                onStatement = { nav.navigate(CrewDayRoutes.statement(businessId, dayId)) },
                onAskPantopus = askPantopus,
            ),
            first = entry.openedFor(),
        )
    }
    composable(CrewDayRoutes.PREVIEW, CrewDayRoutes.words(business, day)) { entry ->
        val businessId = entry.arguments?.getString(business).orEmpty()
        val dayId = entry.arguments?.getString(day).orEmpty()
        CrewDayPreviewScreen(
            onBack = back,
            // The form is under it when it came from there; from the day's page it opens now.
            onKeepEditing = {
                if (!nav.popBackStack(
                        CrewDayRoutes.EDITOR,
                        inclusive = false,
                    )
                ) {
                    nav.navigate(CrewDayRoutes.editor(businessId, dayId = dayId))
                }
            },
            onOpened = { nav.openBoard(businessId, dayId) },
        )
    }
    composable(
        CrewDayRoutes.CREW_HOME,
        CrewDayRoutes.words(business, CrewDayHomeViewModel.HOME_ID_KEY, CrewDayHomeViewModel.STEP_KEY),
    ) { entry ->
        CrewDayHomeScreen(
            onBack = back,
            step = entry.arguments?.getString(CrewDayHomeViewModel.STEP_KEY)?.takeIf { it.isNotBlank() },
            onReport = nav::openCrewDayReport,
        )
    }
    composable(CrewDayRoutes.CREW_REPORT, CrewDayRoutes.words(business, CrewDayHomeViewModel.HOME_ID_KEY)) {
        CrewDayReportScreen(
            onBack = back,
            onRoute = { if (!nav.popBackStack(CrewDayRoutes.BOARD, inclusive = false)) nav.popBackStack() },
        )
    }
    composable(CrewDayRoutes.CALENDAR, CrewDayRoutes.words(business, CrewDayCalendarViewModel.OFFER_ID_KEY)) { entry ->
        val businessId = entry.arguments?.getString(business).orEmpty()
        CrewDayCalendarScreen(
            onBack = back,
            onOpened = { dayId ->
                nav.popBackStack()
                nav.navigate(CrewDayRoutes.board(businessId, dayId))
            },
        )
    }
    composable(
        CrewDayRoutes.EDITOR,
        CrewDayRoutes.words(business, day, CrewDayEditorViewModel.REPEAT_KEY, CrewDayEditorViewModel.REQUEST_KEY) +
            CrewDayRoutes.flag(CrewDayEditorViewModel.FILL_KEY) + CrewDayRoutes.flag(CrewDayEditorViewModel.OFFER_KEY),
    ) { entry ->
        val businessId = entry.arguments?.getString(business).orEmpty()
        CrewDayEditorScreen(
            onBack = back,
            onSaved = { dayId, preview ->
                if (preview) nav.navigate(CrewDayRoutes.preview(businessId, dayId)) else nav.openBoard(businessId, dayId)
            },
            onOffered = back,
        )
    }
}

/** Under this a day's page finds the sheet it was opened for. */
private const val OPENED_FOR = "crewDay.openedFor"

private fun NavBackStackEntry.openedFor(): CrewDayBoardSheet? =
    savedStateHandle.get<String>(OPENED_FOR)?.let { name -> CrewDayBoardSheet.entries.firstOrNull { it.name == name } }

/** All of a crew's days, and the coming ones with what can still be done for them, each step on the page that has it. */
private fun NavGraphBuilder.crewLists(
    nav: NavHostController,
    external: CrewDayExternalRoutes,
) {
    val business = CrewDaysTabViewModel.BUSINESS_ID_KEY
    composable(CrewDayRoutes.CREW_LIST, CrewDayRoutes.words(business)) {
        CrewDaysTab(crewDaysTabActions(nav, external, onBack = { nav.popBackStack() }))
    }
    composable(CrewDayRoutes.TEAMS, CrewDayRoutes.words(business)) { entry ->
        val businessId = entry.arguments?.getString(business).orEmpty()
        CrewTeamsScreen(
            onBack = { nav.popBackStack() },
            onOpenDay = { nav.navigate(CrewDayRoutes.board(businessId, it)) },
            onSchedule = { nav.navigate(CrewDayRoutes.schedule(businessId)) },
        )
    }
    composable(CrewDayRoutes.CALENDARS, CrewDayRoutes.words(business)) {
        CrewCalendarsScreen(onBack = { nav.popBackStack() })
    }
    composable(CrewDayRoutes.SCHEDULE, CrewDayRoutes.words(business)) { entry ->
        val businessId = entry.arguments?.getString(business).orEmpty()
        CrewScheduleScreen(
            onBack = { nav.popBackStack() },
            onOpenDay = { nav.navigate(CrewDayRoutes.board(businessId, it)) },
        )
    }
    composable(CrewDayRoutes.GROW, CrewDayRoutes.words(business)) { entry ->
        val businessId = entry.arguments?.getString(business).orEmpty()
        CrewDayGrowScreen(
            CrewDayGrowActions(
                onBack = { nav.popBackStack() },
                onOpenDay = { nav.navigate(CrewDayRoutes.board(businessId, it)) },
                onInvite = {
                    nav.navigate(CrewDayRoutes.board(businessId, it))
                    nav.currentBackStackEntry?.savedStateHandle?.set(OPENED_FOR, CrewDayBoardSheet.Past.name)
                },
                onEdit = { nav.navigate(CrewDayRoutes.editor(businessId, dayId = it)) },
            ),
        )
    }
}

/** For whoever may see the business's money; the server refuses anybody else. */
private fun NavGraphBuilder.moneyPages(nav: NavHostController) {
    val business = CrewDaysTabViewModel.BUSINESS_ID_KEY
    val day = CrewDayBoardViewModel.DAY_ID_KEY
    composable(CrewDayRoutes.RESULTS, CrewDayRoutes.words(business, day)) { entry ->
        val businessId = entry.arguments?.getString(business).orEmpty()
        CrewDayResultsScreen(
            onBack = { nav.popBackStack() },
            onStatement = { nav.navigate(CrewDayRoutes.statement(businessId, it)) },
        )
    }
    composable(CrewDayRoutes.STATEMENT, CrewDayRoutes.words(business, day)) { entry ->
        val businessId = entry.arguments?.getString(business).orEmpty()
        val dayId = entry.arguments?.getString(day).orEmpty()
        CrewDayStatementScreen(
            onBack = { nav.popBackStack() },
            onOpenHome = { nav.navigate(CrewDayRoutes.crewHome(businessId, it)) },
            onResults = { nav.navigate(CrewDayRoutes.results(businessId, dayId)) },
        )
    }
}

/** The day's page, back to it where it is already open, with the form and the preview it came through gone. */
private fun NavHostController.openBoard(
    businessId: String,
    dayId: String,
) {
    val board = CrewDayRoutes.board(businessId, dayId)
    if (popBackStack(board, inclusive = false)) return
    navigate(board) { popUpTo(CrewDayRoutes.EDITOR) { inclusive = true } }
}
