@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.compare

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.AutomaticBookingDto
import app.pantopus.android.data.api.models.deals.BookedBidDto
import app.pantopus.android.data.api.models.deals.CompareBidsResponse
import app.pantopus.android.data.api.models.deals.ComparedBidDto
import app.pantopus.android.data.api.models.deals.ComparedPersonDto
import app.pantopus.android.data.api.models.deals.DealCardDto
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFace
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.ResultCard
import app.pantopus.android.ui.screens.deals.ResultRow
import app.pantopus.android.ui.screens.deals.hold.HoursEnded
import app.pantopus.android.ui.screens.deals.talk.TalkLink
import app.pantopus.android.ui.screens.deals.talk.TalkPersonCard
import app.pantopus.android.ui.screens.deals.talk.TalkWriterSheets
import app.pantopus.android.ui.screens.gigs.checkout.GigBidCheckoutHost
import app.pantopus.android.ui.screens.gigs.checkout.GigBidCheckoutPhase
import app.pantopus.android.ui.screens.gigs.stop.GigStopSheet
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** On a posted price people say yes or offer another one, and nobody bids: the server counts people there. */
internal val CompareBidsResponse.isOffers: Boolean get() = countLine?.let { "people" in it || "person" in it } == true

/** Where the compare pages lead. */
class CompareRoutes(
    val onBack: () -> Unit,
    /** The task's own page, in place of this one. */
    val onTask: () -> Unit,
    val onBid: (bidId: String) -> Unit,
    val onAskForChange: (bidId: String) -> Unit,
    val onProfile: (userId: String) -> Unit,
    /** Offers for discussion, about a bid or before there is one. */
    val onTalk: (talkId: String) -> Unit,
    val onPayouts: () -> Unit,
    /** The one sheet, for this task: null while the deal agent is off. */
    val onHandleIt: (() -> Unit)?,
    val booking: BookingRoutes,
)

/** "Compare bids" (02B): the bids in the server's order, which one fits best and why, and the way to book it. */
@Composable
fun CompareBidsScreen(
    routes: CompareRoutes,
    viewModel: CompareBidsViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var profiles by rememberSaveable { mutableStateOf(false) }
    val page = ui.page
    ComparePageLife(viewModel, routes)
    val best = ui.recommended
    val openProfiles = {
        val only = page?.bids?.singleOrNull()?.userId
        if (only != null) routes.onProfile(only) else profiles = true
    }
    CompareFrame(viewModel) {
        CarePage(
            title = if (page?.isOffers == true) "Compare helpers" else "Compare bids",
            onBack = routes.onBack,
            modifier = Modifier.testTag("compare.page"),
            pull = rememberCarePull(ui.loading, viewModel::load),
            footer = {
                DealFooter(
                    primary = null,
                    quiet = page?.profilesLabel?.let { DealAction(it, openProfiles, tag = "compare.profiles") },
                    why = DealWords.OFFLINE.takeIf { !online && best != null },
                )
            },
        ) {
            when {
                page == null && ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
                page == null -> CareRowsPlaceholder(rows = 3)
                else -> {
                    // In one place for both: what became of canceling stays, also when no bid is left.
                    BookingHere(page, ui, online, viewModel, routes.booking)
                    val none = page.empty
                    if (none != null) {
                        EndedOverBids(page, ui)
                        DealCard(none.title, none.line, Modifier.testTag("compare.empty"))
                        TalksWithoutBid(page, routes)
                        routes.onHandleIt?.let { InstructionsCard(page.deal.runs, it) }
                    } else {
                        page.reservation?.let { ReservedCard(it, ui, page, online && ui.takingBack == null, viewModel) }
                        EndedOverBids(page, ui)
                        ComparedBids(page, best, best?.reviewed(online, viewModel), ui, routes)
                    }
                }
            }
        }
    }
    if (profiles && page != null) {
        ProfilesSheet(page, onProfile = routes.onProfile, onClose = { profiles = false })
    }
}

private fun ComparedBidDto.reviewed(
    online: Boolean,
    viewModel: CompareBidsViewModel,
) = DealAction(review.label, { viewModel.review(this) }, enabled = review.enabled && online, tag = "compare.review")

/** The best one first (80B): who, the whole price, when and what it covers, why it was chosen, and its button. The others are rows that open. */
@Composable
private fun ComparedBids(
    page: CompareBidsResponse,
    best: ComparedBidDto?,
    review: DealAction?,
    ui: CompareUi,
    routes: CompareRoutes,
) {
    // The card over it says it already.
    if (page.automaticBooking == null) DealHeading(page.title, Modifier.testTag("compare.title"))
    page.booked?.takeIf { page.automaticBooking == null }?.let {
        BookedBid(it, routes)
        ReceiptLink(it.bidId, page.nameFor(it.bidId), ui)
    }
    best?.let { BestBid(it, page, review, routes) }
    val others = page.bids.filter { it.id != best?.id }
    if (others.isNotEmpty()) {
        DealGroup {
            if (best != null) DealLabel(if (others.all { it.isComplete && it.review.enabled }) "Also fits" else "Others")
            DealRowsCard(rows = others.map { bid -> { OtherBid(bid, routes) } })
            others.forEach { bid ->
                bid.talk?.let { talk ->
                    TalkLink(talk.line, talk.badge, { routes.onTalk(talk.id) }, Modifier.testTag("compare.talk"), who = bid.person.name)
                }
            }
        }
    }
    DealGroup {
        page.noPick?.let { DealCard(it, null, Modifier.testTag("compare.noPick"), tone = DealTone.Info) }
        page.reviewLine?.let { DealNote(it, Modifier.testTag("compare.reviewBy")) }
        ui.clock?.let { DealNote(DealWords.atTheTask(it), Modifier.testTag("compare.clock")) }
        routes.onHandleIt?.let { InstructionsCard(page.deal.runs, it) }
    }
    TalksWithoutBid(page, routes)
}

/** Over everything else: whom Pantopus booked, or what it waits for before it books. */
@Composable
private fun BookingHere(
    page: CompareBidsResponse,
    ui: CompareUi,
    online: Boolean,
    viewModel: CompareBidsViewModel,
    routes: BookingRoutes,
) {
    page.automaticBooking?.let { BookedHere(it, page, online, viewModel, routes) }
    // It stays for what became of it, also once the booking is gone from the page.
    GigStopSheet(viewModel.taskStop, priceStyle = GigPriceStyle.SET_PRICE.takeIf { page.isOffers })
    ui.hoursEnd?.let { HoursEnded(it) }
    page.beforeBooking?.let { BeforeBooking(it, routes.onHours) }
}

/** Pantopus booked somebody by itself. Its way out is the task's own sheet, open over this page. */
@Composable
private fun BookedHere(
    booking: AutomaticBookingDto,
    page: CompareBidsResponse,
    online: Boolean,
    viewModel: CompareBidsViewModel,
    routes: BookingRoutes,
) {
    BookedForMe(
        booking,
        onCancel = { action: String -> viewModel.taskStop.open(viewModel.gigId, action) }.takeIf { online },
        onReceipt = page.booked?.bidId?.let { id -> { routes.onReceipt(id) } },
        onSeen = viewModel::bookingSeen,
        onTime = viewModel::load,
    )
}

/** Somebody is booked: it stands where the recommendation stood. */
@Composable
private fun BookedBid(
    booked: BookedBidDto,
    routes: CompareRoutes,
) = DealCard(booked.title, booked.line, Modifier.testTag("compare.booked"), onClick = routes.onTask) { DealBadge(booked.badge) }

@Composable
private fun BestBid(
    bid: ComparedBidDto,
    page: CompareBidsResponse,
    review: DealAction?,
    routes: CompareRoutes,
) = DealGroup(Modifier.testTag("compare.bid")) {
    ResultCard(
        card =
            bid.card ?: DealCardDto(
                bid.totalLine,
                whenLine = bid.timeLine,
                completeLine = bid.scopeLine,
                why = page.recommendation?.line,
            ),
        badge = bid.badge,
        fees = bid.feesLine,
        lines = listOfNotNull(bid.counterLine, bid.review.why?.takeUnless { bid.review.enabled }),
        modifier = Modifier.testTag("compare.best"),
        who = {
            BidPerson(bid.person, onClick = bid.userId?.let { id -> { routes.onProfile(id) } }, large = true)
            ByPantopus(bid.byLine)
        },
        action = review,
        why = {
            DealNoteAction(null, "Everything it includes", { routes.onBid(bid.id) }, Modifier.testTag("compare.bidCard"))
        },
    )
    bid.talk?.let { TalkLink(it.line, it.badge, { routes.onTalk(it.id) }, Modifier.testTag("compare.talk")) }
}

@Composable
private fun OtherBid(
    bid: ComparedBidDto,
    routes: CompareRoutes,
) = ResultRow(
    card = bid.card ?: DealCardDto(bid.totalLine),
    lines =
        listOfNotNull(
            listOfNotNull(bid.person.name, bid.person.ratingShort).joinToString(" · "),
            bid.byLine,
            listOfNotNull(bid.card?.whenLine ?: bid.timeLine, bid.card?.completeLine ?: bid.scopeLine).joinToString(" · "),
            bid.counterLine,
            // What stands in its way is said here too, not only on its own page; a task that changed is in the line above.
            bid.review.why?.takeUnless { bid.review.enabled || TASK_CHANGED in bid.scopeLine.orEmpty() },
        ),
    onOpen = { routes.onBid(bid.id) },
    modifier = Modifier.testTag("compare.bidCard"),
    badge = bid.badge,
) { DealFace(bid.person.initials, bid.person.photoUrl, size = FACE) }

private const val FACE = 56

/** People who suggested terms and have no bid yet, under the bids. */
@Composable
private fun TalksWithoutBid(
    page: CompareBidsResponse,
    routes: CompareRoutes,
) {
    if (page.talks.isEmpty()) return
    DealGroup(Modifier.testTag("compare.talks")) {
        DealLabel("Discussions")
        page.talks.forEach { item -> TalkPersonCard(item, { routes.onTalk(item.id) }) }
    }
}

/** How the server begins it, on a bid that has to be confirmed again. */
private const val TASK_CHANGED = "The task changed"

/** A message stands over the page's two buttons, not on them. */
private const val OVER_THE_BUTTONS = 124

/** Who bids: a photo or initials, stars or "New here", whole miles, and what is known of them. */
@Composable
internal fun BidPerson(
    person: ComparedPersonDto,
    onClick: (() -> Unit)? = null,
    /** On the bid's own page this is its heading. */
    large: Boolean = false,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .then(
                    if (onClick != null) {
                        Modifier.clickable(role = Role.Button, onClickLabel = "See their profile", onClick = onClick)
                    } else {
                        Modifier
                    },
                ).semantics(mergeDescendants = true) {}
                .heightIn(min = 48.dp)
                .padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (!largestText) DealFace(person.initials, person.photoUrl, size = if (large) 54 else 46)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                person.name,
                fontSize = if (large) 20.sp else 17.sp,
                lineHeight = if (large) 26.sp else 22.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            person.ratingLine?.let {
                Text(
                    it,
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                    color = PantopusColors.appTextSecondary,
                    modifier = Modifier.semantics { contentDescription = it.spoken() },
                )
            }
            if (person.badges.isNotEmpty()) {
                Text(
                    person.badges.joinToString(" · "),
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.success,
                )
            }
        }
    }
}

/** "★ 4.9 (28 reviews) · 1 mi", as a screen reader says it. */
private fun String.spoken(): String =
    replace("★", "Rated").replace(Regex("""\b1 mi\b"""), "1 mile away").replace(Regex(""" mi\b"""), " miles away")

/** "See both profiles": who they are, each a way to their profile. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProfilesSheet(
    page: CompareBidsResponse,
    onProfile: (String) -> Unit,
    onClose: () -> Unit,
) = ModalBottomSheet(
    onDismissRequest = onClose,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = PantopusColors.appBg,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 28.dp).testTag("compare.profilesSheet"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        DealHeading(if (page.bids.size == 2) "Both profiles" else "Their profiles")
        CareCard {
            page.bids.forEach { bid ->
                CareRow(
                    icon = null,
                    tone = CareTone.Sky,
                    title = bid.person.name,
                    subtitle =
                        listOfNotNull(
                            bid.person.ratingShort,
                            bid.person.badges.joinToString(" · ").ifEmpty { null },
                        ).joinToString("\n"),
                    onClick =
                        bid.userId?.let { id ->
                            {
                                onClose()
                                onProfile(id)
                            }
                        },
                    leading = { DealFace(bid.person.initials, bid.person.photoUrl, size = 40) },
                )
            }
        }
    }
}

/** Reading, following the task and leaving, for the list and for one bid alike. */
@Composable
internal fun ComparePageLife(
    viewModel: CompareBidsViewModel,
    routes: CompareRoutes,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val checkout by viewModel.checkout.state.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.shown() }
    DisposableEffect(Unit) {
        viewModel.follow()
        onDispose { viewModel.unfollow() }
    }
    GigBidCheckoutHost(viewModel.checkout)
    val online by viewModel.online.collectAsStateWithLifecycle()
    ui.reviewing?.let { ReviewBookingSheet(it, online, onPay = viewModel::pay, onClose = viewModel::closeReview) }
    LaunchedEffect(checkout.phase) { if (checkout.phase == GigBidCheckoutPhase.Idle) viewModel.checkoutClosed() }
    LaunchedEffect(ui.openTalk) {
        ui.openTalk?.let {
            viewModel.talkOpened()
            routes.onTalk(it)
        }
    }
    TalkWriterSheets(viewModel.beginner.writer, online, onPayouts = routes.onPayouts)
    LaunchedEffect(ui.leave, ui.hired) { if (ui.leave || ui.hired) routes.onTask() }
}

@Composable
internal fun CompareFrame(
    viewModel: CompareBidsViewModel,
    content: @Composable () -> Unit,
) {
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val controller = remember { ToastController() }
    LaunchedEffect(toast) {
        toast?.let {
            controller.show(it)
            viewModel.toastShown()
        }
    }
    val covering = remember { Covering() }
    val message by controller.current.collectAsStateWithLifecycle()
    SideEffect { covering.isUp = message != null }
    Box(modifier = Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalCovering provides covering, content = content)
        ToastHost(controller = controller, modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = OVER_THE_BUTTONS.dp))
    }
}

/** "Pantopus, for Alex", with its mark: whose words these are. */
@Composable
internal fun ByPantopus(
    line: String?,
    modifier: Modifier = Modifier,
) {
    if (line.isNullOrBlank()) return
    Row(
        modifier = modifier.testTag("byPantopus"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(PantopusIcon.Sparkles, null, size = 15.dp, tint = PantopusColors.primary600)
        Text(line, fontSize = 14.sp, lineHeight = 19.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary700)
    }
}
