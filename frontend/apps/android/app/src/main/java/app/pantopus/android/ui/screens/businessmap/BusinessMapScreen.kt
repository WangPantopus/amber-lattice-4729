@file:Suppress("MagicNumber")
@file:OptIn(ExperimentalFoundationApi::class, ExperimentalComposeUiApi::class)

package app.pantopus.android.ui.screens.businessmap

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.toSize
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.R
import app.pantopus.android.core.routing.MapsPlace
import app.pantopus.android.core.routing.openInMapsApp
import app.pantopus.android.data.businesses.BusinessBeaconEvent
import app.pantopus.android.data.businesses.BusinessBeaconSource
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.onHardwareEnter
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.screens.business_profile.BusinessServiceBooking
import app.pantopus.android.ui.screens.businesses.BusinessActionLink
import app.pantopus.android.ui.screens.businesses.BusinessActionRoutes
import app.pantopus.android.ui.screens.businesses.BusinessChat
import app.pantopus.android.ui.screens.businesses.rememberBusinessActionOpener
import app.pantopus.android.ui.screens.contentdetail.GigOpenChatEvent
import app.pantopus.android.ui.screens.feed.living.livingMapStyle
import app.pantopus.android.ui.screens.feed.reinvented.REINVENTED_PANEL
import app.pantopus.android.ui.screens.feed.reinvented.REINVENTED_SHEET_PEEK
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedHeight
import app.pantopus.android.ui.screens.feed.reinvented.ReinventedSheet
import app.pantopus.android.ui.screens.feed.reinvented.boxIn
import app.pantopus.android.ui.screens.feed.reinvented.reinventedPanel
import app.pantopus.android.ui.screens.feed.reinvented.reinventedSheetTop
import app.pantopus.android.ui.screens.feed.reinvented.rememberReinventedHalf
import app.pantopus.android.ui.screens.feed.reinvented.rememberReinventedSheet
import app.pantopus.android.ui.screens.feed.reinvented.topNow
import app.pantopus.android.ui.theme.BusinessMapPalette
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.rememberReduceMotion
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.CameraMoveStartedReason
import com.google.maps.android.compose.CameraPositionState
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapProperties
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.rememberCameraPositionState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** The screen's root, for UI tests and TalkBack's tree. */
const val BUSINESS_MAP_TAG = "businessMap"

/** The whole country, where the map opens while the person's place isn't known. */
private val COUNTRY = CameraPosition.fromLatLngZoom(LatLng(39.5, -98.35), 3.5f)
private const val GLIDE_MS = 1_200
private const val FLY_MS = 600

/** The frames it takes a new card or line to raise the sheet and the map to count it. */
private const val SHEET_COUNTS_FRAMES = 3

/** What a chosen pin needs over the sheet (its halo and the sources line) and under the top line. */
private val PIN_ROOM = 48.dp
private const val ZOOM_MS = 300

/** The top line: 12 dp from the top and the sides, 48 dp tall; the chips 10 dp under it (the approved screens). */
private val EDGE = 12.dp
private val LINE = 48.dp

/** The panel on a wide window: 12 dp from the window's edges (Pulse's numbers). */
private val PANEL_GAP = 12.dp

/**
 * The business map (founder, 2026-12-09, "reference the map of the Pulse screen, basically we want the same, just here
 * for businesses"): the map is the screen; on it the top line (the side menu button and the search box) with a row of
 * chips under it, locate and zoom at the right edge, and the list as Pulse's sheet with its three rests, moved only by
 * its header. At peek the deck shows one card per business; a pin opens its card in the sheet. From 700 dp wide the
 * list is a panel at the left, as on Pulse.
 */

/** Where a card's customer buttons go (Wave C, CONTRACT 11), as the business page's own do. */
data class BusinessMapCustomerRoutes(
    /** "Ask for a quote": the chat, the server's words waiting in its box. */
    val openQuoteChat: (GigOpenChatEvent) -> Unit = {},
    /** A service's times. */
    val bookService: (BusinessServiceBooking) -> Unit = {},
    /** A business's booking page, by its slug. */
    val bookTimes: (pageSlug: String) -> Unit = {},
)

@Composable
@Suppress("LongMethod", "CyclomaticComplexMethod", "LongParameterList") // The card's actions, the camera, the sheet, what floats over it.
fun BusinessMapScreen(
    onOpenMenu: () -> Unit,
    /** Back to the screen the map was opened from, in the side menu button's place; null when nothing is under the map. */
    onBack: (() -> Unit)? = null,
    onOpenBusiness: (String) -> Unit,
    /** Wave D: a business's page on one thing it sells; a null item opens it to order from. */
    onOpenItem: (businessId: String, itemId: String?) -> Unit = { id, _ -> onOpenBusiness(id) },
    onOpenChat: (BusinessChat) -> Unit,
    onClaim: (candidateId: String, name: String) -> Unit,
    /** Where a card's Ask for a quote and Book go (Wave C). */
    customer: BusinessMapCustomerRoutes = BusinessMapCustomerRoutes(),
    viewModel: BusinessMapViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val routes by rememberUpdatedState(customer)
    LaunchedEffect(viewModel) { viewModel.quoteChats.collect { routes.openQuoteChat(it) } }
    // Back from a business's live Moment: its card is read again, so one that ended or was muted there leaves it.
    var watchedMoment by remember { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_RESUME && watchedMoment) {
                    watchedMoment = false
                    viewModel.refreshCard()
                }
            }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    var note by remember { mutableStateOf<ToastMessage?>(null) }
    LaunchedEffect(viewModel) { viewModel.notes.collect { note = ToastMessage(it) } }
    LaunchedEffect(note) {
        if (note != null) {
            delay(2_500)
            note = null
        }
    }
    var reporting by remember { mutableStateOf<Pair<String, String>?>(null) }
    var suggesting by remember { mutableStateOf(false) }
    val message =
        rememberBusinessActionOpener(
            routes = BusinessActionRoutes(openBusiness = onOpenBusiness, openChat = onOpenChat),
            onProblem = { note = ToastMessage(it) },
        )
    val actions =
        remember(context, message) {
            // Wave F §4.1: each customer button on a Pantopus business's card counts one tap for it, fire-and-forget
            // (the view-model sends nothing for a listing that isn't on Pantopus), before the phone's own app opens.
            BusinessCardActions(
                call = { phone ->
                    viewModel.tapped(BusinessBeaconEvent.Call)
                    context.open(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone")))
                },
                website = {
                        url ->
                    viewModel.tapped(BusinessBeaconEvent.Website)
                    context.open(Intent(Intent.ACTION_VIEW, Uri.parse(if (url.startsWith("http")) url else "https://$url")))
                },
                directions = { name, point, address ->
                    viewModel.tapped(BusinessBeaconEvent.Directions)
                    context.openInMapsApp(
                        if (point != null) {
                            MapsPlace.point(point.latitude, point.longitude, name)
                        } else {
                            MapsPlace.words(address ?: name, showsWay = address != null)
                        },
                    )
                },
                invite = { name ->
                    context.shareText("${InviteLinks.BUSINESS_INVITE_MESSAGE} ${InviteLinks.businessInviteUrl(name)}", "Invite to Pantopus")
                },
                claim = onClaim,
                report = { id, name -> reporting = id to name },
                message = { b ->
                    viewModel.tapped(BusinessBeaconEvent.Message)
                    message(
                        BusinessActionLink(
                            type = "message",
                            id = null,
                            businessId = b.id,
                            businessName = b.name,
                            source = BusinessBeaconSource.BusinessMap.key,
                        ),
                    )
                },
                follow = viewModel::follow,
                openPage = onOpenBusiness,
                openItem = onOpenItem,
                close = viewModel::closeCard,
                retry = viewModel::retryCard,
                askQuote = viewModel::askForQuote,
                bookService = {
                    viewModel.tapped(BusinessBeaconEvent.Book)
                    routes.bookService(it)
                },
                bookPage = {
                    viewModel.tapped(BusinessBeaconEvent.Book)
                    routes.bookTimes(it)
                },
                watching = { watchedMoment = true },
            )
        }

    val camera =
        rememberCameraPositionState {
            position = state.center?.let { CameraPosition.fromLatLngZoom(it.latLng(), state.openZoom) } ?: COUNTRY
        }
    // A flight is under way from the moment it is asked for until it lands.
    val flying = remember { mutableStateOf(false) }
    LaunchedEffect(viewModel, camera) {
        viewModel.flights.collect { flight ->
            flying.value = true
            // The card or the line that came with it brings the sheet up: the map lands in the middle of what stays open.
            repeat(SHEET_COUNTS_FRAMES) { withFrameNanos { } }
            val at = flight.point.latLng()
            val update = flight.zoom?.let { CameraUpdateFactory.newLatLngZoom(at, it) } ?: CameraUpdateFactory.newLatLng(at)
            runCatching { camera.animate(update, FLY_MS) }
            flying.value = false
        }
    }
    // Opened on a place, its card is up from the first frame, and its pin above it.
    var height by rememberSaveable { mutableStateOf(if (state.card != null) ReinventedHeight.Middle else ReinventedHeight.Map) }
    // A pin opens its card in the sheet: up from peek to half, so the card is seen. So does a search that had to look further
    // out: the line over its rows says so.
    val raise = { if (height == ReinventedHeight.Map) height = ReinventedHeight.Middle }
    OnceForEach(state.card?.pin?.key, raise)
    OnceForEach(state.list.closest, raise)
    val focusManager = LocalFocusManager.current
    BackHandler(enabled = state.suggestOpen || state.card != null || height == ReinventedHeight.List) {
        when {
            state.suggestOpen -> {
                viewModel.setSuggestOpen(false)
                focusManager.clearFocus()
            }
            state.card != null -> viewModel.closeCard()
            else -> height = ReinventedHeight.Middle
        }
    }

    BoxWithConstraints(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .semantics { testTagsAsResourceId = true }
                .testTag(BUSINESS_MAP_TAG),
    ) {
        val wide = reinventedPanel(maxWidth)
        val full = maxHeight
        var headerPx by remember { mutableIntStateOf(0) }
        val header = with(LocalDensity.current) { headerPx.toDp() }
        val map: @Composable (PaddingValues) -> Unit = { padding ->
            BusinessGoogleMap(state, camera, padding, viewModel, flying)
        }
        val body: @Composable (Modifier) -> Unit = { modifier ->
            BusinessSheetBody(
                state = state,
                viewModel = viewModel,
                actions = actions,
                modifier = modifier.firstTapClosesKeyboard(),
                onSuggestBusiness = { suggesting = true },
            )
        }
        val headerEnd: @Composable () -> Unit = { if (state.card != null) CloseCard(viewModel::closeCard) }
        if (wide) {
            WideLayout(height, { height = it }, full, header, state.line, map, body, headerEnd)
        } else {
            PhoneLayout(height, { height = it }, full, header, state, viewModel, map, body, headerEnd)
        }
        // The top line and the chips, over everything but the full sheet's own header.
        TopLine(
            state = state,
            viewModel = viewModel,
            onOpenMenu = onOpenMenu,
            onBack = onBack,
            width = if (wide) REINVENTED_PANEL else null,
            modifier = Modifier.onSizeChanged { headerPx = it.height },
        )
        if (height != ReinventedHeight.List || wide) {
            EdgeButtons(camera, viewModel, top = header + EDGE, moving = camera.isMoving)
        }
        if (state.searchHere && (height != ReinventedHeight.List || wide)) {
            SearchThisArea(viewModel::searchHere, Modifier.align(Alignment.TopCenter).padding(top = header + EDGE))
        }
        if (state.suggestOpen) {
            BusinessMapSuggestOverlay(
                query = state.typed,
                suggestions = state.suggestions,
                loading = state.suggestLoading,
                problem = state.suggestProblem,
                recents = state.recents,
                actions =
                    BusinessMapSuggestActions(
                        onPick = { item ->
                            focusManager.clearFocus()
                            viewModel.pickSuggestion(item)
                        },
                        onPickRecent = { recent ->
                            focusManager.clearFocus()
                            viewModel.pickRecent(recent)
                        },
                        onClearRecents = viewModel::clearRecents,
                        onSubmit = {
                            focusManager.clearFocus()
                            viewModel.enter(onlyAddress = true)
                        },
                        onRetry = viewModel::retrySuggestions,
                    ),
                modifier =
                    Modifier
                        .then(if (wide) Modifier.width(REINVENTED_PANEL) else Modifier.fillMaxWidth())
                        .padding(top = EDGE + LINE + 6.dp, start = EDGE, end = EDGE),
            )
        }
        note?.let { Toast(it, modifier = Modifier.align(Alignment.BottomCenter).padding(16.dp).padding(bottom = REINVENTED_SHEET_PEEK)) }
    }
    reporting?.let { (id, name) ->
        BusinessReportSheet(
            name = name,
            onSend = { kind, words ->
                viewModel.report(id, kind, words)
                reporting = null
            },
            onDismiss = { reporting = null },
        )
    }
    if (suggesting) {
        BusinessSuggestSheet(
            initialName = state.searched,
            near = state.regionCenter,
            onSubmit = { request -> viewModel.submitMissingBusiness(request) },
            onDismiss = { suggesting = false },
        )
    }
}

/** Runs [act] when [key] becomes another one; not again for the same one after coming back to this page. */
@Composable
private fun OnceForEach(
    key: String?,
    act: () -> Unit,
) {
    var done by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(key) {
        if (key != null && key != done) act()
        done = key
    }
}

/** The phone: the map, the sheet over it at its three rests, the deck at peek and the sources line over the sheet. */
@Composable
@Suppress("LongParameterList")
private fun BoxScope.PhoneLayout(
    height: ReinventedHeight,
    onHeight: (ReinventedHeight) -> Unit,
    full: Dp,
    header: Dp,
    state: BusinessMapState,
    viewModel: BusinessMapViewModel,
    map: @Composable (PaddingValues) -> Unit,
    body: @Composable (Modifier) -> Unit,
    headerEnd: @Composable () -> Unit,
) {
    val density = LocalDensity.current
    val (half, placed) = rememberReinventedHalf()
    Box(Modifier.matchParentSize().then(placed))
    val sheet = rememberReinventedSheet(height, onHeight, header, full, half)
    val settled = sheet.settledValue
    // Where the sheet rests, or is on its way to when the screen itself raises it.
    val covered =
        with(density) { full - reinventedSheetTop(height, header.toPx(), full.toPx(), REINVENTED_SHEET_PEEK.toPx(), half).toDp() }
    map(PaddingValues(top = minOf(header, (full - covered) / 2), bottom = covered))
    ReinventedSheet(
        sheet = sheet,
        top = header,
        full = full,
        line = state.line,
        headerEnd = { headerEnd() },
        list = body,
        half = half,
        lineDim = state.mapReading || state.list.loading,
    )
    val atPeek = settled == ReinventedHeight.Map && sheet.targetValue == ReinventedHeight.Map
    // The sources line rides on the sheet's top edge; at peek the deck stands over it.
    state.attribution?.takeIf { settled != ReinventedHeight.List }?.let { words ->
        SourcesLine(
            words,
            Modifier
                .align(Alignment.TopEnd)
                .offset { IntOffset(0, (sheet.topNow() - with(density) { SOURCES_LIFT.toPx() }).roundToInt()) }
                .padding(end = EDGE),
        )
    }
    if (atPeek && state.card == null) {
        BusinessPeekDeck(
            pins = state.deck,
            origin = state.distanceOrigin,
            onFocus = viewModel::focus,
            onOpen = { viewModel.open(it, glide = true) },
            modifier =
                Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = REINVENTED_SHEET_PEEK + SOURCES_LIFT + 4.dp)
                    .firstTapClosesKeyboard(),
        )
    }
}

private val SOURCES_LIFT = 20.dp

/** A wide window: the map behind, the list as a panel at the left (380 dp, 12 dp in), folded away by its header. */
@Composable
@Suppress("LongParameterList")
private fun BoxScope.WideLayout(
    height: ReinventedHeight,
    onHeight: (ReinventedHeight) -> Unit,
    full: Dp,
    header: Dp,
    line: String,
    map: @Composable (PaddingValues) -> Unit,
    body: @Composable (Modifier) -> Unit,
    headerEnd: @Composable () -> Unit,
) {
    val open = height != ReinventedHeight.Map
    val left = if (open) REINVENTED_PANEL + PANEL_GAP * 2 else 0.dp
    map(PaddingValues(start = left, top = header))
    val shape = RoundedCornerShape(20.dp)
    val panelHeight = if (open) full - header - PANEL_GAP * 2 else REINVENTED_SHEET_PEEK
    Column(
        modifier =
            Modifier
                .padding(start = PANEL_GAP, top = header + PANEL_GAP)
                .width(REINVENTED_PANEL)
                .height(panelHeight.coerceAtLeast(REINVENTED_SHEET_PEEK))
                .shadow(8.dp, shape)
                .clip(shape)
                .background(PantopusColors.appBg.copy(alpha = 0.96f))
                .testTag("businessMap.panel"),
    ) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(REINVENTED_SHEET_PEEK)
                    .clickable(role = Role.Button) { onHeight(if (open) ReinventedHeight.Map else ReinventedHeight.Middle) }
                    .semantics(
                        mergeDescendants = true,
                    ) { contentDescription = "$line. ${if (open) "Put the list away" else "Show the list"}" }
                    .padding(start = 16.dp, end = 12.dp)
                    .testTag("businessMap.panel.header"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                line,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            headerEnd()
            PantopusIconImage(
                icon = if (open) PantopusIcon.ChevronLeft else PantopusIcon.ChevronRight,
                contentDescription = null,
                size = 18.dp,
                tint = PantopusColors.appTextSecondary,
            )
        }
        if (open) body(Modifier.fillMaxWidth().weight(1f))
    }
}

/** Google's map, the pins over it, and each rest read. */
@Composable
private fun BusinessGoogleMap(
    state: BusinessMapState,
    camera: CameraPositionState,
    padding: PaddingValues,
    viewModel: BusinessMapViewModel,
    flying: State<Boolean>,
) {
    val context = LocalContext.current
    var size by remember { mutableStateOf(IntSize.Zero) }
    var ready by remember { mutableStateOf(false) }
    LaunchedEffect(size) {
        if (ready || size.width <= 0) return@LaunchedEffect
        repeat(600) {
            if (camera.projection != null) {
                ready = true
                return@LaunchedEffect
            }
            withFrameNanos { }
        }
    }
    val centered = rememberCentered(state, camera, ready)
    if (ready) KeepCardPinInSight(state.card?.pin?.point, camera, padding, size, flying, viewModel::glideTo)
    // Each rest reads the whole map the screen shows (under the top line and the sheet too), as Pulse's does; nothing
    // is read for the far view on the way to the person's place.
    LaunchedEffect(camera.isMoving, flying.value, ready, centered, size) {
        // Until the map's own flight has landed, a rest is only the sheet making room for it.
        val resting = !camera.isMoving && !flying.value && ready && centered
        if (!resting || size.width <= 0) return@LaunchedEffect
        val box = camera.boxIn(0f, 0f, size.width.toFloat(), size.height.toFloat()) ?: return@LaunchedEffect
        viewModel.moved(box, camera.position.zoom)
    }
    val dark = isSystemInDarkTheme()
    val located = locationAllowed(context)
    val properties =
        remember(context, dark, located) {
            MapProperties(isMyLocationEnabled = located, mapStyleOptions = livingMapStyle(context, dark, R.raw.nearby_map_style))
        }
    val ui =
        remember {
            MapUiSettings(myLocationButtonEnabled = false, zoomControlsEnabled = false, compassEnabled = false, mapToolbarEnabled = false)
        }
    Box(Modifier.fillMaxSize().onSizeChanged { size = it }.testTag("businessMap.map")) {
        GoogleMap(
            modifier = Modifier.fillMaxSize().semantics { contentDescription = "Map of businesses" },
            cameraPositionState = camera,
            properties = properties,
            uiSettings = ui,
            contentPadding = padding,
            onMapLoaded = { ready = true },
        )
        if (ready) {
            BusinessMapPins(
                state = state,
                camera = camera,
                chosen = state.card?.pin?.key ?: state.focused,
                onPin = { viewModel.open(it) },
                onCell = viewModel::openCell,
                onPantopusGroup = viewModel::openPantopusGroup,
            )
        }
    }
}

/**
 * As on the iPhone, the sheet that comes up for a card (or a panel beside it) never leaves the card's own pin under it:
 * the map glides until the pin stands in the part left open. A pin in the open stays where it is, and so does one a hand
 * is moving.
 */
@Composable
@Suppress("LongParameterList") // The pin, the map and what covers it, and the way there.
private fun KeepCardPinInSight(
    pin: ReinventedPoint?,
    camera: CameraPositionState,
    padding: PaddingValues,
    size: IntSize,
    flying: State<Boolean>,
    glideTo: (ReinventedPoint) -> Unit,
) {
    val point by rememberUpdatedState(pin)
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    LaunchedEffect(padding, size) {
        if (camera.isMoving && camera.cameraMoveStartedReason == CameraMoveStartedReason.GESTURE) return@LaunchedEffect
        // A flight lands in the open part by itself.
        snapshotFlow { flying.value || camera.isMoving }.first { !it }
        val at = point ?: return@LaunchedEffect
        val spot = camera.projection?.toScreenLocation(at.latLng()) ?: return@LaunchedEffect
        val open =
            with(density) {
                Rect(
                    left = padding.calculateLeftPadding(direction).toPx(),
                    top = (padding.calculateTopPadding() + PIN_ROOM).toPx(),
                    right = size.width - padding.calculateRightPadding(direction).toPx(),
                    bottom = size.height - (padding.calculateBottomPadding() + PIN_ROOM).toPx(),
                )
            }
        val here = Offset(spot.x.toFloat(), spot.y.toFloat())
        val onMap = Rect(Offset.Zero, size.toSize()).contains(here)
        if (onMap && !open.isEmpty && !open.contains(here)) glideTo(at)
    }
}

/**
 * True once the map is where it opens: made on the person's place, it is there; made on the country, it glides to the
 * place once known, and never again (a hand on the map first keeps it where it was put). With no place at all it reads
 * where it is.
 */
@Composable
private fun rememberCentered(
    state: BusinessMapState,
    camera: CameraPositionState,
    ready: Boolean,
): Boolean {
    var centered by rememberSaveable { mutableStateOf(camera.position != COUNTRY) }
    val still = rememberReduceMotion()
    // As Pulse's: nothing moves until the map is there to move.
    LaunchedEffect(state.center, state.looked, ready) {
        if (centered || !ready) return@LaunchedEffect
        // Moved by hand already, still moving or not: it stays where the person put it.
        if (camera.cameraMoveStartedReason == CameraMoveStartedReason.GESTURE) {
            centered = true
            return@LaunchedEffect
        }
        val center = state.center
        if (center == null) {
            if (state.looked) centered = true
            return@LaunchedEffect
        }
        val there = CameraUpdateFactory.newLatLngZoom(center.latLng(), state.openZoom)
        // Done when the glide ends or a hand stops it; left unfinished (the screen went away), it goes on next time.
        try {
            if (still) camera.move(there) else camera.animate(there, GLIDE_MS)
        } finally {
            if (isActive) centered = true
        }
    }
    return centered
}

/** Back or the side menu button, and the search box on one line, the chips under it. */
@Composable
@Suppress("LongMethod", "LongParameterList") // The first button, the search box with its ✕, and the chips under them.
private fun TopLine(
    state: BusinessMapState,
    viewModel: BusinessMapViewModel,
    onOpenMenu: () -> Unit,
    onBack: (() -> Unit)?,
    width: Dp?,
    modifier: Modifier,
) {
    val focus = LocalFocusManager.current
    val search = {
        viewModel.enter()
        focus.clearFocus()
    }
    Column(
        modifier = modifier.then(if (width != null) Modifier.width(width + EDGE * 2) else Modifier.fillMaxWidth()).padding(top = EDGE),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.fillMaxWidth().padding(horizontal = EDGE), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val round = CircleShape
            Box(
                modifier =
                    Modifier
                        .size(LINE)
                        .shadow(6.dp, round, ambientColor = BusinessMapPalette.ink, spotColor = BusinessMapPalette.ink)
                        .clip(round)
                        .background(PantopusColors.appSurface)
                        .clickable(role = Role.Button, onClick = onBack ?: onOpenMenu)
                        .semantics { contentDescription = if (onBack != null) "Back" else "Open the menu" }
                        .testTag(if (onBack != null) "businessMap.back" else "businessMap.menu"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = if (onBack != null) PantopusIcon.ChevronLeft else PantopusIcon.Menu,
                    contentDescription = null,
                    size = 20.dp,
                    tint = PantopusColors.appText,
                )
            }
            val pill = RoundedCornerShape(percent = 50)
            Row(
                modifier =
                    Modifier
                        .weight(1f)
                        .heightIn(min = LINE)
                        .shadow(6.dp, pill, ambientColor = BusinessMapPalette.ink, spotColor = BusinessMapPalette.ink)
                        .clip(pill)
                        .background(PantopusColors.appSurface)
                        .keepsKeyboard()
                        .padding(start = 16.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (state.entering) {
                    CircularProgressIndicator(color = PantopusColors.primary600, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                } else {
                    PantopusIconImage(
                        icon = PantopusIcon.Search,
                        contentDescription = null,
                        size = 18.dp,
                        tint = PantopusColors.appTextSecondary,
                    )
                }
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (state.typed.isEmpty()) {
                        Text(
                            if (state.showsItems) "Sourdough, haircut, dog food…" else "Search businesses, services, or addresses…",
                            fontSize = 15.sp,
                            color = PantopusColors.appTextMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    BasicTextField(
                        value = state.typed,
                        onValueChange = viewModel::type,
                        singleLine = true,
                        textStyle = TextStyle(fontSize = 15.sp, color = PantopusColors.appText),
                        cursorBrush = SolidColor(PantopusColors.primary600),
                        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { search() }),
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .onHardwareEnter(search)
                                .onFocusChanged { viewModel.setSuggestOpen(it.isFocused) }
                                .semantics { contentDescription = "Search businesses" }
                                .testTag("businessMap.search"),
                    )
                }
                if (state.typed.isNotEmpty()) {
                    Box(
                        modifier =
                            Modifier
                                .size(44.dp)
                                .clip(CircleShape)
                                .clickable(role = Role.Button) {
                                    viewModel.clearSearch()
                                    focus.clearFocus()
                                }.semantics { contentDescription = "Clear the search" }
                                .testTag("businessMap.search.clear"),
                        contentAlignment = Alignment.Center,
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.X,
                            contentDescription = null,
                            size = 18.dp,
                            tint = PantopusColors.appTextSecondary,
                        )
                    }
                }
            }
        }
        BusinessChips(state.filters, viewModel, showsItems = state.showsItems)
        state.searchedAddress?.let { located ->
            BusinessMapAddressPill(
                address = located,
                onClear = viewModel::clearSearchedAddress,
                modifier = Modifier.padding(horizontal = EDGE),
            )
        }
    }
}

/** "Search this area", after the map moved away from where the search looked. */
@Composable
private fun SearchThisArea(
    onClick: () -> Unit,
    modifier: Modifier,
) {
    val pill = RoundedCornerShape(percent = 50)
    Row(
        modifier =
            modifier
                .heightIn(min = 44.dp)
                .shadow(6.dp, pill, ambientColor = BusinessMapPalette.ink, spotColor = BusinessMapPalette.ink)
                .clip(pill)
                .background(PantopusColors.appSurface)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 16.dp, vertical = 10.dp)
                .testTag("businessMap.searchThisArea"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.RefreshCw, contentDescription = null, size = 16.dp, tint = PantopusColors.primary600)
        Text("Search this area", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary700)
    }
}

/** The right edge: locate me and zoom, small round glass buttons as Pulse's rail; faded while the map moves. */
@Composable
private fun BoxScope.EdgeButtons(
    camera: CameraPositionState,
    viewModel: BusinessMapViewModel,
    top: Dp,
    moving: Boolean,
) {
    val scope = rememberCoroutineScope()
    val fade by animateFloatAsState(if (moving) 0.4f else 1f, label = "edge")
    Column(
        modifier = Modifier.align(Alignment.TopEnd).padding(top = top, end = 8.dp).alpha(fade).testTag("businessMap.edge"),
    ) {
        EdgeButton(PantopusIcon.LocateFixed, "Show where I am", "businessMap.rail.locate") { viewModel.locate() }
        EdgeButton(PantopusIcon.Plus, "Zoom in", "businessMap.rail.zoomIn") {
            scope.launch { runCatching { camera.animate(CameraUpdateFactory.zoomIn(), ZOOM_MS) } }
        }
        EdgeButton(PantopusIcon.Minus, "Zoom out", "businessMap.rail.zoomOut") {
            scope.launch { runCatching { camera.animate(CameraUpdateFactory.zoomOut(), ZOOM_MS) } }
        }
    }
}

/** A 36 dp circle of glass in a 44 dp touch box (Pulse's rail button). */
@Composable
private fun EdgeButton(
    icon: PantopusIcon,
    words: String,
    tag: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { contentDescription = words }
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier =
                Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.appSurface.copy(alpha = 0.92f))
                    .border(1.dp, PantopusColors.appBorder.copy(alpha = 0.7f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, strokeWidth = 2.2f, tint = PantopusColors.appText)
        }
    }
}

/** ✕ in the sheet's header while a card is open: back to the list. */
@Composable
private fun CloseCard(onClose: () -> Unit) {
    Box(
        modifier =
            Modifier
                .size(44.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onClose)
                .semantics { contentDescription = "Close the card" }
                .testTag("businessMap.closeCard"),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
    }
}

/** Where the listings come from, small, at the map's right edge. */
@Composable
private fun SourcesLine(
    words: String,
    modifier: Modifier,
) {
    Text(
        words,
        fontSize = 10.sp,
        color = PantopusColors.appTextSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier =
            modifier
                .widthIn(max = 320.dp)
                .wrapContentWidth(Alignment.End)
                .background(PantopusColors.appSurface.copy(alpha = 0.8f), RoundedCornerShape(4.dp))
                .padding(horizontal = 4.dp, vertical = 1.dp)
                .testTag("businessMap.sources"),
    )
}

private fun Context.open(intent: Intent) {
    try {
        startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        // No app on the phone can do it: nothing happens, as elsewhere in the app.
    }
}

/** The blue dot shows only where the person let Pantopus see their location. */
private fun locationAllowed(context: Context): Boolean =
    listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any {
        ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
    }

private fun ReinventedPoint.latLng(): LatLng = LatLng(latitude, longitude)
