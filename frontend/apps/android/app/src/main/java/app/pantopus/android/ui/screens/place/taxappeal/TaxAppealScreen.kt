package app.pantopus.android.ui.screens.place.taxappeal

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.place.TaxAppealAction
import app.pantopus.android.data.api.models.place.TaxAppealPage
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.homes.HomeCopyLifecycle
import app.pantopus.android.ui.screens.mailbox.cards.activity
import app.pantopus.android.ui.screens.place.FullWidthShimmer
import app.pantopus.android.ui.screens.place.components.placeColumn
import app.pantopus.android.ui.screens.place.detail.PlaceDetailCard
import app.pantopus.android.ui.screens.place.detail.PlaceDetailHeader
import app.pantopus.android.ui.screens.plans.repeat.betweenDates
import app.pantopus.android.ui.screens.root.PullToRefreshUnderHeader
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderLayout
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderPage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * "Tax appeal": the page the side menu, Place and its Money page open. The server's cards, drawn as they come and in their
 * order. Parity: the web's `/app/tax-appeal` and iOS TaxAppealView.
 */
@Composable
fun TaxAppealScreen(
    onBack: () -> Unit,
    routes: TaxAppealRoutes,
    viewModel: TaxAppealViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    var ownDate by remember { mutableStateOf<TaxAppealAction?>(null) }
    val context = LocalContext.current
    val activity = context.activity()
    val toast = remember { ToastController() }
    // Read on arrival and on every return. Turning the phone isn't leaving.
    HomeCopyLifecycle(viewModel::load, { if (activity?.isChangingConfigurations != true) viewModel.leave() })
    LaunchedEffect(viewModel) { viewModel.message.collect { toast.error(it) } }
    PacketOpener(viewModel)

    val page = (state as? TaxAppealUiState.Loaded)?.page
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("taxAppeal.page")) {
        ScrollAwayHeaderLayout(
            header = { PlaceDetailHeader(page?.title ?: TAX_APPEAL_TITLE, page?.home?.address.orEmpty(), onBack) },
            modifier = Modifier.fillMaxSize(),
        ) { top ->
            PullToRefreshUnderHeader(refreshing, viewModel::refresh, top, Modifier.fillMaxSize()) {
                when (val current = state) {
                    TaxAppealUiState.Loading -> TaxAppealSkeleton(top)
                    is TaxAppealUiState.Error -> TaxAppealError(current.notYours, viewModel, Modifier.padding(top = top))
                    is TaxAppealUiState.Loaded ->
                        TaxAppealBody(current, busy, top, onPickHome = viewModel::open) { action ->
                            when (action.kind) {
                                "link" -> openTaxAppealLink(context, action.url)
                                "remind" -> if (!remind(context, action)) viewModel.say("No calendar app on this phone.")
                                "own_date" -> ownDate = action
                                "download" -> viewModel.download(action)
                                else -> routes.follow(action)
                            }
                        }
                }
            }
        }
        ToastHost(controller = toast)
    }

    ownDate?.let { action ->
        NoticeDateDialog(
            action = action,
            onUse = { date ->
                ownDate = null
                viewModel.use(date)
            },
            onDismiss = { ownDate = null },
        )
    }
}

/** Opens each downloaded packet once, while the page is still the one in front. */
@Composable
private fun PacketOpener(viewModel: TaxAppealViewModel) {
    val packet by viewModel.packet.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LaunchedEffect(packet) {
        val current = packet ?: return@LaunchedEffect
        val uri = keepPacket(context, current)
        when {
            viewModel.packet.value !== current -> Unit
            uri == null -> viewModel.packetFailed()
            else -> {
                viewModel.packetTaken()
                openPacket(context, uri)
            }
        }
    }
}

@Composable
internal fun TaxAppealBody(
    current: TaxAppealUiState.Loaded,
    busy: String?,
    top: Dp,
    onPickHome: (String) -> Unit,
    onAction: (TaxAppealAction) -> Unit,
) {
    val page = current.page
    val scroll = rememberScrollState()
    ScrollAwayHeaderPage(scroll)
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(scroll)
                .padding(top = top)
                .placeColumn()
                .padding(horizontal = Spacing.s4)
                .padding(top = Spacing.s1, bottom = Spacing.s10),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        page.tagline?.let {
            Text(
                it,
                fontSize = 17.sp,
                lineHeight = 23.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                modifier = Modifier.padding(horizontal = Spacing.s1),
            )
        }
        if (page.homes.size > 1) HomePicker(page, onPickHome)
        Column(
            modifier = Modifier.alpha(if (current.isStale) STALE else 1f),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            page.cards.forEach { TaxAppealCardView(card = it, busy = busy, enabled = !current.isStale, onAction = onAction) }
        }
        page.note?.let { PageNote(it) }
    }
}

/** What the page is and isn't: "Information, not tax or legal advice…". */
@Composable
private fun PageNote(text: String) {
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurfaceSunken)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(horizontal = 14.dp, vertical = Spacing.s3)
                .testTag("taxAppeal.note"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(PantopusIcon.Info, null, size = 15.dp, strokeWidth = 2f, tint = PantopusColors.appTextSecondary)
        Text(text, fontSize = 12.5.sp, lineHeight = 18.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.weight(1f))
    }
}

/** Which home the page is about, for a person with more than one. */
@Composable
private fun HomePicker(
    page: TaxAppealPage,
    onPick: (String) -> Unit,
) {
    var isOpen by remember { mutableStateOf(false) }
    val name = page.homes.firstOrNull { it.id == page.home?.id }?.name ?: page.home?.address ?: "Choose a home"
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s1),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "Home",
            fontSize = 13.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
            // The field says it.
            modifier = Modifier.clearAndSetSemantics {},
        )
        Box(modifier = Modifier.weight(1f, fill = false)) {
            Row(
                modifier =
                    Modifier
                        .clip(shape)
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, shape)
                        .clickable(role = Role.DropdownList) { isOpen = true }
                        .semantics { contentDescription = "Home, $name" }
                        .heightIn(min = Spacing.s12)
                        .padding(horizontal = 14.dp, vertical = Spacing.s2)
                        .testTag("taxAppeal.home"),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    name,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appText,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false).clearAndSetSemantics {},
                )
                PantopusIconImage(PantopusIcon.ChevronDown, null, size = 16.dp, strokeWidth = 2.25f, tint = PantopusColors.appTextSecondary)
            }
            DropdownMenu(expanded = isOpen, onDismissRequest = { isOpen = false }) {
                page.homes.forEach { home ->
                    val isShown = home.id == page.home?.id
                    DropdownMenuItem(
                        text = { Text(home.name) },
                        onClick = {
                            isOpen = false
                            if (!isShown) onPick(home.id)
                        },
                        trailingIcon = {
                            if (isShown) PantopusIconImage(PantopusIcon.Check, null, size = 16.dp, tint = PantopusColors.primary600)
                        },
                        modifier = Modifier.semantics { selected = isShown }.testTag("taxAppeal.home.${home.id}"),
                    )
                }
            }
        }
    }
}

@Composable
private fun TaxAppealError(
    notYours: Boolean,
    viewModel: TaxAppealViewModel,
    modifier: Modifier,
) {
    if (notYours) {
        ErrorState(
            headline = "This home isn't yours to open",
            message = "Open it for one of your own homes.",
            modifier = modifier.testTag("taxAppeal.error"),
            retryTitle = "Open my home",
            onRetry = { viewModel.open(null) },
        )
    } else {
        ErrorState(
            headline = "Tax appeal couldn't be loaded",
            message = "Try again in a moment.",
            modifier = modifier.testTag("taxAppeal.error"),
            onRetry = viewModel::load,
        )
    }
}

/** Loading: the page's own shape, shimmering. */
@Composable
private fun TaxAppealSkeleton(top: Dp) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(top = top)
                .placeColumn()
                .padding(horizontal = Spacing.s4)
                .padding(top = Spacing.s1)
                .semantics { contentDescription = "Loading Tax appeal" }
                .testTag("taxAppeal.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        repeat(SKELETON_CARDS) {
            PlaceDetailCard {
                Shimmer(width = 210.dp, height = 20.dp)
                Spacer(Modifier.height(Spacing.s3))
                FullWidthShimmer(height = 14.dp, cornerRadius = Radii.sm)
                Spacer(Modifier.height(Spacing.s2))
                FullWidthShimmer(height = 14.dp, cornerRadius = Radii.sm)
            }
        }
    }
}

/** "My notice gives a later date": Android's date picker, from the action's first day to its last. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NoticeDateDialog(
    action: TaxAppealAction,
    onUse: (LocalDate) -> Unit,
    onDismiss: () -> Unit,
) {
    val first = dayOf(action.min) ?: return
    val last = dayOf(action.max) ?: return
    val picker =
        rememberDatePickerState(
            initialDisplayedMonthMillis = first.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            yearRange = first.year..maxOf(first.year, last.year),
            selectableDates = remember(first, last) { betweenDates(first, last) },
        )
    val picked = picker.selectedDateMillis?.let { Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() }
    DatePickerDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag("taxAppeal.date"),
        confirmButton = {
            TextButton(
                onClick = { picked?.let(onUse) },
                enabled = picked != null,
                modifier = Modifier.testTag("taxAppeal.date.use"),
            ) { Text("Use this date") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    ) {
        DatePicker(
            state = picker,
            title = {
                Text(
                    "The date to file by, as printed on your notice",
                    modifier = Modifier.padding(start = Spacing.s6, end = Spacing.s3, top = Spacing.s4),
                )
            },
        )
    }
}

private const val SKELETON_CARDS = 3
private const val STALE = 0.6f
