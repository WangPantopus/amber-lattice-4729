@file:Suppress(
    "MagicNumber",
    "LongMethod",
    "PackageNaming",
    "TooManyFunctions",
    "LongParameterList",
    "ComplexMethod",
)

package app.pantopus.android.ui.screens.business_profile

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.pantopus.android.core.routing.MapsPlace
import app.pantopus.android.core.routing.openInMapsApp
import app.pantopus.android.data.api.models.businesses.BusinessEndorsementsDto
import app.pantopus.android.data.api.models.plans.PlanDto
import app.pantopus.android.data.api.models.saved_places.SavedPlaceDto
import app.pantopus.android.data.businesses.BusinessBeaconEvent
import app.pantopus.android.data.businesses.BusinessBeaconSource
import app.pantopus.android.data.orders.StorefrontBag
import app.pantopus.android.ui.components.AvatarWithIdentityRing
import app.pantopus.android.ui.components.BizBannerHeader
import app.pantopus.android.ui.components.BizStatusBadge
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.GalleryStrip
import app.pantopus.android.ui.components.GalleryTile
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.IdentityPillar
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.components.MapPreview
import app.pantopus.android.ui.components.RatingDistribution
import app.pantopus.android.ui.components.RefreshFailedLine
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.VerifiedBadge
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.business_profile.components.ActionBar
import app.pantopus.android.ui.screens.business_profile.components.BizStarGlyph
import app.pantopus.android.ui.screens.business_profile.components.CategoryRow
import app.pantopus.android.ui.screens.business_profile.components.EmptyBlock
import app.pantopus.android.ui.screens.business_profile.components.HoursTable
import app.pantopus.android.ui.screens.business_profile.components.OtherLocationCards
import app.pantopus.android.ui.screens.business_profile.components.ProfileActionPills
import app.pantopus.android.ui.screens.business_profile.components.ServicesList
import app.pantopus.android.ui.screens.business_profile.components.StatStrip
import app.pantopus.android.ui.screens.business_profile.storefront.LocalSearchPickup
import app.pantopus.android.ui.screens.business_profile.storefront.ReplaceBagDialog
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontActions
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontBagBar
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontBagViewModel
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontCheckoutHost
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontItemSheet
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontMenu
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontMenuPlace
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontOpening
import app.pantopus.android.ui.screens.business_profile.storefront.SuggestedStep
import app.pantopus.android.ui.screens.business_profile.storefront.placeFor
import app.pantopus.android.ui.screens.business_profile.storefront.placeOf
import app.pantopus.android.ui.screens.business_profile.storefront.suggestedStep
import app.pantopus.android.ui.screens.business_profile.storefront.wantedIds
import app.pantopus.android.ui.screens.businesses.claim.ClaimTrustLines
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.RepliedBox
import app.pantopus.android.ui.screens.businesses.ways.LocalServiceWayOpener
import app.pantopus.android.ui.screens.businesses.ways.ServiceWayActions
import app.pantopus.android.ui.screens.businesses.ways.ServiceWaysSheets
import app.pantopus.android.ui.screens.businesses.ways.rememberServiceWayOpener
import app.pantopus.android.ui.screens.contentdetail.GigOpenChatEvent
import app.pantopus.android.ui.screens.crewday.mine.BusinessCrewDays
import app.pantopus.android.ui.screens.inbox.items.SendInChat
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.profile.ReportUserSheet
import app.pantopus.android.ui.screens.reviews.BusinessReviewSheetHost
import app.pantopus.android.ui.screens.reviews.BusinessReviewViewModel
import app.pantopus.android.ui.screens.reviews.PaidCustomerPill
import app.pantopus.android.ui.screens.rewards.GiftCardOffer
import app.pantopus.android.ui.screens.rewards.GiftCardPurchaseHost
import app.pantopus.android.ui.screens.rewards.PunchCard
import app.pantopus.android.ui.screens.saved.LocalSavedProducts
import app.pantopus.android.ui.screens.saved.SavedDoor
import app.pantopus.android.ui.screens.saved.SavedProducts
import app.pantopus.android.ui.screens.saved.SavedProductsViewModel
import app.pantopus.android.ui.screens.saved.showing
import app.pantopus.android.ui.screens.saved_places.PendingSavePlace
import app.pantopus.android.ui.screens.saved_places.SaveBookmarkButton
import app.pantopus.android.ui.screens.saved_places.SavePlaceSheet
import app.pantopus.android.ui.screens.saved_places.SavedPlaceUndo
import app.pantopus.android.ui.screens.saved_places.SavedPlacesStoreViewModel
import app.pantopus.android.ui.screens.saved_places.SavedPlacesToast
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.media.MediaViewerDialog
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.screens.shared.media.PostMediaKind
import app.pantopus.android.ui.screens.tables.AskForTable
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

/**
 * A10.6 — public Business Profile, reshaped (B3.1) from the old tabbed
 * layout to a single-scroll sectioned design. Mirrors iOS: a
 * `BizBannerHeader` + stat strip, category chips, then About / Hours /
 * Service area / Services / Recent work / Reviews sections over a sticky
 * Contact + Book (or Call) dock, with floating controls over the banner.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BusinessProfileScreen(
    onBack: () -> Unit,
    onOpenMessages: (GigOpenChatEvent) -> Unit = {},
    /** Host opens the share sheet with this text. */
    onShare: (String) -> Unit = {},
    onOpenWebsite: (String) -> Unit = {},
    onBook: () -> Unit = {},
    onEdit: () -> Unit = {},
    /** Opens one of the business's upcoming plans (Plans with businesses, B6). */
    onOpenPlan: (String) -> Unit = {},
    /** Opens a service's times ("Book", Wave C). */
    onBookService: (BusinessServiceBooking) -> Unit = {},
    /** Opens the business's booking page, by its slug (the dock's "Book", Wave C). */
    onBookTimes: (pageSlug: String) -> Unit = {},
    /** Opens paying the business at its counter, by its username ("Pay"). */
    onPay: (username: String) -> Unit = {},
    /** "How was your visit?" opened this page: the review sheet comes up once the server says there is one to write. */
    openReview: Boolean = false,
    /** What opened this page to order from (Wave D): an item, the bag, a mail coupon. */
    opening: StorefrontOpening = StorefrontOpening(),
    /** An order was placed: its tracker, by the order's id. */
    onOpenOrder: (String) -> Unit = {},
    /** A table was asked for: its own page, by the request's id. */
    onOpenTable: ((String) -> Unit)? = null,
    /** Where the person verifies their home, for pay at pickup. */
    onVerifyHome: () -> Unit = {},
    /** Opens a Crew Day's invitation by its code, or asks this business ([askForCrewDay]: its id and name) for one. */
    onOpenCrewDay: ((code: String) -> Unit)? = null,
    askForCrewDay: (businessId: String, name: String) -> Unit = { _, _ -> },
    viewModel: BusinessProfileViewModel = hiltViewModel(),
    review: BusinessReviewViewModel = hiltViewModel(),
    savedPlacesStore: SavedPlacesStoreViewModel = hiltViewModel(),
    endorsements: BusinessEndorsementsViewModel = hiltViewModel(),
    bagViewModel: StorefrontBagViewModel = hiltViewModel(),
    productSaves: SavedProductsViewModel = hiltViewModel(),
) {
    // "Order again" brings its order through the bag, not through the page's address.
    @Suppress("NAME_SHADOWING")
    val opening = remember(opening) { bagViewModel.with(opening) }
    val productSavesUi by productSaves.ui.collectAsStateWithLifecycle()
    val savedProducts = remember(productSavesUi) { SavedProducts(productSavesUi.ids, productSavesUi.notice, productSaves::toggle) }
    var marked by rememberSaveable { mutableStateOf<String?>(null) }
    // What of an order isn't sold any more, said on the page when nothing went into the bag.
    var goneWords by remember { mutableStateOf<String?>(null) }
    val bag by bagViewModel.bag.collectAsStateWithLifecycle()
    var choosing by rememberSaveable { mutableStateOf<String?>(null) }
    var searchPlaceId by rememberSaveable { mutableStateOf<String?>(null) }
    var showsBag by rememberSaveable { mutableStateOf(false) }
    var askedPickupAt by rememberSaveable { mutableStateOf<String?>(null) }
    var buysGiftCard by rememberSaveable { mutableStateOf(false) }
    var opened by rememberSaveable { mutableStateOf(false) }
    var looksFor by rememberSaveable { mutableStateOf<String?>(null) }
    var couldNotFind by rememberSaveable { mutableStateOf(false) }
    // Pantopus suggested ordering here: a bag started on this visit says so.
    val orderWayIn = if (opening.suggested == null) viewModel.wayIn else StorefrontBag.SUGGESTED
    var asksToReplace by rememberSaveable { mutableStateOf(false) }
    var linkMissing by rememberSaveable { mutableStateOf<String?>(null) }
    var replacing by remember { mutableStateOf<Job?>(null) }
    // Whoever opened the link: what it brings never goes into somebody else's bag.
    var linkOwner by rememberSaveable { mutableStateOf<String?>(null) }
    // The page's own: the question's would end with it, and "Replace" with nothing done.
    val scope = rememberCoroutineScope()
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast by viewModel.toastMessage.collectAsStateWithLifecycle()
    val showOverflow by viewModel.showOverflow.collectAsStateWithLifecycle()
    val namedPage by viewModel.namedPage.collectAsStateWithLifecycle()
    val upcomingPlans by viewModel.upcomingPlans.collectAsStateWithLifecycle()
    val savedPlaces by savedPlacesStore.saved.collectAsStateWithLifecycle()
    val pendingSave by savedPlacesStore.pendingSave.collectAsStateWithLifecycle()
    val undo by savedPlacesStore.undo.collectAsStateWithLifecycle()
    val savedPlacesToast by savedPlacesStore.toast.collectAsStateWithLifecycle()
    val sheetState = rememberModalBottomSheetState()
    var showReportSheet by remember { mutableStateOf(false) }
    var reportedReview by remember { mutableStateOf<String?>(null) }
    var showsAllReviews by rememberSaveable { mutableStateOf(false) }
    var showsEndorse by rememberSaveable { mutableStateOf(false) }
    val endorsing by endorsements.ui.collectAsStateWithLifecycle()
    val actions by viewModel.actions.collectAsStateWithLifecycle()
    val reviewCheck by review.eligibility.collectAsStateWithLifecycle()
    var reviewOpened by rememberSaveable { mutableStateOf(false) }
    val loadedId = (state as? BusinessProfileUiState.Loaded)?.content?.businessId
    // The loaded page's dock, so the toasts stay above it once large text makes it taller. The designed offsets
    // already clear it at normal sizes.
    var dockHeightPx by remember { mutableIntStateOf(0) }
    val density = LocalDensity.current
    val dockHeight = if (state is BusinessProfileUiState.Loaded) with(density) { dockHeightPx.toDp() } else 0.dp

    fun aboveDock(designed: Dp): Dp = maxOf(designed, dockHeight + Spacing.s2)

    LaunchedEffect(Unit) {
        viewModel.load()
        savedPlacesStore.loadIfNeeded()
    }
    // Its own team can't endorse it, and isn't shown what others do.
    val endorsable = (state as? BusinessProfileUiState.Loaded)?.content?.takeUnless { it.viewerOnTeam }?.businessId
    LaunchedEffect(endorsable) { endorsable?.let(endorsements::read) }
    LaunchedEffect(Unit) {
        viewModel.openChatEvents.collect { event -> onOpenMessages(event) }
    }
    LaunchedEffect(loadedId) { loadedId?.let(review::check) }
    val storefront = (state as? BusinessProfileUiState.Loaded)?.content?.storefront
    LaunchedEffect(loadedId) { loadedId?.let(bagViewModel::bind) }
    LaunchedEffect(loadedId) { loadedId?.let(productSaves::read) }
    val menu = remember { StorefrontMenuPlace() }
    // The menu's heading and most of a screen under it.
    val screenHeight = LocalConfiguration.current.screenHeightDp.dp
    val menuView = with(density) { Rect(0f, -Spacing.s12.toPx(), 1f, (screenHeight * MENU_VIEW).toPx()) }
    // The one Saved asked for. From further down a long catalog it is asked for again whenever the page was read without it.
    val toMark = opening.itemId.takeIf { opening.marksItem }
    val sellsIt = (state as? BusinessProfileUiState.Loaded)?.content?.let { shown -> shown.services.any { it.id == toMark } }
    LaunchedEffect(sellsIt) {
        if (toMark == null || sellsIt == null) return@LaunchedEffect
        looksFor = toMark.takeUnless { sellsIt }
        if (sellsIt) {
            marked = toMark
            couldNotFind = false
        }
    }

    suspend fun opensBag(businessId: String) = opening.bag && (opening.offerDeliveryId != null || bagViewModel.hasItems(businessId))

    /** The link's bag goes in, as the shop sells it now: once, for the same person and at the same shop. False when it couldn't. */
    suspend fun takesLink(businessId: String): Boolean {
        val shown = (viewModel.state.value as? BusinessProfileUiState.Loaded)?.content?.takeIf { it.businessId == businessId }
        val step = shown?.storefront?.suggestedStep(opening) as? SuggestedStep.Bag
        val place = shown?.storefront?.placeOf(opening.suggested)
        val from = if (opening.again == null) orderWayIn else StorefrontBag.REORDER
        val took = step != null && bagViewModel.takeSuggested(businessId, step, place, from, linkOwner)
        if (took) {
            askedPickupAt = opening.pickupAt
            linkMissing = step?.missing
        } else {
            viewModel.showToast("That didn't go in your bag. Please open it again.")
        }
        return took
    }

    // What the link, coupon, Moment or "Order again" asked for, once the page has something to order.
    LaunchedEffect(loadedId, storefront != null, storefront?.isUnread) {
        val loaded = (state as? BusinessProfileUiState.Loaded)?.content ?: return@LaunchedEffect
        if (opened || opening.marksItem || loaded.viewerOnTeam) return@LaunchedEffect
        // Before anything is waited for: somebody else may sign in while the shop's stock is still unread.
        linkOwner = linkOwner ?: bagViewModel.account
        if (loaded.storefront == null) {
            // One service found by name, at a business that takes no orders: its services, not the top of the page.
            if (opening.bringsOrder) {
                opened = true
                viewModel.showToast("${loaded.header.displayName} isn't taking orders on Pantopus right now.")
                return@LaunchedEffect
            }
            if (loaded.services.none { it.id == opening.itemId }) return@LaunchedEffect
            opened = true
            withFrameNanos { }
            menu.show(menuView)
            return@LaunchedEffect
        }
        // It waits until it is known what can be ordered: the page says that it isn't, with "Try again".
        if (opening.bringsOrder && loaded.storefront.isUnread) return@LaunchedEffect
        // Something further down a long catalog is read first: turned meanwhile, the phone starts over.
        val knowsMenu = !opening.bringsOrder || viewModel.findFurther(opening.wantedIds())
        opened = true
        if (!knowsMenu) {
            viewModel.showToast("We couldn't check the menu just now. Try again in a moment.")
            withFrameNanos { }
            menu.show(menuView)
            return@LaunchedEffect
        }
        if (opening.bringsOrder) {
            val sold = (viewModel.state.value as? BusinessProfileUiState.Loaded)?.content?.storefront ?: loaded.storefront
            val step = sold.suggestedStep(opening)
            // With a bag it is said in the bag, which covers the page.
            if (step !is SuggestedStep.Bag) {
                goneWords = step.missing
                step.missing?.let(viewModel::showToast)
            }
            when (step) {
                is SuggestedStep.Menu -> Unit
                is SuggestedStep.Choose -> choosing = step.item.id
                is SuggestedStep.Bag -> {
                    val mine = bagViewModel.current(loaded.businessId)
                    if (mine.isEmpty || mine.holdsJust(step.lines)) {
                        showsBag = takesLink(loaded.businessId)
                    } else {
                        asksToReplace = true
                    }
                }
            }
            withFrameNanos { }
            menu.show(menuView)
            return@LaunchedEffect
        }
        val item = loaded.storefront.item(opening.itemId)
        // A batch says in its own sheet why it can't be ordered: sold out, too late or stopped.
        if (item?.inStock == false && !item.opensByLink) viewModel.showToast("${item.name} is sold out right now.")
        opening.offerDeliveryId?.let { bagViewModel.useCoupon(it, BusinessBeaconSource.MailCoupon.key) }
        if (item?.opensByLink == true) {
            searchPlaceId = opening.searchPlaceId
            choosing = item.id
        } else if ((opening.itemId == null || item != null) && opensBag(loaded.businessId)) {
            // An item that isn't on the page comes before the bag, which waits until it is known.
            showsBag = true
        }
        // Behind them, or with nothing to open yet: the menu itself, not the top of the page.
        if (opening.bag || opening.itemId != null) {
            withFrameNanos { }
            menu.show(menuView)
        }
        looksFor = opening.itemId.takeIf { item == null }
    }
    // An item a link or Saved asked for that isn't on the page: from further down a long catalog, or gone. It is asked for a
    // few times, only while the page is in front; after that a "Try again" stands over the menu. Nobody hears "not for sale"
    // about something nobody could check.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    // The page was read again (the phone was turned) without the item whose sheet is open: looked for the same way.
    val lost = choosing.takeIf { storefront != null && !storefront.isUnread && storefront.item(it) == null }
    LaunchedEffect(lost) { if (lost != null) looksFor = lost }
    LaunchedEffect(looksFor, loadedId, storefront?.isUnread, couldNotFind) {
        val wanted = looksFor
        val canAsk = loadedId != null && storefront?.isUnread != true
        if (wanted == null || !canAsk || couldNotFind) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            if (!viewModel.findsOut(wanted)) {
                // "Try again" comes at the top of the menu, so that is what they see.
                menu.show(menuView)
                couldNotFind = true
                return@repeatOnLifecycle
            }
            looksFor = null
            val shown = (viewModel.state.value as? BusinessProfileUiState.Loaded)?.content ?: return@repeatOnLifecycle
            val found = shown.storefront?.item(wanted)
            when {
                shown.services.none { it.id.equals(wanted, ignoreCase = true) } -> {
                    // Said once, not each time they come back to the page.
                    if (marked != wanted) viewModel.showToast(notForSale(shown))
                    if (choosing == wanted) choosing = null
                }
                opening.marksItem -> Unit
                found?.inStock == false && found.batch == null -> viewModel.showToast("${found.name} is sold out right now.")
                // Never over something they opened meanwhile.
                found?.opensByLink == true && !showsBag && choosing == null -> {
                    searchPlaceId = opening.searchPlaceId.takeIf { wanted == opening.itemId }
                    choosing = found.id
                }
            }
            if (wanted == toMark) marked = wanted
            val wasLinked = wanted == opening.itemId && !opening.marksItem
            if (wasLinked && choosing == null && opensBag(shown.businessId)) showsBag = true
        }
    }
    LaunchedEffect(reviewCheck) {
        val about = reviewCheck?.eligible?.firstOrNull() ?: return@LaunchedEffect
        if (openReview && !reviewOpened) {
            reviewOpened = true
            review.open(about)
        }
    }
    LaunchedEffect(Unit) { review.notices.collect { viewModel.showToast(it) } }
    LaunchedEffect(Unit) { review.posted.collect { viewModel.reviewPosted() } }
    LaunchedEffect(toast) {
        if (toast != null) {
            delay(toastDurationMillis(toast.orEmpty(), minimumMillis = if (toast == goneWords) GONE_WORDS_MILLIS else 2_000))
            viewModel.dismissToast()
        }
    }
    LaunchedEffect(productSavesUi.notice) {
        productSavesUi.notice?.let {
            delay(if (it == SavedDoor.SAVED) SavedDoor.TOAST_MILLIS else toastDurationMillis(it))
            productSaves.noticeShown()
        }
    }
    LaunchedEffect(undo) {
        if (undo != null) {
            delay(4_000)
            savedPlacesStore.dismissUndo()
        }
    }
    LaunchedEffect(savedPlacesToast) {
        if (savedPlacesToast != null) {
            delay(toastDurationMillis(savedPlacesToast?.text.orEmpty(), minimumMillis = 2_500))
            savedPlacesStore.dismissToast()
        }
    }

    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .testTag("businessProfile"),
    ) {
        when (val current = state) {
            BusinessProfileUiState.Loading -> LoadingLayout(onBack = onBack)
            BusinessProfileUiState.NotFound -> NotFoundLayout(onBack = onBack, onRetry = viewModel::refresh)
            is BusinessProfileUiState.Error ->
                ErrorLayout(onBack = onBack, message = current.message, onRetry = viewModel::refresh)
            is BusinessProfileUiState.Loaded ->
                run {
                    val pending = current.content.savedPlace
                    val isSaved = pending != null && savedPlaces.isSaved(pending)
                    BusinessProfileLoadedFrame(
                        content = current.content,
                        isSaved = isSaved,
                        onBack = onBack,
                        onShare = { onShare(businessShareText(current.content)) },
                        onMore = { viewModel.setShowOverflow(true) },
                        onToggleSavedPlace = { pending?.let(savedPlacesStore::toggle) },
                        // Wave F §4.1: each customer button counts one tap for the business, fire-and-forget.
                        onContact = {
                            viewModel.tapped(BusinessBeaconEvent.Message)
                            viewModel.startInquiry()
                        },
                        onBook = {
                            viewModel.tapped(BusinessBeaconEvent.Book)
                            onBook()
                        },
                        onCall = {
                            viewModel.tapped(BusinessBeaconEvent.Call)
                            telUri(current.content.phoneNumber)?.let(onOpenWebsite)
                        },
                        onDirectionsTapped = { viewModel.tapped(BusinessBeaconEvent.Directions) },
                        onCallNumber = { number ->
                            viewModel.tapped(BusinessBeaconEvent.Call)
                            telUri(number)?.let(onOpenWebsite)
                        },
                        namedPage = namedPage,
                        onReport = { showReportSheet = true },
                        onRetryReviews = viewModel::retryReviews,
                        onDockHeightChanged = { dockHeightPx = it },
                        upcomingPlans = upcomingPlans,
                        askForTable =
                            onOpenTable?.takeUnless { current.content.viewerOnTeam }?.let { open ->
                                { AskForTable(current.content.businessId, current.content.header.displayName, onAsked = open) }
                            },
                        crewDays =
                            onOpenCrewDay?.let { open ->
                                {
                                    val shown = current.content
                                    BusinessCrewDays(
                                        businessId = shown.businessId,
                                        onOpenInvitation = open,
                                        onAsk =
                                            {
                                                askForCrewDay(
                                                    shown.businessId,
                                                    shown.header.displayName,
                                                )
                                            }.takeIf { shown.canAskForQuote },
                                    )
                                }
                            },
                        onOpenPlan = onOpenPlan,
                        onAskForQuote =
                            { serviceId: String? ->
                                viewModel.tapped(BusinessBeaconEvent.Quote)
                                viewModel.askForQuote(serviceId)
                            }.takeIf { current.content.canAskForQuote },
                        onBookService = {
                            viewModel.tapped(BusinessBeaconEvent.Book)
                            onBookService(it)
                        },
                        onBookTimes =
                            current.content.bookingPageSlug?.let { slug ->
                                {
                                    viewModel.tapped(BusinessBeaconEvent.Book)
                                    onBookTimes(slug)
                                }
                            },
                        onWriteReview = reviewCheck?.eligible?.firstOrNull()?.let { about -> { review.open(about) } },
                        onReportReview = { reportedReview = it },
                        ownReviewId = reviewCheck?.myReview?.id,
                        onSeeAllReviews = { showsAllReviews = true },
                        endorsements = endorsing.summary.takeUnless { current.content.viewerOnTeam },
                        actionPills = {
                            if (!current.content.viewerOnTeam) {
                                ProfileActionPills(
                                    following = actions.following,
                                    onFollow = viewModel::toggleFollow,
                                    onPay =
                                        current.content.header.handle
                                            ?.takeIf { actions.canPay && it.isNotBlank() }
                                            ?.let { username -> { onPay(username) } },
                                    onWebsite =
                                        current.content.websiteUrl?.let { url ->
                                            {
                                                viewModel.tapped(BusinessBeaconEvent.Website)
                                                onOpenWebsite(url)
                                            }
                                        },
                                    endorsed = current.content.allCategories.count(endorsing::endorses),
                                    onEndorse = { showsEndorse = true }.takeIf { current.content.allCategories.isNotEmpty() },
                                    modifier = Modifier.padding(bottom = Spacing.s1),
                                )
                            }
                        },
                        storefrontActions =
                            StorefrontActions(
                                bag = bag,
                                menu = menu,
                                onReload = viewModel::load,
                                onAdd = { item ->
                                    bagViewModel.add(item.line(emptySet()), orderWayIn, storefront?.placeFor(item, opening))
                                    viewModel.showToast("Added ${item.name}")
                                },
                                onOpen = {
                                    searchPlaceId = null
                                    choosing = it.id
                                },
                                onBook = {
                                    viewModel.tapped(BusinessBeaconEvent.Book)
                                    onBookService(it)
                                },
                                onAskForQuote = { id ->
                                    viewModel.tapped(BusinessBeaconEvent.Quote)
                                    viewModel.askForQuote(id)
                                },
                            ).takeIf { current.content.storefront != null && !current.content.viewerOnTeam },
                        serviceWays =
                            ServiceWayActions(
                                onBook = {
                                    viewModel.tapped(BusinessBeaconEvent.Book)
                                    onBookService(it)
                                },
                                onEstimate = { id ->
                                    viewModel.tapped(BusinessBeaconEvent.Quote)
                                    viewModel.askForQuote(id)
                                },
                                onCall = { number ->
                                    viewModel.tapped(BusinessBeaconEvent.Call)
                                    telUri(number)?.let(onOpenWebsite)
                                },
                                onWebsite = { url ->
                                    viewModel.tapped(BusinessBeaconEvent.Website)
                                    onOpenWebsite(url)
                                },
                                onDirections = { viewModel.tapped(BusinessBeaconEvent.Directions) },
                            ),
                        onOpenBag = { showsBag = true },
                        onBuyGiftCard = { buysGiftCard = true },
                        servicesPlace = menu,
                        savedProducts = savedProducts,
                        markedId = marked,
                        onFindAgain = { couldNotFind = false }.takeIf { couldNotFind && looksFor != null },
                    )
                }
        }

        toast?.let { message ->
            Toast(
                text = message,
                appearance =
                    ToastAppearance(
                        background = PantopusColors.appText.copy(alpha = 0.9f),
                        foreground = PantopusColors.appTextInverse,
                        textStyle = PantopusTextStyle.small,
                    ),
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = aboveDock(100.dp)),
            )
        }
        // Over an item's own sheet, the sheet says what its bookmark did.
        productSavesUi.notice?.takeIf { choosing == null }?.let { words ->
            Toast(
                message = ToastMessage(text = words, kind = SavedDoor.toastKind(words)),
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = aboveDock(100.dp)),
                action = SavedDoor.toastAction(words, SavedProductsViewModel.CATEGORY),
            )
        }
        undo?.let { snapshot ->
            BusinessProfileSaveUndoSnackbar(
                undo = snapshot,
                onUndo = savedPlacesStore::undoRemove,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = aboveDock(112.dp)),
            )
        }
        savedPlacesToast?.let { saveToast ->
            BusinessProfileSaveToast(
                toast = saveToast,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = aboveDock(100.dp)),
            )
        }

        pendingSave?.let {
            SavePlaceSheet(
                pending = it,
                onSave = savedPlacesStore::commitSave,
                onClose = savedPlacesStore::closeSheet,
            )
        }

        // Businesses are User rows, so the existing report sheet and
        // POST /api/users/:id/report cover them.
        if (showReportSheet) {
            (state as? BusinessProfileUiState.Loaded)?.content?.let { loaded ->
                ReportUserSheet(
                    userId = loaded.businessId,
                    handle = loaded.header.handle,
                    displayName = loaded.header.displayName,
                    onDismiss = { showReportSheet = false },
                    onSubmitted = {
                        showReportSheet = false
                        viewModel.showToast("Report received")
                    },
                )
            }
        }

        val loaded = (state as? BusinessProfileUiState.Loaded)?.content
        if (loaded != null && storefront != null && !loaded.viewerOnTeam) {
            storefront.item(choosing)?.let { item ->
                val wasSuggested = opening.suggested != null && opening.wantedIds().any { it.equals(item.id, ignoreCase = true) }
                val at = searchPlaceId
                val place = storefront.places.places.firstOrNull { it.id == at }
                val canOrderLater = storefront.commerce.scheduledPickupEnabled == true || item.batch != null
                val problem =
                    when {
                        at == null -> null
                        place == null || !storefront.places.isSold(item.id, place) ||
                            !item.canAdd || storefront.commerce.pausedUntil != null ||
                            (storefront.places.openNow[place.id] == false && !canOrderLater) ->
                            "Pickup is unavailable there. Choose another location or item."
                        !bag.isEmpty && (bag.locationId ?: storefront.places.placeFor(bag)?.id) != at ->
                            "Your bag is for a different pickup location. Review it before adding this item."
                        else -> null
                    }
                if (problem != null) {
                    LaunchedEffect(problem) {
                        choosing = null
                        searchPlaceId = null
                        viewModel.showToast(problem)
                    }
                } else {
                    CompositionLocalProvider(LocalSavedProducts provides savedProducts, LocalSearchPickup provides at) {
                        StorefrontItemSheet(
                            item = item,
                            suggested = wasSuggested,
                            onAdd = { line ->
                                choosing = null
                                searchPlaceId = null
                                if (at == null) {
                                    bagViewModel.add(line, orderWayIn, storefront.placeFor(item, opening))
                                    if ((opening.bag || wasSuggested) && !showsBag) {
                                        showsBag = true
                                    } else {
                                        viewModel.showToast(
                                            "Added ${item.name}",
                                        )
                                    }
                                } else {
                                    scope.launch {
                                        if (bagViewModel.addFromSearch(
                                                linkOwner,
                                                loaded.businessId,
                                                line,
                                                orderWayIn,
                                                at,
                                                storefront.places,
                                            )
                                        ) {
                                            showsBag = true
                                        } else {
                                            viewModel.showToast("Your bag changed. Review it before adding this item.")
                                        }
                                    }
                                }
                            },
                            onDismiss = {
                                choosing = null
                                searchPlaceId = null
                            },
                        )
                    }
                }
            }
            if (asksToReplace) {
                ReplaceBagDialog(
                    bag = bag,
                    businessName = loaded.header.displayName,
                    onReplace = {
                        // The question goes once it is done: turned meanwhile, the phone asks again. A second tap does nothing.
                        if (replacing?.isActive != true) {
                            replacing =
                                scope.launch {
                                    val knowsMenu = viewModel.findFurther(opening.wantedIds())
                                    if (knowsMenu) {
                                        showsBag = takesLink(loaded.businessId)
                                    } else {
                                        viewModel.showToast("We couldn't check the menu just now. Try again in a moment.")
                                    }
                                    asksToReplace = false
                                }
                        }
                    },
                    onKeep = {
                        asksToReplace = false
                        showsBag = true
                    },
                )
            }
            StorefrontCheckoutHost(
                open = showsBag,
                businessId = loaded.businessId,
                businessName = loaded.header.displayName,
                commerce = storefront.commerce,
                places = storefront.places.copy(address = loaded.serviceArea?.takeIf { it.offersDirections }?.title),
                onClose = {
                    showsBag = false
                    askedPickupAt = null
                    linkMissing = null
                },
                pickupAt = askedPickupAt,
                missing = linkMissing,
                onPlaced = onOpenOrder,
                onVerify = {
                    showsBag = false
                    onVerifyHome()
                },
                onSoldOut = viewModel::load,
            )
        }

        loaded?.giftCards?.let { offer ->
            GiftCardPurchaseHost(
                open = buysGiftCard,
                businessId = loaded.businessId,
                businessName = loaded.header.displayName,
                offer = offer,
                onClose = { buysGiftCard = false },
                wayIn = viewModel.wayIn,
            )
        }

        if (showsEndorse) {
            (state as? BusinessProfileUiState.Loaded)?.content?.let { loaded ->
                EndorseSheet(
                    businessName = loaded.header.displayName,
                    categories = loaded.allCategories,
                    viewModel = endorsements,
                    onDismiss = { showsEndorse = false },
                )
            }
        }

        if (showsAllReviews) {
            (state as? BusinessProfileUiState.Loaded)?.content?.let { loaded ->
                BusinessAllReviewsSheet(
                    businessId = loaded.businessId,
                    businessName = loaded.header.displayName,
                    total = loaded.reviewSummary?.count ?: loaded.reviews.size,
                    onReport = { reportedReview = it },
                    onDismiss = { showsAllReviews = false },
                )
            }
        }

        reportedReview?.let { reviewId ->
            ReportUserSheet(
                userId = loadedId.orEmpty(),
                handle = null,
                displayName = "",
                onDismiss = { reportedReview = null },
                onSubmitted = {
                    reportedReview = null
                    viewModel.showToast("Report received")
                },
                viewModel = hiltViewModel(key = "reportReview.$reviewId"),
                reviewId = reviewId,
            )
        }
        BusinessReviewSheetHost(review)

        if (showOverflow) {
            val content = (state as? BusinessProfileUiState.Loaded)?.content
            val viewerIsOwner = content?.viewerIsOwner == true
            val pending = content?.savedPlace
            val isSaved = pending != null && savedPlaces.isSaved(pending)
            ModalBottomSheet(onDismissRequest = { viewModel.setShowOverflow(false) }, sheetState = sheetState) {
                OverflowSheetContent(
                    showEdit = viewerIsOwner,
                    showSave = pending != null,
                    saveLabel = if (isSaved) "Remove saved place" else "Save business",
                    onEdit = {
                        viewModel.setShowOverflow(false)
                        onEdit()
                    },
                    onSave = {
                        viewModel.setShowOverflow(false)
                        pending?.let(savedPlacesStore::toggle)
                    },
                    onSendInChat =
                        content?.takeIf { it.hasPublicPage }?.let { shown ->
                            {
                                viewModel.setShowOverflow(false)
                                SendInChat.open("business", shown.businessId)
                            }
                        },
                    onShare = {
                        viewModel.setShowOverflow(false)
                        content?.let { onShare(businessShareText(it)) }
                    },
                    onReport = {
                        viewModel.setShowOverflow(false)
                        showReportSheet = true
                    },
                    onCancel = { viewModel.setShowOverflow(false) },
                )
            }
        }
    }
}

/**
 * The business's own public page when it's live; the app link while the page
 * is unpublished (it has no public URL yet).
 */
private fun businessShareText(content: BusinessProfileContent): String {
    val handle = content.header.handle?.takeIf { it.isNotBlank() }
    val link = if (content.hasPublicPage && handle != null) InviteLinks.businessUrl(handle) else InviteLinks.siteUrl
    return "Check out ${content.header.displayName} on Pantopus — $link"
}

internal fun telUri(phone: String?): String? {
    if (phone.isNullOrEmpty()) return null
    val digits = phone.filter { it.isDigit() || it == '+' }
    return "tel:$digits"
}

// MARK: - Loaded frame

/**
 * The loaded body extracted as an `internal` composable so the Paparazzi
 * snapshot test can render it off [BusinessProfileContent]. Mirrors iOS
 * `BusinessProfileLoadedView`.
 */
@Composable
internal fun BusinessProfileLoadedFrame(
    content: BusinessProfileContent,
    isSaved: Boolean,
    onBack: () -> Unit,
    onShare: () -> Unit,
    onMore: () -> Unit,
    onToggleSavedPlace: () -> Unit,
    onContact: () -> Unit,
    onBook: () -> Unit,
    onCall: () -> Unit,
    // C4 — the named custom page from `pantopus://b/:username/:slug`.
    // Defaults to `None` so every existing call site is untouched.
    namedPage: BusinessProfileNamedPageState = BusinessProfileNamedPageState.None,
    // Opens the report sheet from the footer. The owner preview leaves it inert.
    onReport: () -> Unit = {},
    // Reads the reviews again. The owner preview never offers it.
    onRetryReviews: () -> Unit = {},
    // The dock's height in px whenever it changes, so the host keeps its toasts above it.
    onDockHeightChanged: (Int) -> Unit = {},
    // The business's upcoming plans (B6); the owner preview has none, so its page is unchanged.
    upcomingPlans: List<PlanDto> = emptyList(),
    // "Ask for a table", where this person may ask; the owner preview has none.
    askForTable: (@Composable () -> Unit)? = null,
    // Its open Crew Days, and asking it for one; the owner preview has none.
    crewDays: (@Composable () -> Unit)? = null,
    onOpenPlan: (String) -> Unit = {},
    // "Ask for a quote" (Wave C), about a service by its id or in general; null leaves the page as it was.
    onAskForQuote: ((serviceId: String?) -> Unit)? = null,
    // "Book" on a service (Wave C); null leaves it out.
    onBookService: ((BusinessServiceBooking) -> Unit)? = null,
    // The dock's "Book" (Wave C), in place of "Ask for a quote"; null leaves the dock as it is without it.
    onBookTimes: (() -> Unit)? = null,
    // "Write a review" (Wave C), while the server says there is one to write.
    onWriteReview: (() -> Unit)? = null,
    onReportReview: ((reviewId: String) -> Unit)? = null,
    // The viewer's own review has nothing to report.
    ownReviewId: String? = null,
    // Wave F: the service area's Directions was tapped (it opens Maps itself); the owner preview counts nothing.
    onDirectionsTapped: () -> Unit = {},
    // Another location's own number; the main one is the dock's Call.
    onCallNumber: (String) -> Unit = {},
    // "See all" on the reviews; the owner preview lists what it has.
    onSeeAllReviews: (() -> Unit)? = null,
    // What homes nearby endorse it for; null until read, and for its own team.
    endorsements: BusinessEndorsementsDto? = null,
    // Follow, Pay and Website, under the stats; the owner preview has none.
    actionPills: @Composable () -> Unit = {},
    // Wave D: the buttons on what can be ordered; null (the team, the owner preview) draws the menu without them.
    storefrontActions: StorefrontActions? = null,
    // Where a service's own ways lead; the owner preview draws them and opens none.
    serviceWays: ServiceWayActions? = null,
    onOpenBag: () -> Unit = {},
    // Wave 1: buying one of its gift cards; only where it sells them to this person.
    onBuyGiftCard: () -> Unit = {},
    // Where the Services list of a business that takes no orders is, so a link to one of them opens at it.
    servicesPlace: StorefrontMenuPlace? = null,
    // The bookmarks on what it sells; the owner preview has none.
    savedProducts: SavedProducts? = null,
    // The one Saved asked for.
    markedId: String? = null,
    /** Asks again for the item they came for, where that couldn't be read. */
    onFindAgain: (() -> Unit)? = null,
) {
    // The page ends clear of the dock: 132dp as designed, more once large text makes the dock taller.
    var dockHeightPx by remember { mutableIntStateOf(0) }
    val pageBottom = maxOf(132.dp, with(LocalDensity.current) { dockHeightPx.toDp() } + Spacing.s5)
    val wayOpener = rememberServiceWayOpener(serviceWays)
    ServiceWaysSheets(content, wayOpener)
    Box(modifier = Modifier.fillMaxSize().testTag("businessProfile.loaded")) {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
        ) {
            BizBannerHeader(
                name = content.header.displayName,
                handle = content.header.handle?.let { "@$it" } ?: "",
                locality = content.header.locality ?: "",
                identity = IdentityPillar.Business,
                logoIcon = content.header.logoIcon,
                logoUrl = content.header.logoUrl,
                bannerUrl = content.header.bannerUrl,
                verified = content.header.isVerified,
                // No shield on the chip for an unverified business.
                chipIcon = if (content.header.isVerified) PantopusIcon.ShieldCheck else null,
                status = bannerStatus(content.status),
                isShop = content.storefront != null,
            )
            StatStrip(stats = content.stats)
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = Spacing.s4)
                        .padding(top = 14.dp, bottom = pageBottom),
            ) {
                actionPills()
                BusinessProfileNamedPageSection(state = namedPage)
                CompositionLocalProvider(LocalSavedProducts provides savedProducts, LocalServiceWayOpener provides wayOpener) {
                    Sections(
                        content,
                        onContact = onContact,
                        onShare = onShare,
                        onReport = onReport,
                        onRetryReviews = onRetryReviews,
                        upcomingPlans = upcomingPlans,
                        askForTable = askForTable,
                        crewDays = crewDays,
                        onOpenPlan = onOpenPlan,
                        onAskForQuote = onAskForQuote,
                        onBookService = onBookService,
                        onWriteReview = onWriteReview,
                        onReportReview = onReportReview,
                        ownReviewId = ownReviewId,
                        onDirectionsTapped = onDirectionsTapped,
                        onCallNumber = onCallNumber,
                        onSeeAllReviews = onSeeAllReviews,
                        endorsements = endorsements,
                        storefrontActions = storefrontActions,
                        onBuyGiftCard = onBuyGiftCard,
                        servicesPlace = servicesPlace,
                        markedId = markedId,
                        onFindAgain = onFindAgain,
                    )
                }
            }
        }

        FloatingControls(
            onBack = onBack,
            onShare = onShare,
            onMore = onMore,
            showsSave = content.savedPlace != null,
            isSaved = isSaved,
            onToggleSavedPlace = onToggleSavedPlace,
            modifier = Modifier.align(Alignment.TopCenter).statusBarsPadding(),
        )

        // The app's tab bar, or the strip it leaves over the system navigation area while slid away, already sits
        // below this screen, so the dock goes right on it. Padding for the navigation area again floated it above the
        // bar, with the page showing through the gap.
        Column(
            modifier =
                Modifier
                    .align(Alignment.BottomCenter)
                    .onSizeChanged {
                        dockHeightPx = it.height
                        onDockHeightChanged(it.height)
                    },
        ) {
            storefrontActions?.let { StorefrontBagBar(it.bag, onOpen = onOpenBag) }
            ActionBar(
                dock = content.dock,
                onContact = onContact,
                onBook = onBook,
                onCall = onCall,
                onAskForQuote = onAskForQuote?.let { ask -> { ask(null) } },
                onBookTimes = onBookTimes,
            )
        }
    }
}

private fun bannerStatus(status: BusinessOpenState?): BizStatusBadge? =
    status?.let {
        if (it.isOpen) BizStatusBadge.open(it.chipLabel) else BizStatusBadge.closed(it.chipLabel)
    }

// MARK: - Sections

/** How many services the page shows before "See all". */
private const val SERVICES_SHOWN = 5

/** How much of the screen the menu takes when a link opens the page at it. */
private const val MENU_VIEW = 0.7f

/** How often an item that isn't on the page is asked for before the person is, and how long between. */
private const val FIND_TRIES = 3
private const val FIND_AGAIN_MILLIS = 2_000L

/** As long as on the iPhone: it is all the page says when nothing of an order is left. */
private const val GONE_WORDS_MILLIS = 6_000L

/** Whether it is known if they sell it: it is on the page then, or it isn't for sale now. */
private suspend fun BusinessProfileViewModel.findsOut(itemId: String): Boolean {
    repeat(FIND_TRIES) { tried ->
        if (tried > 0) delay(FIND_AGAIN_MILLIS)
        if (findFurther(listOf(itemId))) return true
    }
    return false
}

private fun notForSale(shown: BusinessProfileContent): String =
    if (shown.services.isEmpty()) {
        "That item isn't for sale right now."
    } else {
        "That item isn't for sale right now. Here's what ${shown.header.displayName} has."
    }

/** The item someone came for isn't on the page, and whether it is sold couldn't be read. */
@Composable
private fun ItemUnread(onTryAgain: () -> Unit) {
    CommerceBanner(
        "We couldn't check the item you came for.",
        CommerceTone.Wait,
        modifier = Modifier.testTag("businessProfile.itemUnread"),
    ) {
        CommerceButton(
            title = "Try again",
            onClick = onTryAgain,
            style = CommerceButtonStyle.Outline,
            minHeight = 44.dp,
            modifier = Modifier.testTag("businessProfile.findAgain"),
        )
    }
}

/** The Services list of a business that takes no orders. */
@Composable
private fun ServicesSection(
    content: BusinessProfileContent,
    onAskForQuote: ((serviceId: String?) -> Unit)?,
    onBookService: ((BusinessServiceBooking) -> Unit)?,
    markedId: String?,
) {
    var showsEveryService by rememberSaveable { mutableStateOf(false) }
    val longList = content.services.size > SERVICES_SHOWN
    SectionHeader(
        title = "Services",
        seeAll = if (showsEveryService) "Show fewer" else "See all ${content.services.size}",
        onSeeAll = { showsEveryService = !showsEveryService }.takeIf { longList },
    )
    if (content.services.isEmpty()) {
        EmptyBlock(
            icon = PantopusIcon.Tag,
            title = "No services yet",
            body = "Services and prices show up here once they're listed.",
        )
    } else {
        val everyService = content.services.showing(markedId, SERVICES_SHOWN) { it.id }
        val services = if (longList && !showsEveryService) everyService.take(SERVICES_SHOWN) else everyService
        ServicesList(services = services, onAskForQuote = onAskForQuote, onBook = onBookService, markedId = markedId)
    }
}

// "Hire to review" starts the same inquiry as the Contact dock; the footer's
// Report and Share run the same actions as the overflow menu.
@Composable
private fun Sections(
    content: BusinessProfileContent,
    onContact: () -> Unit,
    onShare: () -> Unit,
    onReport: () -> Unit,
    onRetryReviews: () -> Unit,
    upcomingPlans: List<PlanDto> = emptyList(),
    onOpenPlan: (String) -> Unit = {},
    onAskForQuote: ((serviceId: String?) -> Unit)? = null,
    onBookService: ((BusinessServiceBooking) -> Unit)? = null,
    onWriteReview: (() -> Unit)? = null,
    onReportReview: ((reviewId: String) -> Unit)? = null,
    ownReviewId: String? = null,
    onDirectionsTapped: () -> Unit = {},
    onCallNumber: (String) -> Unit = {},
    onSeeAllReviews: (() -> Unit)? = null,
    endorsements: BusinessEndorsementsDto? = null,
    storefrontActions: StorefrontActions? = null,
    onBuyGiftCard: () -> Unit = {},
    servicesPlace: StorefrontMenuPlace? = null,
    /** "Ask for a table", where this person may ask. */
    askForTable: (@Composable () -> Unit)? = null,
    crewDays: (@Composable () -> Unit)? = null,
    markedId: String? = null,
    /** Asks again for the item they came for, where that couldn't be read. */
    onFindAgain: (() -> Unit)? = null,
) {
    // Lead with the catalog on ordering profiles. It includes services as well.
    content.storefront?.let { storefront ->
        SectionHeader(title = if (storefront.commerce.ways.isNullOrEmpty()) "Order for pickup" else "Order")
        StorefrontMenu(
            storefront,
            storefrontActions,
            markedId = markedId,
            note = onFindAgain?.let { again -> { ItemUnread(onTryAgain = again) } },
        )
    }

    if (content.isNewlyClaimed) {
        JustOpenedNote(isVerified = content.header.isVerified, modifier = Modifier.padding(bottom = Spacing.s1))
    }
    CategoryRow(
        categories = content.categories,
        modifier = Modifier.padding(top = if (content.isNewlyClaimed) Spacing.s2 else Spacing.s0),
    )

    askForTable?.invoke()

    crewDays?.invoke()

    // Plans with businesses (B6): its upcoming plans, right under the page's top, only when there are any.
    BusinessUpcomingPlans(upcomingPlans, onOpenPlan)

    content.punchCard?.let { program ->
        SectionHeader(title = "Punch card")
        PunchCard(program, program.viewerCard)
    }

    // Only while gift cards are on for the person, and the business takes cards.
    content.giftCards?.let {
        SectionHeader(title = "Gift cards")
        GiftCardOffer(businessName = content.header.displayName, onBuy = onBuyGiftCard)
    }

    // P1: licence, bond and insurance from the linked state record (`business_claim`); nothing when absent.
    content.trust?.let { trust ->
        SectionHeader(title = "License, bond and insurance")
        ClaimTrustLines(lines = trust.lines, testTag = "businessProfile.trust", source = trust.source, checkedOn = trust.checkedOn)
    }

    // About
    SectionHeader(title = "About")
    if (!content.about.isNullOrEmpty()) {
        Text(
            text = content.about,
            color = PantopusColors.appTextStrong,
            fontSize = 13.5.sp,
            letterSpacing = (-0.05).sp,
        )
        if (content.aboutChips.isNotEmpty()) {
            Row(
                modifier = Modifier.padding(top = 10.dp).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                content.aboutChips.forEach { chip ->
                    Row(
                        modifier =
                            Modifier
                                .clip(RoundedCornerShape(Radii.pill))
                                .background(PantopusColors.businessBg)
                                .padding(horizontal = 9.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                    ) {
                        PantopusIconImage(
                            icon = chip.icon,
                            contentDescription = null,
                            size = 11.dp,
                            strokeWidth = 2.2f,
                            tint = PantopusColors.business,
                        )
                        Text(
                            text = chip.label,
                            color = PantopusColors.business,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }
    } else {
        EmptyBlock(
            icon = PantopusIcon.FileText,
            title = "No description yet",
            body = "This business hasn't written an About blurb. It'll appear here once they do.",
        )
    }

    // Hours
    SectionHeader(title = "Hours")
    val status = content.status
    if (status != null && content.hours.isNotEmpty()) {
        HoursTable(status = status, rows = content.hours, holidays = content.holidayHours)
    } else {
        EmptyBlock(
            icon = PantopusIcon.Clock,
            title = "Hours not set",
            body = "Opening hours haven't been published yet.",
        )
    }

    // Service area
    SectionHeader(title = "Service area")
    val area = content.serviceArea
    if (area != null) {
        ServiceAreaCard(area = area, onDirectionsTapped = onDirectionsTapped)
    } else {
        EmptyBlock(
            icon = PantopusIcon.MapPin,
            title = "Service area not set",
            body = "This business hasn't shared where they work yet.",
        )
    }

    // Where else it is
    if (content.otherLocations.isNotEmpty()) {
        SectionHeader(title = if (content.otherLocations.size == 1) "Other location" else "Other locations")
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s5)) {
            content.otherLocations.forEach {
                OtherLocationCards(location = it, onDirectionsTapped = onDirectionsTapped, onCallNumber = onCallNumber)
            }
        }
    }

    // Services
    if (content.storefront == null) {
        Column(
            modifier = Modifier.fillMaxWidth().then(servicesPlace?.marker ?: Modifier),
            verticalArrangement = Arrangement.spacedBy(if (onFindAgain == null) Spacing.s0 else Spacing.s2),
        ) {
            onFindAgain?.let { ItemUnread(onTryAgain = it) }
            ServicesSection(content, onAskForQuote, onBookService, markedId)
        }
    }

    // Recent work
    SectionHeader(title = "Recent work")
    if (content.gallery.isEmpty()) {
        EmptyBlock(
            icon = PantopusIcon.Image,
            title = "No photos yet",
            body = "Photos will show here once it adds some.",
        )
    } else {
        GalleryStrip(tiles = content.gallery.map { galleryTile(it) })
    }

    // Endorsements
    endorsements?.takeIf { it.show || it.count > 0 }?.let {
        SectionHeader(title = "Local endorsements")
        LocalEndorsementsCard(it)
    }

    // Reviews
    ReviewsSection(
        content = content,
        onContact = onContact,
        onRetry = onRetryReviews,
        onWriteReview = onWriteReview,
        onReportReview = onReportReview,
        ownReviewId = ownReviewId,
        onSeeAll = onSeeAllReviews,
    )

    // Footer
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = Spacing.s4),
        horizontalArrangement = Arrangement.spacedBy(18.dp, Alignment.CenterHorizontally),
    ) {
        FooterItem(icon = PantopusIcon.Flag, label = "Report", onClick = onReport)
        FooterItem(icon = PantopusIcon.Share, label = "Share", onClick = onShare)
    }
}

/**
 * The review cards come from their own read (see [BusinessReviewsRead]), so this section says where that read stands
 * and only it retries. The summary comes from the business itself and shows whatever the read does.
 */
@Composable
private fun ReviewsSection(
    content: BusinessProfileContent,
    onContact: () -> Unit,
    onRetry: () -> Unit,
    onWriteReview: (() -> Unit)? = null,
    onReportReview: ((reviewId: String) -> Unit)? = null,
    ownReviewId: String? = null,
    onSeeAll: (() -> Unit)? = null,
) {
    val summary = content.reviewSummary?.takeIf { it.count > 0 }
    val read = content.reviewsRead
    // Below a summary, a state starts where the first card would.
    val belowSummary = Modifier.padding(top = if (summary != null) Spacing.s2 else Spacing.s0)
    // Only when there are more than the page has.
    SectionHeader(
        title = "Reviews",
        seeAll = summary?.let { "See all ${it.count}" },
        onSeeAll = onSeeAll.takeIf { summary != null && content.reviews.isNotEmpty() && summary.count > content.reviews.size },
    )
    if (summary != null) {
        RatingDistribution(
            average = summary.average,
            count = summary.count,
            distribution = summary.distribution?.map { it.toFloat() },
        )
        if (summary.paidCustomers > 0) {
            Text(
                text = if (summary.paidCustomers == 1) "1 from a paid customer" else "${summary.paidCustomers} from paid customers",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
                modifier = Modifier.padding(top = Spacing.s2),
            )
        }
    }
    if (onWriteReview != null) {
        GhostButton(
            title = "Write a review",
            onClick = onWriteReview,
            modifier = Modifier.padding(vertical = Spacing.s2).testTag("businessProfile.writeReview"),
        )
    }
    if (read is BusinessReviewsRead.RefreshFailed) {
        RefreshFailedLine(RefreshNotice(shownAt = read.shownAt, onRetry = onRetry))
    }
    when {
        read == BusinessReviewsRead.Loading -> ReviewsLoading(modifier = belowSummary)
        read is BusinessReviewsRead.Failed ->
            EmptyBlock(
                icon = PantopusIcon.AlertCircle,
                title = "Couldn't load reviews",
                body = read.message,
                modifier = belowSummary.testTag("businessProfile.reviews.failed"),
                ctaLabel = "Try again",
                ctaIcon = PantopusIcon.RefreshCw,
                onCta = onRetry,
            )
        summary != null -> {
            content.reviews.forEach { review ->
                ReviewCard(
                    card = review,
                    businessName = content.header.displayName,
                    onReport = review.reportId?.takeIf { it != ownReviewId }?.let { id -> onReportReview?.let { send -> { send(id) } } },
                    modifier = Modifier.padding(top = Spacing.s2),
                )
            }
            if (content.reviews.any { it.paidCustomer }) PaidCustomerNote(content.header.displayName)
        }
        else ->
            EmptyBlock(
                icon = PantopusIcon.MessageSquarePlus,
                title = "No reviews yet",
                body =
                    "Be its first customer. Your review helps the next person decide.",
                // Someone who can write the first one has the button above.
                ctaLabel = if (onWriteReview == null) "Contact them" else null,
                ctaIcon = PantopusIcon.Pencil,
                onCta = onContact,
            )
    }
}

/** Stands in for the review cards while their read is out. */
@Composable
private fun ReviewsLoading(modifier: Modifier = Modifier) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .testTag("businessProfile.reviews.loading")
                .semantics { contentDescription = "Loading reviews" },
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        repeat(2) {
            Shimmer(height = 92.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun SectionHeader(
    title: String,
    seeAll: String? = null,
    /** What "See all" does; without it the words aren't drawn. */
    onSeeAll: (() -> Unit)? = null,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = 18.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title.uppercase(),
            color = PantopusColors.appTextSecondary,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.8.sp,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(modifier = Modifier.weight(1f))
        if (seeAll != null && onSeeAll != null) {
            Text(
                text = seeAll,
                color = PantopusColors.business,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .clickable(role = Role.Button, onClick = onSeeAll)
                        .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                        .testTag("businessProfile.seeAll.$title"),
            )
        }
    }
}

@Composable
private fun FooterItem(
    icon: PantopusIcon,
    label: String,
    onClick: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        modifier = Modifier.clickable(onClick = onClick).semantics { contentDescription = label },
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 11.dp, tint = PantopusColors.appTextMuted)
        Text(text = label, color = PantopusColors.appTextMuted, fontSize = 11.sp)
    }
}

@Composable
private fun JustOpenedNote(
    // An unverified business has not necessarily submitted a verification request.
    isVerified: Boolean,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.businessBg)
                .border(1.dp, PantopusColors.business.copy(alpha = 0.25f), RoundedCornerShape(Radii.lg))
                .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        Box(
            modifier = Modifier.size(32.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.business),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = if (isVerified) PantopusIcon.BadgeCheck else PantopusIcon.Info,
                contentDescription = null,
                size = 16.dp,
                strokeWidth = 2.2f,
                tint = PantopusColors.appTextInverse,
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = "Just opened on Pantopus",
                color = PantopusColors.businessDark,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.1).sp,
            )
            Text(
                text =
                    (if (isVerified) "This business is verified." else "This business is not verified.") +
                        " Reviews and photos come with its first customers.",
                color = PantopusColors.appTextStrong,
                fontSize = 11.5.sp,
            )
        }
    }
}

@Composable
internal fun ServiceAreaCard(
    area: BusinessServiceArea,
    onDirectionsTapped: () -> Unit = {},
    /** Another location's own number; the main place's is on the dock. */
    phoneNumber: String? = null,
    onCallNumber: (String) -> Unit = {},
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface),
    ) {
        // No point to show (it goes to its customers, or it's a mailing address): just the city, without a pin.
        if (area.hasCoordinates) {
            MapPreview(identity = IdentityPillar.Business, serviceAreaRadius = 56.dp, pinGlyph = PantopusIcon.Building2)
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 11.dp),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            verticalAlignment = Alignment.Top,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = area.title,
                    color = PantopusColors.appText,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = (-0.1).sp,
                )
                if (!area.detail.isNullOrEmpty()) {
                    Text(text = area.detail, color = PantopusColors.appTextSecondary, fontSize = 11.sp)
                }
                if (!area.serviceArea.isNullOrEmpty()) {
                    Row(
                        modifier = Modifier.padding(top = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.Navigation,
                            contentDescription = null,
                            size = 11.dp,
                            tint = PantopusColors.success,
                        )
                        Text(
                            text = area.serviceArea,
                            color = PantopusColors.success,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
                phoneNumber?.let { number ->
                    Text(
                        text = number,
                        color = PantopusColors.business,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier =
                            Modifier
                                .clickable(role = Role.Button, onClickLabel = "Call") { onCallNumber(number) }
                                .padding(vertical = Spacing.s2)
                                .testTag("businessProfile.location.call")
                                .semantics { contentDescription = "Call $number" },
                    )
                }
            }
            // Directions to the crew's exact point; none for a home-based crew's approximate one.
            if (area.offersDirections) {
                val context = LocalContext.current
                Row(
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.md))
                            .background(PantopusColors.businessBg)
                            .clickable(role = Role.Button, onClickLabel = "Open Maps") {
                                onDirectionsTapped()
                                val latitude = area.latitude
                                val longitude = area.longitude
                                if (latitude != null && longitude != null) {
                                    context.openInMapsApp(MapsPlace.point(latitude, longitude, area.detail))
                                }
                            }
                            .padding(horizontal = 11.dp, vertical = 7.dp)
                            .testTag("businessProfile.directions")
                            .semantics { contentDescription = "Directions" },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Navigation,
                        contentDescription = null,
                        size = 13.dp,
                        tint = PantopusColors.business,
                    )
                    Text(
                        text = "Directions",
                        color = PantopusColors.business,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

/** What the mark means, once a review on the page has it. */
@Composable
private fun PaidCustomerNote(businessName: String) {
    Row(modifier = Modifier.padding(top = Spacing.s3), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PantopusIconImage(
            icon = PantopusIcon.ShieldCheck,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.appTextSecondary,
        )
        Text(
            text =
                "“Paid customer” means this person paid $businessName through Pantopus before writing. " +
                    "A business can’t add or remove it.",
            color = PantopusColors.appTextSecondary,
            fontSize = 12.sp,
        )
    }
}

@Composable
internal fun ReviewCard(
    card: BusinessReviewCard,
    businessName: String,
    modifier: Modifier = Modifier,
    onReport: (() -> Unit)? = null,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .padding(horizontal = 14.dp, vertical = 13.dp)
                .semantics {
                    contentDescription = "${card.reviewerName}, ${card.rating} star review, ${card.timestamp}"
                },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Box(modifier = Modifier.size(36.dp), contentAlignment = Alignment.BottomEnd) {
                AvatarWithIdentityRing(
                    name = card.reviewerName,
                    identity = IdentityPillar.Personal,
                    ringProgress = 1f,
                    imageUrl = card.reviewerAvatarUrl,
                    size = 32.dp,
                    modifier = Modifier.align(Alignment.TopStart),
                )
                if (card.verified) {
                    VerifiedBadge(size = 13.dp)
                }
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = card.reviewerName,
                    color = PantopusColors.appText,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = (-0.1).sp,
                )
                Text(text = card.timestamp, color = PantopusColors.appTextSecondary, fontSize = 10.5.sp)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(1.dp)) {
                repeat(5) { index ->
                    BizStarGlyph(
                        color = if (index < card.rating) PantopusColors.star else PantopusColors.appBorder,
                        size = 12.dp,
                    )
                }
            }
            onReport?.let { ReviewMenu(reviewerName = card.reviewerName, onReport = it) }
        }
        if (card.paidCustomer) PaidCustomerPill()
        if (card.body.isNotEmpty()) {
            Text(text = card.body, color = PantopusColors.appTextStrong, fontSize = 12.5.sp)
        }
        if (card.photos.isNotEmpty()) ReviewPhotoStrip(urls = card.photos, reviewerName = card.reviewerName)
        card.ownerReply?.let { reply ->
            RepliedBox(title = "Response from $businessName", reply = reply)
        }
    }
}

/** A review's photos; each opens full screen. */
@Composable
internal fun ReviewPhotoStrip(
    urls: List<String>,
    reviewerName: String,
) {
    var viewing by remember { mutableStateOf<Int?>(null) }
    Row(
        modifier = Modifier.horizontalScroll(rememberScrollState()).testTag("businessProfile.review.photos"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        urls.forEachIndexed { index, url ->
            AsyncImage(
                model = url,
                contentDescription = "Photo ${index + 1} of ${urls.size} from $reviewerName",
                contentScale = ContentScale.Crop,
                modifier =
                    Modifier
                        .size(72.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurfaceSunken)
                        .clickable(role = Role.Button, onClickLabel = "Open") { viewing = index },
            )
        }
    }
    viewing?.let { index ->
        MediaViewerDialog(
            items = urls.mapIndexed { i, url -> PostMediaItem(id = "review-photo-$i", kind = PostMediaKind.Image, url = url) },
            startIndex = index,
            onDismiss = { viewing = null },
        )
    }
}

/** The review's own menu: Report. */
@Composable
private fun ReviewMenu(
    reviewerName: String,
    onReport: () -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            modifier =
                Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(Radii.pill))
                    .clickable(role = Role.Button) { open = true }
                    .semantics { contentDescription = "More about $reviewerName's review" }
                    .testTag("businessProfile.review.more"),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.MoreHorizontal,
                contentDescription = null,
                size = 16.dp,
                tint = PantopusColors.appTextSecondary,
            )
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(
                text = { Text("Report") },
                onClick = {
                    open = false
                    onReport()
                },
                modifier = Modifier.testTag("businessProfile.review.report"),
            )
        }
    }
}

@Composable
private fun FloatingControls(
    onBack: () -> Unit,
    onShare: () -> Unit,
    onMore: () -> Unit,
    showsSave: Boolean,
    isSaved: Boolean,
    onToggleSavedPlace: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.s3, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ControlButton(icon = PantopusIcon.ChevronLeft, label = "Back", onClick = onBack)
        Spacer(modifier = Modifier.weight(1f))
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (showsSave) {
                SaveBookmarkButton(isSaved = isSaved, onToggle = onToggleSavedPlace, size = 34.dp)
            }
            ControlButton(icon = PantopusIcon.Share, label = "Share", onClick = onShare)
            ControlButton(icon = PantopusIcon.MoreHorizontal, label = "More actions", onClick = onMore)
        }
    }
}

@Composable
private fun ControlButton(
    icon: PantopusIcon,
    label: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(34.dp)
                .clip(CircleShape)
                .background(PantopusColors.appText.copy(alpha = 0.32f))
                .clickable(onClick = onClick)
                .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 19.dp, tint = PantopusColors.appTextInverse)
    }
}

private fun galleryTile(item: BusinessGalleryItem): GalleryTile =
    GalleryTile(
        id = item.id,
        imageUrl = item.imageUrl,
        label = item.label,
        tint = galleryTint(item.tint),
        icon = if (item.moreCount == null) PantopusIcon.Image else null,
        moreCount = item.moreCount,
    )

private fun galleryTint(tint: BusinessGalleryTint): Color =
    when (tint) {
        BusinessGalleryTint.Primary -> PantopusColors.business
        BusinessGalleryTint.Success -> PantopusColors.success
        BusinessGalleryTint.Slate -> PantopusColors.slate
        BusinessGalleryTint.Deep -> PantopusColors.businessDark
    }

// MARK: - Loading / NotFound / Error / overflow

@Composable
internal fun LoadingLayout(onBack: () -> Unit) {
    Column(modifier = Modifier.fillMaxSize().testTag("businessProfile.loading")) {
        ContentDetailTopBar(title = null, onBack = onBack)
        Box(modifier = Modifier.fillMaxWidth().height(116.dp).background(PantopusColors.businessBg))
        Column(
            modifier = Modifier.fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Shimmer(width = 68.dp, height = 68.dp, cornerRadius = 18.dp)
            Shimmer(width = 200.dp, height = 22.dp, cornerRadius = Radii.sm)
            Shimmer(width = 130.dp, height = 14.dp, cornerRadius = Radii.sm)
            Shimmer(width = 320.dp, height = 64.dp, cornerRadius = Radii.lg)
            Shimmer(width = 320.dp, height = 120.dp, cornerRadius = Radii.lg)
        }
    }
}

@Composable
internal fun NotFoundLayout(
    onBack: () -> Unit,
    onRetry: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize().testTag("businessProfile.notFound")) {
        ContentDetailTopBar(title = null, onBack = onBack)
        EmptyState(
            icon = PantopusIcon.Building2,
            headline = "Business not found",
            subcopy = "This business may have moved or unpublished their profile.",
            ctaTitle = "Try again",
            onCta = onRetry,
        )
    }
}

@Composable
private fun ErrorLayout(
    onBack: () -> Unit,
    message: String,
    onRetry: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize().testTag("businessProfile.error")) {
        ContentDetailTopBar(title = null, onBack = onBack)
        EmptyState(
            icon = PantopusIcon.AlertCircle,
            headline = "Couldn't load this business",
            subcopy = message,
            ctaTitle = "Try again",
            onCta = onRetry,
        )
    }
}

@Composable
private fun OverflowSheetContent(
    onSave: () -> Unit,
    onSendInChat: (() -> Unit)?,
    onShare: () -> Unit,
    onReport: () -> Unit,
    onCancel: () -> Unit,
    showEdit: Boolean = false,
    showSave: Boolean = true,
    saveLabel: String = "Save business",
    onEdit: () -> Unit = {},
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.s5),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        if (showEdit) {
            OverflowRow(label = "Edit business page", onClick = onEdit)
        }
        if (showSave) {
            OverflowRow(label = saveLabel, onClick = onSave)
        }
        if (onSendInChat != null) OverflowRow(label = "Send in a chat", onClick = onSendInChat)
        OverflowRow(label = "Share business", onClick = onShare)
        OverflowRow(label = "Report", destructive = true, onClick = onReport)
        OverflowRow(label = "Cancel", onClick = onCancel)
    }
}

@Composable
private fun BusinessProfileSaveUndoSnackbar(
    undo: SavedPlaceUndo,
    onUndo: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appText.copy(alpha = 0.95f))
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .testTag("savedPlaces.undoSnackbar"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(PantopusIcon.CheckCircle, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextInverse)
        Text(
            text = "Removed \"${undo.dto.label}\"",
            color = PantopusColors.appTextInverse,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.padding(start = Spacing.s3).weight(1f),
        )
        Text(
            text = "Undo",
            color = PantopusColors.primary300,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.Bold,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .clickable(onClick = onUndo)
                    .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                    .testTag("savedPlaces.undoSnackbar.undo"),
        )
    }
}

@Composable
private fun BusinessProfileSaveToast(
    toast: SavedPlacesToast,
    modifier: Modifier = Modifier,
) {
    Toast(
        text = toast.text,
        appearance =
            ToastAppearance(
                background = if (toast.isError) PantopusColors.error else PantopusColors.appText.copy(alpha = 0.9f),
                foreground = PantopusColors.appTextInverse,
                textStyle = PantopusTextStyle.small,
            ),
        modifier =
            modifier
                .testTag("savedPlaces.toast"),
    )
}

private fun List<SavedPlaceDto>.isSaved(pending: PendingSavePlace): Boolean =
    any { dto ->
        savedPlaceMatchKey(dto.geocodePlaceId, dto.latitude, dto.longitude) ==
            savedPlaceMatchKey(pending.geocodePlaceId, pending.latitude, pending.longitude)
    }

private fun savedPlaceMatchKey(
    geocodePlaceId: String?,
    latitude: Double,
    longitude: Double,
): String =
    if (!geocodePlaceId.isNullOrBlank()) {
        "gid:$geocodePlaceId"
    } else {
        String.format(Locale.US, "ll:%.5f,%.5f", latitude, longitude)
    }

@Composable
private fun OverflowRow(
    label: String,
    destructive: Boolean = false,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(onClick = onClick)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text = label,
            style = PantopusTextStyle.body,
            color = if (destructive) PantopusColors.error else PantopusColors.appText,
        )
    }
}
