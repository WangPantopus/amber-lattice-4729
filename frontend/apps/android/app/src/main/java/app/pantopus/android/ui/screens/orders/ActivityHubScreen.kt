@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "LongParameterList", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.transactions.TransactionDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.staysInSight
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

// "Orders, bookings & rewards" (nav simplification spec 2.4): one screen for everything the person has with
// businesses, in five segments. Each segment is a screen the app already had (Orders & receipts' list, My Orders,
// My bookings, Rewards), drawn here without its own top bar, so nothing it did is lost. The side menu's old rows and
// every link into those screens open this one on the matching segment (NAV-6).

/** The hub's segments, in order; [key] is the web's `?tab=` value. */
enum class ActivitySegment(
    val key: String,
    val label: String,
) {
    Active("active", "Active"),
    Orders("orders", "Orders"),
    Bookings("bookings", "Bookings"),
    Receipts("receipts", "Receipts"),
    Rewards("rewards", "Rewards"),
    ;

    companion object {
        /** A link's `?tab=` value; null for none or one this app doesn't know (the hub picks the first segment). */
        fun of(key: String?): ActivitySegment? = entries.firstOrNull { it.key.equals(key?.trim(), ignoreCase = true) }
    }
}

/** The summary that picks the first segment and fills Active's top, read on every arrival. */
@HiltViewModel
class ActivityHubViewModel
    @Inject
    constructor(
        private val reader: ActivitySummaryReader,
    ) : ViewModel() {
        private val _summary = MutableStateFlow<ActivitySummary?>(null)

        /** Null until the first read is in. */
        val summary: StateFlow<ActivitySummary?> = _summary.asStateFlow()

        private var job: Job? = null

        fun refresh() {
            if (job?.isActive == true) return
            job = viewModelScope.launch { _summary.value = reader.read(before = _summary.value, past = true) }
        }
    }

/** A pickup order's receipt is on the order itself; the list has the rest. */
private const val NO_RECEIPTS_WORDS =
    "Bills, bookings and quotes you pay leave their receipt here. For a pickup order, open it under Orders."

/** What the hub's segments open, beyond the screens they hold. */
data class ActivityHubRoutes(
    val onBack: () -> Unit,
    /** One of the server's own links (`/app/invoice/…`, `/app/chat/…`, `/plans/…`). */
    val onOpenLink: (String) -> Unit,
    val onOpenBooking: (manageToken: String) -> Unit,
    val onOpenDispatch: (String) -> Unit,
    val onOpenItem: (String) -> Unit,
    /** A pickup order's pass. */
    val onOpenOrder: (String) -> Unit,
    /** A business's page with its bag open ("Order again", a punch card). */
    val onOpenBag: (String) -> Unit,
    /** My bookings' own pages and flows (reschedule, pay, book again). */
    val onNavigate: (String) -> Unit,
    val onMessageBooked: (app.pantopus.android.ui.screens.scheduling._shared.BookedBusiness) -> Unit,
    /** The warm first card's "Explore local shops & services": the Order, book & shop doorway. */
    val onExplore: () -> Unit,
    /** The warm first card's "Pay or request money": Pay & Wallet. */
    val onPayOrRequest: () -> Unit,
    /** "All activity": Orders & receipts with every one of its filters (All · To do · Upcoming · Past · Receipts). */
    val onOpenAll: () -> Unit,
)

/**
 * The hub. [initial] is the segment a link or an old menu row asked for; null picks it: Active while something is open,
 * else Orders for a person who has ordered before, else Active with the warm first card. [rewardsOn]: the server has
 * punch cards (the Rewards segment shows).
 */
@Composable
fun ActivityHubScreen(
    routes: ActivityHubRoutes,
    initial: ActivitySegment? = null,
    rewardsOn: Boolean = false,
    viewModel: ActivityHubViewModel = hiltViewModel(),
) {
    val summary by viewModel.summary.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        onPauseOrDispose { }
    }
    val segments =
        ActivitySegment.entries.filter { segment ->
            when (segment) {
                // Bookings and their screens are in this build only with online booking (launch cut #5).
                ActivitySegment.Bookings -> LaunchFeatures.publicScheduling
                // Punch cards and gift cards: only from a server that has them.
                ActivitySegment.Rewards -> rewardsOn || initial == ActivitySegment.Rewards
                else -> true
            }
        }
    var picked by rememberSaveable { mutableStateOf(initial?.takeIf { it in segments }?.key) }
    // With no segment asked for, the summary picks once it is in; a tap always wins.
    val chosen =
        ActivitySegment.of(picked)?.takeIf { it in segments }
            ?: summary?.let { s ->
                if (s.activeTotal == 0 && s.hasPastOrders) ActivitySegment.Orders else ActivitySegment.Active
            }
            ?: ActivitySegment.Active
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("activityHub")) {
        ContentDetailTopBar(title = "Orders, bookings & rewards", onBack = routes.onBack)
        SegmentChips(segments = segments, chosen = chosen, onPick = { picked = it.key }, onOpenAll = routes.onOpenAll)
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when (chosen) {
                ActivitySegment.Active ->
                    MyOrdersScreen(
                        onBack = routes.onBack,
                        onOpenLink = routes.onOpenLink,
                        onOpenBooking = routes.onOpenBooking,
                        onOpenDispatch = routes.onOpenDispatch,
                        onOpenItem = routes.onOpenItem,
                        embedded = true,
                        fixedTab = OrdersTab.ToDo,
                        // Pickup orders, the person's requests and items, what waits for them, then what is coming up.
                        extraTop = { PickupsOnTheWay(summary, routes) },
                        listTitle = { HubLabel("Waiting for you") },
                        empty =
                            if (summary?.let { it.pickups.isEmpty() && it.comingUp.isEmpty() && it.requests.isEmpty() } != false) {
                                { WarmFirstCard(routes) }
                            } else {
                                { QuietLine("Nothing else waits for you.") }
                            },
                        footer = { ComingUp(summary, routes) },
                    )
                ActivitySegment.Orders ->
                    PickupOrdersScreen(
                        onBack = routes.onBack,
                        onOpenOrder = routes.onOpenOrder,
                        onOpenBag = routes.onOpenBag,
                        embedded = true,
                        emptyActions = { FirstSteps(routes) },
                    )
                ActivitySegment.Bookings ->
                    app.pantopus.android.ui.screens.scheduling.invitee.customer.MyBookingsScreen(
                        onBack = routes.onBack,
                        onNavigate = routes.onNavigate,
                        onMessage = routes.onMessageBooked,
                        embedded = true,
                        packages = { SessionPackagesRow { routes.onNavigate(SchedulingRoutes.MY_PACKAGES) } },
                        emptyActions = { FirstSteps(routes) },
                    )
                ActivitySegment.Receipts ->
                    MyOrdersScreen(
                        onBack = routes.onBack,
                        onOpenLink = routes.onOpenLink,
                        onOpenBooking = routes.onOpenBooking,
                        embedded = true,
                        fixedTab = OrdersTab.Receipts,
                        empty = {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                EmptyState(
                                    icon = PantopusIcon.ReceiptText,
                                    headline = OrdersTab.Receipts.emptyTitle,
                                    subcopy = NO_RECEIPTS_WORDS,
                                    modifier = Modifier.padding(top = Spacing.s5),
                                )
                                FirstSteps(routes)
                            }
                        },
                        footer = { GuestReceiptNote() },
                    )
                ActivitySegment.Rewards ->
                    app.pantopus.android.ui.screens.rewards.RewardsScreen(
                        onBack = routes.onBack,
                        onOpenBusiness = routes.onOpenBag,
                        embedded = true,
                        emptyActions = { FirstSteps(routes) },
                    )
            }
        }
    }
}

@Composable
private fun SegmentChips(
    segments: List<ActivitySegment>,
    chosen: ActivitySegment,
    onPick: (ActivitySegment) -> Unit,
    onOpenAll: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        segments.forEach { segment ->
            val on = segment == chosen
            Box(
                modifier =
                    Modifier
                        .staysInSight(on)
                        .heightIn(min = 44.dp)
                        .clickable(role = Role.Tab) { onPick(segment) }
                        .semantics { selected = on }
                        .testTag("activityHub.segment.${segment.key}"),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = segment.label,
                    color = if (on) PantopusColors.appTextInverse else PantopusColors.appTextStrong,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(if (on) PantopusColors.primary600 else PantopusColors.appSurface)
                            .border(1.dp, if (on) PantopusColors.primary600 else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                            .padding(horizontal = Spacing.s3, vertical = 7.dp),
                )
            }
        }
        // Orders & receipts' own filters (All · To do · Upcoming · Past · Receipts), one tap away.
        Box(
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(role = Role.Button, onClickLabel = "See all orders and receipts", onClick = onOpenAll)
                    .padding(horizontal = Spacing.s2)
                    .testTag("activityHub.all"),
            contentAlignment = Alignment.Center,
        ) {
            Text("All activity", color = PantopusColors.primary600, fontSize = 13.sp, fontWeight = FontWeight.Bold)
        }
    }
}

/** Active's top: the pickup orders on their way, ready ones first, each with its pass. */
@Composable
private fun PickupsOnTheWay(
    summary: ActivitySummary?,
    routes: ActivityHubRoutes,
) {
    val pickups = summary?.pickups.orEmpty()
    if (pickups.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.padding(bottom = Spacing.s2)) {
        HubLabel(if (pickups.any { it.delivery != null }) "Orders" else "Pickup orders")
        pickups.sortedByDescending { it.status == app.pantopus.android.data.api.models.orders.OrderStatus.READY }.forEach { order ->
            OrderRow(order, onOpen = { routes.onOpenOrder(order.id) }, onAgain = null)
        }
    }
}

/** Active's last part: the bookings still to come that aren't above already, the next three (the Bookings segment has them all). */
@Composable
private fun ComingUp(
    summary: ActivitySummary?,
    routes: ActivityHubRoutes,
) {
    val bookings = summary?.comingUp.orEmpty()
    if (bookings.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        HubLabel("Coming up")
        bookings.take(UPCOMING_SHOWN).forEach { booking -> BookingLine(booking, routes) }
    }
}

/** The person's session packages and the credits left on them, over the Bookings segment's list. */
@Composable
private fun SessionPackagesRow(onOpen: () -> Unit) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .padding(top = Spacing.s3)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClick = onOpen)
                .heightIn(min = 48.dp)
                .padding(horizontal = Spacing.s3)
                .testTag("activityHub.packages"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(icon = PantopusIcon.Ticket, contentDescription = null, size = 18.dp, tint = PantopusColors.primary600)
        Text(
            "Session packages",
            color = PantopusColors.appText,
            fontSize = 14.5.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

private const val UPCOMING_SHOWN = 3

@Composable
private fun HubLabel(text: String) {
    Text(
        text = text.uppercase(),
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.9.sp,
        color = PantopusColors.appTextMuted,
        modifier = Modifier.padding(top = Spacing.s2).semantics { heading() },
    )
}

/** A coming booking: what, with whom and when; it opens My bookings on the Bookings segment's own page. */
@Composable
private fun BookingLine(
    booking: TransactionDto,
    routes: ActivityHubRoutes,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button) { booking.deepLink?.let(routes.onOpenLink) ?: routes.onNavigate(BOOKINGS_ROUTE) }
                .padding(Spacing.s3)
                .testTag("activityHub.booking.${booking.key}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(40.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.CalendarCheck, contentDescription = null, size = 18.dp, tint = PantopusColors.business)
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                booking.title?.takeIf { it.isNotBlank() } ?: booking.kindText ?: "Booking",
                color = PantopusColors.appText,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                listOfNotNull(booking.business?.name, booking.whenText ?: booking.dateText).joinToString(" · "),
                color = PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        booking.statusText?.let { StatusChip(text = it, variant = variantOf(booking.status)) }
    }
}

/** My bookings' route, for a booking line the server gave no link. */
private const val BOOKINGS_ROUTE = "scheduling/my-bookings"

/** A beginner's hub (spec 2.4): never a blank list, two ways to begin. */
@Composable
private fun WarmFirstCard(routes: ActivityHubRoutes) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = Spacing.s2)
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(horizontal = Spacing.s4, vertical = Spacing.s5)
                .testTag("activityHub.empty"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier = Modifier.size(52.dp).clip(RoundedCornerShape(Radii.lg)).background(PantopusColors.personalBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.ShoppingBag, contentDescription = null, size = 24.dp, tint = PantopusColors.primary600)
        }
        Text(
            "All your purchases in one place",
            color = PantopusColors.appText,
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            "Pickup orders, service bookings, quotes, receipts and punch cards live right here.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.5.sp,
            textAlign = TextAlign.Center,
        )
        FirstSteps(routes)
    }
}

/** The two ways to begin, on the first card and under every segment that has nothing yet. */
@Composable
private fun FirstSteps(routes: ActivityHubRoutes) {
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CommerceButton(
            title = "Explore local shops & services",
            onClick = routes.onExplore,
            icon = PantopusIcon.Store,
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s2).testTag("activityHub.empty.explore"),
        )
        CommerceButton(
            title = "Pay or request money",
            onClick = routes.onPayOrRequest,
            style = CommerceButtonStyle.Outline,
            icon = PantopusIcon.Wallet,
            modifier = Modifier.fillMaxWidth().testTag("activityHub.empty.pay"),
        )
    }
}

/**
 * "Claim a guest receipt" (spec 2.4; lead's ruling Q2): a receipt paid as a guest is saved from the link in its email,
 * which opens the claim screen as it always has; there is no other way in, so this row only says where it is.
 */
@Composable
private fun GuestReceiptNote() {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = Spacing.s2)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceMuted)
                .padding(Spacing.s3)
                .semantics(mergeDescendants = true) {}
                .testTag("activityHub.claimGuestReceipt"),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text("Claim a guest receipt", color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        Text(
            "Open the \u201cSave to Pantopus\u201d link in your receipt email to save it to your account.",
            color = PantopusColors.appTextSecondary,
            fontSize = 12.5.sp,
        )
    }
}

@Composable
private fun QuietLine(text: String) {
    Text(
        text,
        color = PantopusColors.appTextSecondary,
        fontSize = 13.sp,
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s3),
        textAlign = TextAlign.Center,
    )
}
