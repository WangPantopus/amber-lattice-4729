@file:Suppress("PackageNaming", "MagicNumber", "LongParameterList", "LongMethod")

package app.pantopus.android.ui.screens.scheduling.invitee.customer

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.scheduling.MyWaitlistEntryDto
import app.pantopus.android.data.api.models.scheduling.SameProviderOption
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.screens.place.today.restsAfterAChange
import app.pantopus.android.ui.screens.reviews.BusinessReviewSheetHost
import app.pantopus.android.ui.screens.reviews.BusinessReviewViewModel
import app.pantopus.android.ui.screens.scheduling._shared.BookedBusiness
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillStatus
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingStatusPill
import app.pantopus.android.ui.screens.scheduling._shared.rememberOpenBill
import app.pantopus.android.ui.screens.scheduling.invitee.edge.RescheduleCancelPolicyScreen
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

object MyBookingsTags {
    const val SCREEN = "myBookings"
    const val TAB_PREFIX = "myBookingsTab_"
    const val ROW_PREFIX = "myBookingRow_"
}

private const val TOAST_MS = 2200L

// Spec segmented control radii (Segmented, my-bookings-frames.jsx lines 70-78).
private val SEGMENT_CONTAINER_RADIUS = 10.dp
private val SEGMENT_BUTTON_RADIUS = 7.dp

@Composable
fun MyBookingsScreen(
    onBack: () -> Unit = {},
    onNavigate: (String) -> Unit = {},
    onMessage: (BookedBusiness) -> Unit = {},
    /** Inside "Orders, bookings & rewards" (nav simplification): no back arrow or title; the hub draws them. */
    embedded: Boolean = false,
    /** Over the list (the hub's "Session packages"). */
    packages: @Composable () -> Unit = {},
    /** Under "You haven't booked anything yet" (the hub's two ways to begin). */
    emptyActions: (@Composable () -> Unit)? = null,
    viewModel: MyBookingsViewModel = hiltViewModel(),
    review: BusinessReviewViewModel = hiltViewModel(),
) {
    val query by viewModel.query.collectAsStateWithLifecycle()
    val tab by viewModel.tab.collectAsStateWithLifecycle()
    val state by viewModel.state.collectAsStateWithLifecycle()
    val openManage by viewModel.openManage.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val lifecycleOwner = LocalLifecycleOwner.current
    // Back from the business's chat is the booking it was opened from.
    var manageToken by rememberSaveable { mutableStateOf<String?>(null) }
    var payAtOnce by remember { mutableStateOf(false) }
    var toastText by remember { mutableStateOf<String?>(null) }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) viewModel.start() }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(openManage) {
        openManage?.let {
            manageToken = it
            payAtOnce = viewModel.opensToPay
            viewModel.openManageConsumed()
        }
    }
    LaunchedEffect(toast) {
        toast?.let {
            toastText = it
            viewModel.toastConsumed()
        }
    }
    LaunchedEffect(Unit) { review.notices.collect { toastText = it } }
    LaunchedEffect(Unit) { review.posted.collect { viewModel.readReviewable() } }
    LaunchedEffect(toastText) {
        if (toastText != null) {
            delay(TOAST_MS)
            toastText = null
        }
    }

    val activeToken = manageToken
    if (activeToken != null) {
        val backToList = {
            manageToken = null
            payAtOnce = false
            viewModel.refresh()
        }
        BackHandler(onBack = backToList)
        RescheduleCancelPolicyScreen(
            manageToken = activeToken,
            onBack = backToList,
            onNavigate = onNavigate,
            onMessage = onMessage,
            payAtOnce = payAtOnce,
        )
        return
    }

    val newTimes by viewModel.newTimes.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val waitlist by viewModel.waitlist.collectAsStateWithLifecycle()
    Box(modifier = Modifier.fillMaxSize().restsAfterAChange(viewModel, viewModel::justChanged).background(PantopusColors.appBg)) {
        MyBookingsContent(
            state = state,
            tab = tab,
            onBack = onBack,
            onTab = viewModel::selectTab,
            onRow = { viewModel.onRowTap(it) },
            onPayNow = { viewModel.onRowTap(it, toPay = true) },
            onRetry = viewModel::load,
            onBookAgain = { slug ->
                viewModel.bookingAgain()
                onNavigate(SchedulingRoutes.publicBooking(slug))
            },
            sameProvider = { visit ->
                if (online && LaunchFeatures.publicScheduling) {
                    key(visit) {
                        SameProviderLink(visit, viewModel, onNavigate) { toastText = it }
                    }
                }
            },
            onPay = rememberOpenBill(onNavigate),
            query = query,
            onSearch = viewModel::search,
            onReview = { review.open(it.businessId, it.about) },
            embedded = embedded,
            packages = packages,
            emptyActions = emptyActions,
            newTimes = newTimes,
            online = online,
            onNewTime = viewModel::answerNewTime,
            waiting =
                waitlist?.let { current ->
                    { waitlistRows(current, online, viewModel::reviewWaitlist, viewModel::refreshWaitlist) }
                },
        )
        toastText?.let { ToastBar(it, modifier = Modifier.align(Alignment.BottomCenter)) }
    }
    BusinessReviewSheetHost(review)
    waitlist?.let { current ->
        current.selected?.let { row ->
            WaitlistReview(
                row = row,
                leaving = current.leaving,
                online = online,
                onConfirm = { viewModel.leaveWaitlist(row) },
                onDismiss = { viewModel.reviewWaitlist(null) },
            )
        }
    }
}

@Composable
fun MyBookingsContent(
    state: MyBookingsUiState,
    tab: MyBookingsTab,
    onTab: (MyBookingsTab) -> Unit,
    onRow: (String) -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    onBack: () -> Unit = {},
    onBookAgain: (String) -> Unit = {},
    onPay: (bill: String) -> Unit = {},
    /** Pays for a booking left unpaid. */
    onPayNow: (bookingId: String) -> Unit = {},
    query: String = "",
    onSearch: (String) -> Unit = {},
    onReview: (BookingReview) -> Unit = {},
    /** Inside the hub: the bar keeps only its search. */
    embedded: Boolean = false,
    packages: @Composable () -> Unit = {},
    emptyActions: (@Composable () -> Unit)? = null,
    /** Times businesses suggested, answered here before anything else is looked at. */
    newTimes: List<NewTimeUi> = emptyList(),
    online: Boolean = true,
    onNewTime: (NewTimeUi, accept: Boolean) -> Unit = { _, _ -> },
    waiting: (LazyListScope.() -> Unit)? = null,
    sameProvider: @Composable (SameProviderVisit) -> Unit = {},
) {
    Column(modifier = modifier.fillMaxSize().testTag(MyBookingsTags.SCREEN)) {
        packages()
        TopBar(onBack = onBack, query = query, onSearch = onSearch.takeIf { state is MyBookingsUiState.Loaded }, embedded = embedded)
        if (state !is MyBookingsUiState.Loaded) SegmentedTabs(tab = tab, onTab = onTab, showWaiting = waiting != null)
        when (state) {
            is MyBookingsUiState.Loading -> LoadingSkeleton()
            is MyBookingsUiState.Empty -> EmptyBody(emptyActions)
            is MyBookingsUiState.Error ->
                if (tab == MyBookingsTab.Waiting && waiting != null) {
                    LazyColumn {
                        item { GhostButton(title = "Retry loading bookings", onClick = onRetry, modifier = Modifier.padding(Spacing.s4)) }
                        waiting()
                    }
                } else {
                    ErrorState(message = state.message, modifier = Modifier.fillMaxSize(), onRetry = onRetry)
                }
            is MyBookingsUiState.Loaded ->
                Groups(
                    state = state,
                    onTab = onTab,
                    onRow = onRow,
                    onBookAgain = onBookAgain,
                    sameProvider = sameProvider,
                    onPay = { row, bill -> if (bill == null) onPayNow(row.id) else onPay(bill) },
                    onReview = onReview,
                    newTimes = newTimes.takeUnless { state.searching }.orEmpty(),
                    newTime = { one, place -> NewTimeCard(one, online, { onNewTime(one, it) }, place) },
                    waiting = waiting,
                )
        }
    }
}

@Composable
private fun TopBar(
    onBack: () -> Unit,
    query: String,
    /** Null while there is no list to search. */
    onSearch: ((String) -> Unit)?,
    embedded: Boolean = false,
) {
    var searching by rememberSaveable { mutableStateOf(false) }
    if (searching && onSearch != null) {
        SearchBar(
            query = query,
            onSearch = onSearch,
            onClose = {
                onSearch("")
                searching = false
            },
        )
        return
    }
    if (embedded) {
        // Inside "Orders, bookings & rewards": the hub has the title and the way back; the list's search stays here.
        if (onSearch == null) return
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s2),
            horizontalArrangement = Arrangement.End,
        ) {
            Box(
                modifier =
                    Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .clickable(role = Role.Button, onClickLabel = "Search", onClick = { searching = true })
                        .testTag("myBookings.search"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Search,
                    contentDescription = "Search bookings",
                    size = 18.dp,
                    tint = PantopusColors.appText,
                )
            }
        }
        return
    }
    Row(
        modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(horizontal = Spacing.s2, vertical = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(34.dp).clip(RoundedCornerShape(Radii.md)).clickable(onClickLabel = "Back", onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.ChevronLeft, contentDescription = "Back", size = 20.dp, tint = PantopusColors.appText)
        }
        Text(
            // Spec top-bar title is 15px/600 — render at 15sp SemiBold, not h3 (20sp).
            text = "My bookings",
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
            textAlign = TextAlign.Center,
        )
        if (onSearch == null) {
            Spacer(modifier = Modifier.size(34.dp))
        } else {
            Box(
                modifier =
                    Modifier
                        .size(34.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .clickable(role = Role.Button, onClickLabel = "Search", onClick = { searching = true })
                        .testTag("myBookings.search"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.Search, contentDescription = "Search", size = 18.dp, tint = PantopusColors.appText)
            }
        }
    }
}

/** The top bar while searching: the field in the title's place, and a way back to the list. */
@Composable
private fun SearchBar(
    query: String,
    onSearch: (String) -> Unit,
    onClose: () -> Unit,
) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    BackHandler(onBack = onClose)
    Row(
        modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(horizontal = Spacing.s3, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        BasicTextField(
            value = query,
            onValueChange = onSearch,
            singleLine = true,
            textStyle = PantopusTextStyle.body.copy(color = PantopusColors.appText),
            cursorBrush = SolidColor(PantopusColors.primary600),
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { defaultKeyboardAction(ImeAction.Done) }),
            modifier = Modifier.weight(1f).focusRequester(focus).testTag("myBookings.searchField"),
            decorationBox = { field ->
                Box(
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(SEGMENT_CONTAINER_RADIUS))
                            .background(PantopusColors.appSurfaceSunken)
                            .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
                ) {
                    if (query.isEmpty()) {
                        Text("Service, business or day", style = PantopusTextStyle.body, color = PantopusColors.appTextMuted)
                    }
                    field()
                }
            },
        )
        Text(
            text = "Cancel",
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
            modifier = Modifier.clickable(role = Role.Button, onClick = onClose).padding(Spacing.s2),
        )
    }
}

@Composable
private fun SegmentedTabs(
    tab: MyBookingsTab,
    onTab: (MyBookingsTab) -> Unit,
    showWaiting: Boolean,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                // The list goes by underneath.
                .background(PantopusColors.appBg)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s3)
                // Spec: container radius 10, 3px inner padding, 3px gap between segments.
                .clip(RoundedCornerShape(SEGMENT_CONTAINER_RADIUS))
                .background(PantopusColors.appSurfaceSunken)
                .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        MyBookingsTab.entries.forEach { entry ->
            if (entry == MyBookingsTab.Waiting && !showWaiting) return@forEach
            val selected = entry == tab
            Box(
                modifier =
                    Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(SEGMENT_BUTTON_RADIUS))
                        .background(if (selected) PantopusColors.appSurface else Color.Transparent)
                        .clickable { onTab(entry) }
                        .padding(vertical = Spacing.s2)
                        .testTag(MyBookingsTags.TAB_PREFIX + entry.name),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = entry.name,
                    style = PantopusTextStyle.small,
                    fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
                    color = if (selected) PantopusColors.primary700 else PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

/** What's to pay, then the tabs, which stay at the top as the list goes by, then the tab's bookings. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Groups(
    state: MyBookingsUiState.Loaded,
    onTab: (MyBookingsTab) -> Unit,
    onRow: (String) -> Unit,
    onBookAgain: (String) -> Unit,
    sameProvider: @Composable (SameProviderVisit) -> Unit,
    onPay: (row: MyBookingRow, bill: String?) -> Unit,
    onReview: (BookingReview) -> Unit,
    newTimes: List<NewTimeUi>,
    newTime: @Composable (NewTimeUi, Modifier) -> Unit,
    waiting: (LazyListScope.() -> Unit)?,
) {
    val inList = Modifier.padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s2)

    fun LazyListScope.group(group: MyBookingGroup) {
        item { GroupOverline(group, modifier = inList) }
        items(group.rows) { row ->
            BookingRow(
                row = row,
                onClick = { onRow(row.id) },
                modifier = inList,
                onBookAgain = onBookAgain,
                sameProvider = sameProvider,
                onPay = { bill -> onPay(row, bill) },
                onReview = onReview,
            )
        }
    }

    val page = Modifier.fillMaxSize()
    LazyColumn(
        modifier = if (state.searching) page.firstTapClosesKeyboard() else page,
        contentPadding = PaddingValues(bottom = Spacing.s8),
    ) {
        if (newTimes.isNotEmpty()) {
            item { GroupOverline(MyBookingGroup("New time", emptyList(), attention = true), modifier = inList) }
            items(newTimes, key = { "newTime.${it.bookingId}" }) { newTime(it, inList) }
        }
        if (state.toPay.isNotEmpty()) group(MyBookingGroup("To pay", state.toPay, attention = true))
        // A search still looks in all bookings.
        if (!state.searching) stickyHeader { SegmentedTabs(tab = state.tab, onTab = onTab, showWaiting = waiting != null) }
        if (state.searching && state.groups.isEmpty()) {
            item { NothingHere("No bookings match") }
        } else if (state.searching) {
            Unit
        } else if (state.tab == MyBookingsTab.Waiting) {
            item {
                Text(
                    "These aren’t booked yet.",
                    modifier = inList,
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
        } else if (state.groups.isEmpty()) {
            item { NothingHere(if (state.tab == MyBookingsTab.Upcoming) "No upcoming bookings" else "No past bookings") }
        } else if (state.tab == MyBookingsTab.Upcoming) {
            item {
                Text(
                    text = "Everything you've booked, in one place.",
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                    textAlign = TextAlign.Center,
                    modifier = inList.fillMaxWidth().padding(vertical = Spacing.s2),
                )
            }
        }
        state.groups.forEach { group(it) }
        if (state.tab == MyBookingsTab.Waiting && !state.searching) waiting?.invoke(this)
    }
}

private fun LazyListScope.waitlistRows(
    state: MyWaitlistState,
    online: Boolean,
    onReview: (MyWaitlistEntryDto) -> Unit,
    onRefresh: () -> Unit,
) {
    val inList = Modifier.fillMaxWidth().padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s2)
    state.message?.let { message ->
        item { Text(message, modifier = inList, style = PantopusTextStyle.small, color = PantopusColors.appText) }
    }
    when {
        !online -> item { NothingHere("Reconnect to check your waitlist.") }
        state.needsRefresh ->
            item { GhostButton(title = "Check waitlist again", onClick = onRefresh, modifier = inList) }
        state.loading -> item { NothingHere("Checking your waitlist…") }
        state.rows.isEmpty() -> item { NothingHere("No active waitlist requests") }
        else ->
            items(state.rows, key = { "waitlist.${it.id}" }) { row ->
                Row(
                    modifier =
                        inList
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(PantopusColors.appSurface)
                            .clickable(enabled = !state.leaving, role = Role.Button) { onReview(row) }
                            .testTag("myBookings.waitlist")
                            .padding(Spacing.s4),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Bell,
                        contentDescription = null,
                        size = 20.dp,
                        tint = PantopusColors.appTextSecondary,
                    )
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                        Text(
                            text = "Waitlist · " + row.label(),
                            style = PantopusTextStyle.body,
                            fontWeight = FontWeight.SemiBold,
                            color = PantopusColors.appText,
                        )
                        Text(text = row.detail(), style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
                    }
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronRight,
                        contentDescription = null,
                        size = 16.dp,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
    }
}

@Composable
private fun WaitlistReview(
    row: MyWaitlistEntryDto,
    leaving: Boolean,
    online: Boolean,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = { if (!leaving) onDismiss() },
        title = { Text("Leave this waitlist?") },
        text = {
            Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Column(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(PantopusColors.successBg)
                            .padding(Spacing.s3),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s1),
                ) {
                    Text(row.label(), style = PantopusTextStyle.body, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                    Text(row.detail(), style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
                }
                Text("You don’t have an appointment yet. An opening isn’t guaranteed. Leaving only removes this request.")
                if (!online) Text("Reconnect before leaving the list.")
            }
        },
        confirmButton = {
            TextButton(onClick = onConfirm, enabled = online && !leaving, modifier = Modifier.testTag("myBookings.leaveWaitlist")) {
                Text(if (leaving) "Leaving…" else "Leave the list")
            }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !leaving) { Text("Keep waiting") } },
    )
}

/** They have bookings, only none on this tab or in this search. */
@Composable
private fun NothingHere(words: String) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s10),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.Calendar, contentDescription = null, size = 26.dp, tint = PantopusColors.appTextMuted)
        Text(
            text = words,
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
        )
    }
}

@Composable
private fun GroupOverline(
    group: MyBookingGroup,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.padding(top = Spacing.s3, bottom = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        if (group.attention) {
            PantopusIconImage(icon = PantopusIcon.AlertCircle, contentDescription = null, size = 12.dp, tint = PantopusColors.warning)
        }
        Text(
            // Spec overline: 10px/700, 0.08em tracking, uppercase.
            text = group.overline.uppercase(),
            fontSize = 10.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.08.em,
            color = if (group.attention) PantopusColors.warning else PantopusColors.appTextSecondary,
        )
    }
}

@Composable
private fun BookingRow(
    row: MyBookingRow,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onBookAgain: (String) -> Unit = {},
    sameProvider: @Composable (SameProviderVisit) -> Unit = {},
    onPay: (bill: String?) -> Unit = {},
    onReview: (BookingReview) -> Unit = {},
) {
    val hasFooter = row.footer != null || row.review != null
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .clickable(onClick = onClick)
                .padding(Spacing.s3)
                .testTag(MyBookingsTags.ROW_PREFIX + row.id),
        verticalArrangement = Arrangement.spacedBy(if (hasFooter) Spacing.s2 else Spacing.s0),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            HostAvatar(pillar = row.pillar, initials = row.initials, dimmed = row.dimmed)
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = row.title,
                    style = PantopusTextStyle.small,
                    fontWeight = FontWeight.Bold,
                    color = if (row.dimmed) PantopusColors.appTextSecondary else PantopusColors.appText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = row.subtitle,
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                    // A business's row has its name above the time.
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Column(
                horizontalAlignment = Alignment.End,
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                StatusPill(kind = row.pill)
                // The chevron only shows when there's no footer affordance (spec).
                if (!hasFooter) {
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronRight,
                        contentDescription = null,
                        size = 16.dp,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
        }
        when (val footer = row.footer) {
            is BookingRowFooter.Pay -> PayFooter(footer = footer, onPay = { onPay(footer.bill) })
            is BookingRowFooter.BookAgain, null ->
                if (hasFooter) {
                    Row(
                        modifier = Modifier.fillMaxWidth().footerDivider(),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s4, Alignment.End),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        row.review?.let { review ->
                            FooterLink("Write a review", PantopusIcon.Star, "myBookings.review") { onReview(review) }
                        }
                        if (footer is BookingRowFooter.BookAgain) {
                            FooterLink("Book again", PantopusIcon.RefreshCw, "myBookings.bookAgain") { onBookAgain(footer.slug) }
                        }
                    }
                    (footer as? BookingRowFooter.BookAgain)?.visit?.let { sameProvider(it) }
                }
        }
    }
}

/** A 1dp top-border divider above a row footer (spec: borderTop + 9px paddingTop). */
private fun Modifier.footerDivider(): Modifier =
    drawBehind {
        drawLine(
            color = PantopusColors.appBorder,
            start = Offset(0f, 0f),
            end = Offset(size.width, 0f),
            strokeWidth = 1f,
        )
    }.padding(top = Spacing.s2)

/** Each visible appointment owns its reads. Scrolling it away, pausing or changing rows drops both results. */
@Composable
private fun SameProviderLink(
    visit: SameProviderVisit,
    viewModel: MyBookingsViewModel,
    onNavigate: (String) -> Unit,
    onNotice: (String) -> Unit,
) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val state by lifecycle.currentStateAsState()
    if (state != Lifecycle.State.RESUMED) return
    var choice by remember { mutableStateOf<SameProviderOption?>(null) }
    var checking by remember { mutableStateOf(false) }
    LaunchedEffect(visit) {
        val result = viewModel.sameProvider(visit)
        choice = (result as? NetworkResult.Success)?.data?.option?.takeIf(visit::matches)
    }
    val shown = choice ?: return
    val scope = rememberCoroutineScope()
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        FooterLink(
            label = if (checking) "Checking…" else "Check times with ${shown.hostName}",
            icon = PantopusIcon.RefreshCw,
            tag = "myBookings.sameProvider",
            modifier = Modifier.heightIn(min = Spacing.s12),
            enabled = !checking,
        ) {
            if (checking || lifecycle.currentState != Lifecycle.State.RESUMED) return@FooterLink
            checking = true
            scope.launch {
                val answer = viewModel.sameProvider(visit, recheck = true)
                checking = false
                if (lifecycle.currentState != Lifecycle.State.RESUMED) return@launch
                when {
                    answer is NetworkResult.Failure -> onNotice("We couldn't check this service. Please try again.")
                    answer is NetworkResult.Success && answer.data.option == shown -> {
                        viewModel.bookingAgain()
                        onNavigate(
                            SchedulingRoutes.publicBooking(
                                shown.pageSlug,
                                shown.serviceSlug,
                                minutes = visit.minutes,
                                publicHost = shown.hostId,
                                publicEvent = shown.eventTypeId,
                            ),
                        )
                    }
                    answer != null -> {
                        choice = null
                        onNotice("That choice changed. Check My bookings again.")
                    }
                }
            }
        }
    }
}

@Composable
private fun FooterLink(
    label: String,
    icon: PantopusIcon,
    tag: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        modifier = modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 12.dp, tint = PantopusColors.primary600)
        Text(text = label, fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = PantopusColors.primary600)
    }
}

/** "Pay {balance}" beside what it is. */
@Composable
private fun PayFooter(
    footer: BookingRowFooter.Pay,
    onPay: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().footerDivider(),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = footer.text,
            style = PantopusTextStyle.caption,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.warning,
            modifier = Modifier.weight(1f),
        )
        Box(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.primary600)
                    .clickable(role = Role.Button, onClick = onPay)
                    .heightIn(min = 40.dp)
                    .padding(horizontal = Spacing.s4),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = footer.label,
                style = PantopusTextStyle.small,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

@Composable
private fun HostAvatar(
    pillar: SchedulingPillar,
    initials: String,
    dimmed: Boolean,
) {
    Box(contentAlignment = Alignment.BottomEnd, modifier = Modifier.alpha(if (dimmed) 0.7f else 1f)) {
        // Spec HostAvatar: 135° pillar gradient disc + white initials + bordered identity dot.
        Box(
            modifier = Modifier.size(42.dp).clip(CircleShape).background(pillarGradient(pillar)),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = initials,
                color = PantopusColors.appTextInverse,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
            )
        }
        Box(
            modifier =
                Modifier
                    .size(13.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.appSurface)
                    .padding(2.dp)
                    .clip(CircleShape)
                    .background(pillar.accent),
        )
    }
}

/** 135° pillar gradient for the host avatar disc, mirroring iOS EdgePillarAvatar. */
private fun pillarGradient(pillar: SchedulingPillar): Brush =
    when (pillar) {
        SchedulingPillar.Personal ->
            Brush.linearGradient(listOf(PantopusColors.primary400, PantopusColors.primary700))
        SchedulingPillar.Home ->
            Brush.linearGradient(listOf(PantopusColors.home, PantopusColors.homeDark))
        SchedulingPillar.Business ->
            Brush.linearGradient(listOf(PantopusColors.business, PantopusColors.businessDark))
    }

@Composable
private fun StatusPill(kind: BookingPillKind) {
    when (kind) {
        BookingPillKind.Confirmed -> SchedulingStatusPill(status = SchedulingPillStatus.Confirmed)
        // Booker-side spec colours pending INFO blue (infoBg / primary700), not the shared
        // pill's host-side amber — render it locally with the info tone to match the spec.
        BookingPillKind.Pending ->
            LocalStatusPill(
                label = "Pending",
                fg = PantopusColors.info,
                bg = PantopusColors.infoBg,
                border = PantopusColors.infoLight,
                tag = "pending",
            )
        BookingPillKind.Past -> SchedulingStatusPill(status = SchedulingPillStatus.Past)
        BookingPillKind.Cancelled -> SchedulingStatusPill(status = SchedulingPillStatus.Cancelled)
        BookingPillKind.Declined -> SchedulingStatusPill(status = SchedulingPillStatus.Declined)
        BookingPillKind.NoShow -> SchedulingStatusPill(status = SchedulingPillStatus.NoShow)
        // "Balance due" / "Approve pending" are my-bookings-specific labels not in the
        // shared enum's grammar, so they use a local pill that mirrors the shared pill's
        // geometry (10sp/700, 8×3 padding, tinted fill + hairline border, capsule).
        BookingPillKind.Balance ->
            LocalStatusPill(
                label = "Balance due",
                fg = PantopusColors.warning,
                bg = PantopusColors.warningBg,
                border = PantopusColors.warningLight,
                tag = "balance",
            )
        BookingPillKind.Approve ->
            LocalStatusPill(
                label = "Approve pending",
                fg = PantopusColors.info,
                bg = PantopusColors.infoBg,
                border = PantopusColors.infoLight,
                tag = "approve",
            )
    }
}

/** A my-bookings-local status pill matching the shared SchedulingStatusPill geometry. */
@Composable
private fun LocalStatusPill(
    label: String,
    fg: Color,
    bg: Color,
    border: Color,
    tag: String,
) {
    val shape = RoundedCornerShape(Radii.pill)
    Text(
        text = label,
        color = fg,
        fontSize = 10.sp,
        fontWeight = FontWeight.Bold,
        maxLines = 1,
        modifier =
            Modifier
                .testTag("scheduling.statusPill.$tag")
                .background(bg, shape)
                .border(1.dp, border, shape)
                .padding(horizontal = Spacing.s2, vertical = 3.dp),
    )
}

@Composable
private fun EmptyBody(actions: (@Composable () -> Unit)?) {
    val words =
        @Composable {
            EmptyState(
                icon = PantopusIcon.Calendar,
                headline = "You haven't booked anything yet",
                subcopy = "Bookings you make show up here — everything in one place.",
                // No discovery destination exists in the scheduling routes: the hub brings its own two buttons.
                modifier = Modifier.fillMaxSize(),
            )
        }
    if (actions == null) {
        words()
    } else {
        Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4)) {
            words()
            actions()
        }
    }
}

@Composable
private fun LoadingSkeleton() {
    // Spec loading frame groups 2+2 skeleton rows under two shimmer overline bars.
    Column(
        modifier = Modifier.fillMaxSize().padding(horizontal = Spacing.s4, vertical = Spacing.s4),
    ) {
        SkeletonGroup(overlineWidth = 80.dp)
        SkeletonGroup(overlineWidth = 64.dp)
    }
}

@Composable
private fun SkeletonGroup(overlineWidth: androidx.compose.ui.unit.Dp) {
    Shimmer(
        width = overlineWidth,
        height = 9.dp,
        cornerRadius = Radii.xs,
        modifier = Modifier.padding(top = Spacing.s3, bottom = Spacing.s2),
    )
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        repeat(2) { SkeletonRow() }
    }
}

@Composable
private fun SkeletonRow() {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Shimmer(width = 42.dp, height = 42.dp, cornerRadius = Radii.pill)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Shimmer(width = 140.dp, height = 11.dp, cornerRadius = Radii.xs)
            Shimmer(width = 180.dp, height = 9.dp, cornerRadius = Radii.xs)
        }
        Shimmer(width = 54.dp, height = 16.dp, cornerRadius = Radii.pill)
    }
}

@Composable
private fun ToastBar(
    text: String,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .padding(Spacing.s4)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appText)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text = text, style = PantopusTextStyle.small, color = PantopusColors.appBg)
    }
}
