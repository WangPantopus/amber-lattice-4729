@file:Suppress("MagicNumber", "PackageNaming", "LongMethod")

package app.pantopus.android.ui.screens.contentdetail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.listing_offers.ListingConfirmDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.models.listings.ListingBestByDay
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.models.payments.CreatePaymentIntentRequest
import app.pantopus.android.data.api.models.payments.PaymentIntentSheetParamsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.listing_offers.ListingOffersRepository
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.listings.PlacePoint
import app.pantopus.android.data.payments.PaymentsRepository
import app.pantopus.android.ui.screens.compose.listing.showsArea
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.marketplace.ListingGradient
import app.pantopus.android.ui.screens.marketplace.LookedFor
import app.pantopus.android.ui.screens.saved.SavedDoor
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import app.pantopus.android.ui.screens.trades.isOpenForTrades
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
@Suppress("TooManyFunctions")
class ListingDetailViewModel
    @Inject
    constructor(
        private val repo: ListingsRepository,
        private val offersRepo: ListingOffersRepository,
        private val auth: AuthRepository,
        private val paymentsRepo: PaymentsRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        companion object {
            const val LISTING_ID_KEY = "listingId"
            private const val ON_SALE = "active"
            private const val NOT_BACK_YET = "It isn’t back on sale yet. Try again."
            private const val NOT_CONFIRMED_BACK = "We couldn’t confirm that it’s back on sale. Check your connection and try again."

            /** The listing's public web page, the link the cover's share chip sends (as the gig detail's share does). */
            fun shareUrl(listingId: String): String = "https://pantopus.com/listing/$listingId"
        }

        val listingId: String = savedStateHandle.get<String>(LISTING_ID_KEY) ?: ""

        private val _state = MutableStateFlow<ContentDetailUiState>(ContentDetailUiState.Loading)
        val state: StateFlow<ContentDetailUiState> = _state.asStateFlow()

        private var rawListing: ListingDto? = null
        private var acceptedOffer: ListingOfferDto? = null

        /** The viewer's own open (pending or countered) offer; the dock then shows it in place of "Make offer". */
        private var myOffer: ListingOfferDto? = null

        /** The viewer's newest offer, whatever became of it. */
        private var newestOffer: ListingOfferDto? = null
        private var checkoutReadFailed = false
        private var isCheckingOut = false
        private var isConfirming = false
        private var isPuttingBack = false

        /** Something they tapped is on its way: the page isn't read over it. */
        private val isSending: Boolean get() = isCheckingOut || isConfirming || isPuttingBack
        private var checkoutUserId: String? = null
        private var checkoutOfferId: String? = null
        private var readInFlight = false

        private val _saved = MutableStateFlow(false)

        /** Whether the viewer has saved this listing (`userHasSaved`); drives the cover's bookmark chip. */
        val saved: StateFlow<Boolean> = _saved.asStateFlow()
        private var saveInFlight = false

        /** Current listing snapshot — null until the first fetch resolves. */
        fun listingSnapshot(): ListingDto? = rawListing

        private val _heldOffer = MutableStateFlow<String?>(null)

        /** "Your offer $60" for the page's body: on something held, the bar only says "Pickup pending". */
        val heldOffer: StateFlow<String?> = _heldOffer.asStateFlow()

        private fun heldOfferLabel(): String? {
            val offer = myOffer?.takeIf { rawListing?.status == "pending_pickup" && !isOwnedByMe() } ?: return null
            return offer.amount?.takeIf { it > 0 }?.let { "Your offer ${Projection.usd(it)}" } ?: "Your offer"
        }

        /** The viewer's open offer on this listing, shown with Withdraw when they tap "Your offer". */
        fun myOfferSnapshot(): ListingOfferDto? = myOffer

        /** How the viewer's own offer stands, also once it is over. */
        fun newestOfferSnapshot(): ListingOfferDto? = acceptedOffer ?: myOffer ?: newestOffer

        /** The seller corrected something under the viewer's offer: that comes before paying for it. */
        fun mustLookAgain(): Boolean = (acceptedOffer ?: myOffer)?.view?.outdated != null && !isSold()

        /**
         * True when the loaded listing is owned by the currently signed-in
         * user. Drives the dock's "Make offer" → "View offers" swap.
         */
        fun isOwnedByMe(): Boolean {
            val owner = rawListing?.userId?.takeIf { it.isNotEmpty() } ?: return false
            val me = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id ?: return false
            return owner == me
        }

        /** Whether the seller's page has the server's badge for whom it is kept; null until that was asked. */
        private var sellersBadge: Boolean? = null

        fun onSellersBadge(isShown: Boolean) {
            if (sellersBadge == isShown) return
            sellersBadge = isShown
            if (_state.value is ContentDetailUiState.Loaded) rebuild()
        }

        /** Where the server's badge says how it stands, the page adds no word of its own ("Pickup pending" beside "Reserved"). */
        private fun hasBadge(): Boolean =
            when {
                rawListing?.item == null -> false
                isOwnedByMe() -> sellersBadge != false
                else -> acceptedOffer?.badge != null
            }

        /** True when the loaded listing is sold; its dock then offers "Find similar" instead of an offer. */
        fun isSold(): Boolean = rawListing?.let { Projection.isSold(it) } == true

        /**
         * The cover's bookmark chip. `POST /api/listings/:id/save` asks for the state it wants and answers it: the
         * chip flips at once and settles on that answer, or flips back; [onSettled] is told what happened.
         */
        fun toggleSave(onSettled: (words: String, isError: Boolean) -> Unit = { _, _ -> }) {
            if (saveInFlight || rawListing == null) return
            saveInFlight = true
            val target = !_saved.value
            _saved.value = target
            viewModelScope.launch {
                when (val result = repo.save(listingId, saved = target)) {
                    is NetworkResult.Success -> {
                        _saved.value = result.data.saved ?: target
                        onSettled(if (target) SavedDoor.SAVED else SavedDoor.REMOVED, false)
                    }
                    is NetworkResult.Failure -> {
                        _saved.value = !target
                        onSettled(if (target) "Couldn't save this item. Try again." else SavedDoor.NOT_REMOVED, true)
                    }
                }
                saveInFlight = false
            }
        }

        /** Something they look for: the main action is to write to them. */
        fun takesOnlyMessages(): Boolean =
            rawListing?.let { Projection.takesOnlyMessages(it, isOwnedByMe(), hasOwn = myOffer != null || hasCheckoutAction()) } == true

        /** The seller's own and sold: a trade that ended without both yeses can put it back. */
        fun isMineAndSold(): Boolean = isOwnedByMe() && rawListing?.let { Projection.isSold(it) } == true

        /** The seller's own, off sale and not sold: its main action is to put it back. */
        fun canPutBack(): Boolean = isOwnedByMe() && rawListing?.let { Projection.isOffSale(it) } == true

        /**
         * `PATCH /api/listings/:id/status`. Whatever the answer was, or when none came, the listing is read again and the page
         * shows what is true. A refusal is said in the server's words, while it is off sale still: of two taps in one moment one
         * can be refused although it went back.
         */
        fun putBackOnSale(
            onDone: () -> Unit,
            onError: (String) -> Unit,
        ) {
            // A sold item goes back too, from a trade that ended without both yeses: the trade's card asks for it.
            val fromSold = isMineAndSold()
            val stillOff = { if (fromSold) isMineAndSold() else canPutBack() }
            if (isPuttingBack || readInFlight || !stillOff()) return
            isPuttingBack = true
            rebuild()
            viewModelScope.launch {
                val error = (repo.putBackOnSale(listingId) as? NetworkResult.Failure)?.error
                val read = (repo.detail(listingId) as? NetworkResult.Success)?.data?.listing
                rawListing = read ?: rawListing?.let { if (error == null) it.copy(status = ON_SALE, soldAt = null) else it }
                isPuttingBack = false
                rebuild()
                when {
                    rawListing?.status == ON_SALE -> onDone()
                    // Sold or changed by them somewhere else: the page says so itself.
                    !stillOff() -> Unit
                    error is NetworkError.ClientError || error is NetworkError.Forbidden -> onError(error.message)
                    else -> onError(if (read == null) NOT_CONFIRMED_BACK else NOT_BACK_YET)
                }
            }
        }

        fun load() {
            if (readInFlight || isSending) return
            viewModelScope.launch { refreshContent() }
        }

        /** Read again behind what is on the screen, after an answer about a trade: what is kept or on sale changed. */
        fun readAgain() {
            if (readInFlight || isSending || rawListing == null) return
            readInFlight = true
            viewModelScope.launch {
                try {
                    (repo.detail(listingId) as? NetworkResult.Success)?.let {
                        rawListing = it.data.listing
                        refreshCheckout()
                        rebuild()
                    }
                } finally {
                    readInFlight = false
                }
            }
        }

        private suspend fun refreshContent() {
            readInFlight = true
            _state.value = ContentDetailUiState.Loading
            try {
                when (val result = repo.detail(listingId)) {
                    is NetworkResult.Success -> {
                        rawListing = result.data.listing
                        _saved.value = result.data.listing.userHasSaved == true
                        refreshCheckout()
                        rebuild()
                    }
                    is NetworkResult.Failure ->
                        _state.value = ContentDetailUiState.Error(result.error.displayMessage("Couldn't load detail."))
                }
            } finally {
                readInFlight = false
            }
        }

        private suspend fun refreshCheckout() {
            acceptedOffer = null
            myOffer = null
            newestOffer = null
            checkoutReadFailed = false
            val viewerId = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id ?: return
            // A sold listing still tells its buyer that it is theirs, where the server says more than a price.
            if (isOwnedByMe() || (isSold() && rawListing?.item == null)) return
            when (val offers = offersRepo.listOffers(listingId)) {
                is NetworkResult.Success -> {
                    newestOffer =
                        offers.data.offers
                            .filter { (it.buyerId ?: it.buyer?.id) == viewerId }
                            .maxByOrNull { it.updatedAt.orEmpty() }
                    acceptedOffer =
                        offers.data.offers.firstOrNull {
                            it.status == "accepted" && (it.buyerId ?: it.buyer?.id) == viewerId
                        }
                    // The server allows one open offer per buyer; a new one is refused while it stands.
                    myOffer =
                        offers.data.offers.firstOrNull {
                            it.status in setOf("pending", "countered") && (it.buyerId ?: it.buyer?.id) == viewerId
                        }
                    acceptedOffer?.let { paymentsRepo.reconcileListingConfirmation(viewerId, listingId, it) }
                }
                is NetworkResult.Failure -> checkoutReadFailed = true
            }
        }

        private val isAwaitingConfirmation: Boolean
            get() =
                paymentsRepo.isListingConfirmationPending(
                    (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id,
                    listingId,
                )

        fun hasCheckoutAction(): Boolean =
            !isSold() && !isOwnedByMe() && (acceptedOffer != null || checkoutReadFailed || isAwaitingConfirmation)

        /** It is kept for this buyer: paying and saying that they have it happen on its own page, after what they look at first. */
        fun isKept(): Boolean = rawListing?.item != null && acceptedOffer?.reservation != null

        /**
         * "Do you have it?", while the buyer's card is held and the server asks. It stands also without the deal agent's other
         * screens: only this yes charges the card, and a card sale can't end without it.
         */
        fun confirmSnapshot(): ListingConfirmDto? =
            acceptedOffer?.checkout?.confirm?.takeIf {
                !isAwaitingConfirmation && !checkoutReadFailed && !isKept() && it.yes.isNotBlank()
            }

        private fun checkoutButton(): ContentDetailDockButton? {
            val summary = acceptedOffer?.checkout
            return when {
                isConfirming -> ContentDetailDockButton("Saving…", PantopusIcon.Clock, enabled = false)
                mustLookAgain() -> ContentDetailDockButton("Look at it again")
                isKept() -> ContentDetailDockButton("See what comes next")
                isCheckingOut -> ContentDetailDockButton("Checking payment…", PantopusIcon.Clock, enabled = false)
                isAwaitingConfirmation -> ContentDetailDockButton("Check payment status", PantopusIcon.Clock)
                checkoutReadFailed -> ContentDetailDockButton("Check payment", PantopusIcon.Clock)
                acceptedOffer == null -> null
                summary == null -> ContentDetailDockButton("Check payment", PantopusIcon.Clock)
                confirmSnapshot() != null -> ContentDetailDockButton(confirmSnapshot()?.yes.orEmpty())
                summary.canContinue && summary.state in setOf("ready", "retry", "pending") ->
                    ContentDetailDockButton(if (summary.state == "retry") "Retry checkout" else "Continue checkout")
                else -> checkoutStatusButton(summary.state)
            }
        }

        private fun checkoutStatusButton(state: String): ContentDetailDockButton {
            val label =
                when (state) {
                    "authorized" -> "Payment authorized"
                    "processing" -> "Payment processing"
                    "paid" -> "Payment received"
                    "refund_pending" -> "Refund processing"
                    "partially_refunded" -> "Partially refunded"
                    "refunded" -> "Payment refunded"
                    "disputed" -> "Payment disputed"
                    "not_payable" -> "Pickup pending"
                    else -> null
                }
            return if (label == null) {
                ContentDetailDockButton("Check payment", PantopusIcon.Clock)
            } else {
                ContentDetailDockButton(label, PantopusIcon.Clock, enabled = false)
            }
        }

        private fun canContinueCheckout(): Boolean {
            val summary = acceptedOffer?.checkout ?: return false
            return !checkoutReadFailed && !isAwaitingConfirmation && summary.canContinue &&
                summary.state in setOf("ready", "retry", "pending")
        }

        private fun rebuild() {
            val listing = rawListing ?: return
            val confirm = confirmSnapshot()
            // Its own flow: taking the offer back changes nothing else on a held item's page.
            _heldOffer.value = heldOfferLabel()
            val shown = Projection.project(listing, isOwnedByMe(), checkoutButton(), myOffer, hasBadge(), isPuttingBack)
            _state.value =
                ContentDetailUiState.Loaded(
                    if (confirm == null || isSold()) shown else shown.copy(dock = shown.dock.copy(note = confirm.body)),
                )
        }

        /**
         * The buyer has it: charges their held card for exactly the [confirm] they read. "Paid" is said only once the server
         * says so; after an answer that didn't arrive, the offer itself is read again.
         */
        fun confirmReceived(
            confirm: ListingConfirmDto,
            onPaid: () -> Unit,
            onError: (String) -> Unit,
        ) {
            val offer = acceptedOffer
            if (offer == null || isConfirming || readInFlight) return
            isConfirming = true
            rebuild()
            viewModelScope.launch {
                val error = (offersRepo.confirmReceived(listingId, offer.id, confirm) as? NetworkResult.Failure)?.error
                val refused = error is NetworkError.ClientError || error is NetworkError.Forbidden
                val paid = error == null || (!refused && isCompleted(offer.id))
                isConfirming = false
                refreshContent()
                when {
                    paid -> onPaid()
                    refused -> onError(error?.message.orEmpty())
                    else -> onError(DealWords.UNHEARD)
                }
            }
        }

        private suspend fun isCompleted(offerId: String): Boolean =
            (offersRepo.listOffers(listingId) as? NetworkResult.Success)
                ?.data
                ?.offers
                ?.any { it.id == offerId && it.status == "completed" } == true

        fun continueCheckout(
            onReady: (PaymentIntentSheetParamsDto) -> Unit,
            onError: (String) -> Unit,
            onPending: () -> Unit = {},
        ) {
            if (isCheckingOut || readInFlight) return
            val offer = acceptedOffer
            if (offer == null || !canContinueCheckout()) {
                viewModelScope.launch {
                    refreshContent()
                    if (checkoutReadFailed || acceptedOffer?.checkout == null || acceptedOffer?.checkout?.state == "unavailable") {
                        onError("Payment status is unavailable. Please try again.")
                    } else if (isAwaitingConfirmation) {
                        onPending()
                    }
                }
                return
            }
            checkoutUserId = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id
            checkoutOfferId = offer.id
            isCheckingOut = true
            rebuild()
            viewModelScope.launch {
                when (
                    val result =
                        paymentsRepo.createPaymentIntent(
                            CreatePaymentIntentRequest(listingId = listingId, offerId = offer.id),
                        )
                ) {
                    is NetworkResult.Success -> {
                        if (result.data.clientSecret.isNullOrBlank()) {
                            isCheckingOut = false
                            rebuild()
                            onError("Couldn't start checkout. Please try again.")
                        } else {
                            onReady(result.data)
                        }
                    }
                    is NetworkResult.Failure -> {
                        isCheckingOut = false
                        rebuild()
                        onError(result.error.displayMessage("Couldn't start checkout. Please try again."))
                    }
                }
            }
        }

        fun onCheckoutOutcome(
            outcome: CheckoutOutcome,
            onError: (String) -> Unit,
            onPending: () -> Unit = {},
        ) {
            viewModelScope.launch {
                if (outcome == CheckoutOutcome.Paid) {
                    // Keep the submission across screen re-entry while the webhook is pending.
                    val viewerId = checkoutUserId
                    val offerId = checkoutOfferId
                    if (viewerId != null && offerId != null) {
                        paymentsRepo.markListingConfirmationPending(viewerId, listingId, offerId)
                    }
                    refreshContent()
                    if (isAwaitingConfirmation) onPending()
                }
                checkoutUserId = null
                checkoutOfferId = null
                isCheckingOut = false
                if (_state.value !is ContentDetailUiState.Error) rebuild()
                if (outcome is CheckoutOutcome.Declined) onError(outcome.message ?: "Payment failed. Please try again.")
            }
        }

        /**
         * The buyer's offer → `POST /api/listings/:id/offers`, the route whose offers the seller sees under
         * "View offers". [onFailure] gets the server's reason (e.g. an offer is already pending).
         */
        fun makeOffer(
            amount: Double?,
            message: String?,
            onFailure: (String) -> Unit = {},
            onResult: (Boolean) -> Unit = {},
        ) {
            viewModelScope.launch {
                when (val result = offersRepo.create(listingId, amount, message)) {
                    is NetworkResult.Success -> {
                        // The dock shows the sent offer at once ("Your offer $X").
                        myOffer = result.data.offer
                        rebuild()
                        onResult(true)
                    }
                    is NetworkResult.Failure -> {
                        onFailure(result.error.displayMessage("Couldn't send your offer. Please try again."))
                        onResult(false)
                    }
                }
            }
        }

        /**
         * The buyer withdraws their open offer → `POST /api/listings/:id/offers/:offerId/withdraw`, as on web; the dock
         * returns to "Make offer". [onFailure] gets the server's reason.
         */
        fun withdrawOffer(
            onFailure: (String) -> Unit = {},
            onResult: (Boolean) -> Unit = {},
        ) {
            val offer = myOffer ?: return onResult(false)
            viewModelScope.launch {
                when (val result = offersRepo.withdraw(listingId, offer.id)) {
                    is NetworkResult.Success -> {
                        myOffer = null
                        rebuild()
                        onResult(true)
                    }
                    is NetworkResult.Failure -> {
                        onFailure(result.error.displayMessage("Couldn't withdraw your offer. Please try again."))
                        onResult(false)
                    }
                }
            }
        }

        /**
         * The buyer accepts the seller's counter → `POST /api/listings/:id/offers/:offerId/accept`, as web's "Accept".
         * The listing is then held for them, so the detail reloads and the dock offers the accepted offer's checkout.
         * [onFailure] gets the server's reason.
         */
        fun acceptCounter(
            onFailure: (String) -> Unit = {},
            onResult: (Boolean) -> Unit = {},
        ) {
            val offer = myOffer?.takeIf { it.status == "countered" } ?: return onResult(false)
            viewModelScope.launch {
                when (val result = offersRepo.accept(listingId, offer)) {
                    is NetworkResult.Success -> {
                        onResult(true)
                        refreshContent()
                    }
                    is NetworkResult.Failure -> {
                        onFailure(result.error.displayMessage("Couldn't accept the counter-offer. Please try again."))
                        onResult(false)
                    }
                }
            }
        }

        object Projection {
            fun project(
                listing: ListingDto,
                isViewerOwner: Boolean = false,
                checkoutButton: ContentDetailDockButton? = null,
                myOffer: ListingOfferDto? = null,
                hasBadge: Boolean = false,
                isPuttingBack: Boolean = false,
            ): ContentDetailContent {
                val isFree = listing.isFree ?: false
                val sold = isSold(listing)
                // An accepted offer or trade holds the listing for that buyer until the handoff.
                val onHold = !sold && listing.status == "pending_pickup"
                val priceLine = listingPriceLine(listing, isFree)
                val imageUrl = listing.firstImage ?: listing.mediaUrls?.firstOrNull()
                val cover =
                    ContentDetailCover(
                        imageUrl = imageUrl,
                        gradient = ListingGradient.from(listing.id),
                        placeholderIcon = placeholderIcon(listing.category, listing.layer),
                        pageCount = (listing.mediaUrls?.size ?: 1).coerceAtLeast(1),
                        activePage = 0,
                        sold = sold,
                        glassActions = listOf(PantopusIcon.Share, PantopusIcon.Bookmark),
                    )
                // The real seller (name, photo, verification) from the listing's creator identity.
                val seller = listing.creator
                val sellerName = seller?.resolvedDisplayName() ?: "Seller"
                val counterparty =
                    ContentDetailCounterparty(
                        displayName = sellerName,
                        initials = GigDetailViewModel.Projection.initialsFromName(sellerName),
                        avatarUrl = seller?.resolvedAvatarUrl(),
                        identityKind = "personal",
                        verified = seller?.resolvedVerified() == true,
                        rating = null,
                        trailing = listing.locationName,
                        // The seller viewing their own listing has no one to message here.
                        showsMessageButton = !isViewerOwner,
                    )
                val modules =
                    buildList {
                        listing.description?.takeIf { it.isNotEmpty() }?.let {
                            add(ContentDetailModule.Description(id = "desc", title = "Description", icon = null, body = it))
                        }
                        val detailRows =
                            buildList {
                                conditionLabel(listing.condition)?.let {
                                    add(ContentDetailModule.DetailsGrid.Row("Condition", it))
                                }
                                listing.ingredients?.takeIf { it.isNotEmpty() }?.let {
                                    add(ContentDetailModule.DetailsGrid.Row("Ingredients", it.joinToString(", ")))
                                }
                                ListingBestByDay.label(listing.bestByDate)?.let {
                                    add(ContentDetailModule.DetailsGrid.Row("Best by", it))
                                }
                                listing.locationName?.takeIf { it.isNotEmpty() }?.let {
                                    add(ContentDetailModule.DetailsGrid.Row("Location", it))
                                }
                                pinRow(listing).takeIf { isViewerOwner }?.let(::add)
                            }
                        if (detailRows.isNotEmpty()) {
                            add(
                                ContentDetailModule.DetailsGrid(
                                    id = "details",
                                    title = "Details",
                                    icon = PantopusIcon.AlertCircle,
                                    rows = detailRows,
                                ),
                            )
                        }
                        // The seller's own page would have their home itself: what buyers see is said there instead.
                        aboutWhere(listing).takeIf { !isViewerOwner }?.let(::add)
                    }
                val hasOwn = listOf(checkoutButton, myOffer).any { it != null }
                val dock =
                    dock(listing, sold, onHold, isViewerOwner, checkoutButton, myOffer)
                        .whereNobodyCanOffer(listing, isViewerOwner, isPuttingBack, hasOwn)
                return ContentDetailContent(
                    kind = ContentDetailKind.Listing,
                    cover = cover,
                    statusPill = gonePill(listing, isViewerOwner) ?: statusPill(sold = sold, onHold = onHold && !hasBadge),
                    hero =
                        ContentDetailHero(
                            title = listing.title ?: "Listing",
                            priceLine = priceLine,
                            // Nobody asks a seller whether a rent is by the week or the month.
                            priceCaption = null,
                            priceBeside = LookedFor.besideOnPage(listing),
                            priceSpoken = LookedFor.spokenOnPage(listing),
                            priceStrikethrough = sold,
                            inlinePills = inlinePills(listing, isFree),
                        ),
                    counterparty = counterparty,
                    modules = modules,
                    trustCapsules = emptyList(),
                    dock = dock,
                )
            }

            /** About where it is, where the seller shows it: the server's own point near it, in a circle that has the place in it. */
            private fun aboutWhere(listing: ListingDto): ContentDetailModule.LocationMap? =
                PlacePoint.of(listing.latitude, listing.longitude)?.takeUnless { isSold(listing) }?.let {
                    ContentDetailModule.LocationMap(
                        latitude = it.latitude,
                        longitude = it.longitude,
                        isApproximate = true,
                        footnote =
                            if (listing.listingType == "wanted_request") {
                                ABOUT_WHERE
                            } else {
                                "$ABOUT_WHERE The seller shares the address after saying yes."
                            },
                        radiusMeters = AS_FAR_AS_IT_IS_MOVED,
                    )
                }

            private fun pinRow(listing: ListingDto): ContentDetailModule.DetailsGrid.Row? =
                ContentDetailModule.DetailsGrid.Row("On the map", "Buyers see a pin near it").takeIf { listing.showsArea == true }

            private const val ABOUT_WHERE = "About where it is, not the exact spot."

            /** `approx_area` moves a point by less than 0.008 degrees each way (backend/utils/locationPrivacy.js): the farthest that is, in meters. */
            private const val AS_FAR_AS_IT_IS_MOVED = 1_250.0

            private fun dock(
                listing: ListingDto,
                sold: Boolean,
                onHold: Boolean,
                isViewerOwner: Boolean,
                checkoutButton: ContentDetailDockButton?,
                myOffer: ListingOfferDto?,
            ): ContentDetailDock =
                if (sold) {
                    ContentDetailDock(
                        secondary = ContentDetailDockButton(label = "Seller", icon = PantopusIcon.ShoppingBag),
                        primary = ContentDetailDockButton(label = "Find similar", icon = PantopusIcon.Search),
                    )
                } else if (!isViewerOwner && checkoutButton != null) {
                    ContentDetailDock(
                        secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                        primary = checkoutButton,
                    )
                } else if (onHold && !isViewerOwner) {
                    // A held listing takes no new offers (the server refuses them); its seller still reaches the offers.
                    ContentDetailDock(
                        secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                        primary = ContentDetailDockButton(label = "Pickup pending", icon = PantopusIcon.Clock, enabled = false),
                    )
                } else {
                    // The buyer's open offer replaces "Make offer": "Your offer $20" (free-listing interest has no amount).
                    val myOfferAmount = myOffer?.amount?.takeIf { it > 0 }
                    val primaryLabel =
                        when {
                            isViewerOwner -> "View offers"
                            // Something given away takes no price: as on the website.
                            myOffer == null -> if (listing.isFree == true) "I'm interested" else "Make offer"
                            myOfferAmount != null -> "Your offer ${usd(myOfferAmount)}"
                            else -> "Your offer"
                        }
                    ContentDetailDock(
                        secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                        primary = ContentDetailDockButton(label = primaryLabel),
                    )
                }

            /** The bar at the bottom of something that is off sale, or that is looked for: the server refuses every offer. Else as it was. */
            private fun ContentDetailDock.whereNobodyCanOffer(
                listing: ListingDto,
                isViewerOwner: Boolean,
                isPuttingBack: Boolean,
                /** The reader's own offer or payment for it isn't over: the way to that stays. */
                hasOwn: Boolean,
            ): ContentDetailDock =
                when {
                    takesOnlyMessages(listing, isViewerOwner, hasOwn) ->
                        ContentDetailDock(primary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send))
                    !isOffSale(listing) -> this
                    isViewerOwner -> sellersOffSaleDock(isPuttingBack)
                    hasOwn -> this
                    else ->
                        ContentDetailDock(
                            secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                            primary = ContentDetailDockButton(label = "Not for sale any more", enabled = false),
                        )
                }

            /** The way to the offers it had stays, under the button that puts it back. */
            private fun sellersOffSaleDock(isPuttingBack: Boolean): ContentDetailDock =
                ContentDetailDock(
                    secondary = ContentDetailDockButton(label = "Message", icon = PantopusIcon.Send),
                    primary =
                        if (isPuttingBack) {
                            ContentDetailDockButton("Putting it back…", PantopusIcon.Clock, enabled = false)
                        } else {
                            ContentDetailDockButton("Put it back on sale")
                        },
                    quiet = ContentDetailDockButton("View offers"),
                )

            /** Somebody looks for it: there is nothing to buy, and a message is the way to them. */
            fun takesOnlyMessages(
                listing: ListingDto,
                isViewerOwner: Boolean,
                hasOwn: Boolean,
            ): Boolean = LookedFor.isIt(listing) && listing.status == "active" && !isViewerOwner && !hasOwn

            /** To everybody but its seller, in the website's word. */
            private fun gonePill(
                listing: ListingDto,
                isViewerOwner: Boolean,
            ): ContentDetailPill? =
                ContentDetailPill(
                    id = "status",
                    label = "Archived",
                    icon = PantopusIcon.File,
                    tone = ContentDetailPill.Tone.Neutral,
                ).takeIf { !isViewerOwner && isOffSale(listing) }

            /** "$20" or "$20.50", as the price line shows amounts. */
            fun usd(amount: Double): String =
                if (amount % 1.0 == 0.0) "$${amount.toInt()}" else String.format(java.util.Locale.US, "$%.2f", amount)

            fun isSold(listing: ListingDto): Boolean = listing.soldAt != null || listing.status == "sold"

            /** Taken down, or its time ran out: nobody finds it, and its seller can put it back. */
            fun isOffSale(listing: ListingDto): Boolean = listing.status == "archived" && !isSold(listing)

            // "Pickup pending" is the My Listings vocabulary for a listing held for a buyer.
            private fun statusPill(
                sold: Boolean,
                onHold: Boolean,
            ): ContentDetailPill? =
                if (sold) {
                    ContentDetailPill(
                        id = "status",
                        label = "Sold",
                        icon = PantopusIcon.AlertCircle,
                        tone = ContentDetailPill.Tone.Error,
                    )
                } else if (onHold) {
                    ContentDetailPill(
                        id = "status",
                        label = "Pickup pending",
                        icon = PantopusIcon.Clock,
                        tone = ContentDetailPill.Tone.Warning,
                    )
                } else {
                    null
                }

            private fun listingPriceLine(
                listing: ListingDto,
                isFree: Boolean,
            ): String =
                when {
                    LookedFor.isIt(listing) -> LookedFor.WANTED
                    isFree -> "Free"
                    listing.price == null -> "—"
                    listing.price % 1.0 == 0.0 -> "$${listing.price.toInt()}"
                    else -> String.format("$%.2f", listing.price)
                }

            private fun inlinePills(
                listing: ListingDto,
                isFree: Boolean,
            ): List<ContentDetailPill> =
                buildList {
                    conditionLabel(listing.condition)?.let {
                        add(
                            ContentDetailPill(
                                id = "cond",
                                label = it,
                                icon = PantopusIcon.Sparkles,
                                tone = ContentDetailPill.Tone.Success,
                            ),
                        )
                    }
                    when {
                        listing.layer == "rentals" ->
                            add(
                                ContentDetailPill(
                                    id = "rental",
                                    label = "Rental",
                                    icon = PantopusIcon.Calendar,
                                    tone = ContentDetailPill.Tone.Business,
                                ),
                            )
                        isFree ->
                            add(
                                ContentDetailPill(
                                    id = "free",
                                    label = "Free",
                                    icon = PantopusIcon.Heart,
                                    tone = ContentDetailPill.Tone.Success,
                                ),
                            )
                        else ->
                            add(
                                ContentDetailPill(
                                    id = "pickup",
                                    label = "Pickup",
                                    icon = PantopusIcon.Hand,
                                    tone = ContentDetailPill.Tone.Neutral,
                                ),
                            )
                    }
                    distanceLabel(listing.distanceMeters)?.let {
                        add(ContentDetailPill(id = "dist", label = it, tone = ContentDetailPill.Tone.Neutral))
                    }
                    if (listing.isOpenForTrades()) {
                        add(ContentDetailPill(id = "trades", label = "Open to trades", icon = PantopusIcon.ArrowRightLeft))
                    }
                }

            private fun placeholderIcon(
                category: String?,
                layer: String?,
            ): PantopusIcon {
                if (layer == "vehicles") return PantopusIcon.Send
                if (layer == "rentals") return PantopusIcon.Calendar
                return when (category) {
                    "furniture" -> PantopusIcon.Home
                    "electronics" -> PantopusIcon.Lightbulb
                    "clothing" -> PantopusIcon.ShoppingBag
                    "tools" -> PantopusIcon.Hammer
                    "books_media" -> PantopusIcon.File
                    "free_stuff" -> PantopusIcon.Heart
                    else -> PantopusIcon.ShoppingBag
                }
            }

            private fun conditionLabel(condition: String?): String? {
                if (condition.isNullOrEmpty()) return null
                return when (condition) {
                    "new" -> "New"
                    "like_new" -> "Like new"
                    "good" -> "Good"
                    "fair" -> "Fair"
                    "for_parts" -> "For parts"
                    else -> condition.replace("_", " ").replaceFirstChar { it.uppercase() }
                }
            }

            private fun distanceLabel(meters: Double?): String? {
                if (meters == null) return null
                val miles = meters / 1609.344
                return when {
                    miles < 0.1 -> "< 0.1 mi"
                    miles < 10 -> String.format("%.1f mi", miles)
                    else -> "${miles.toInt()} mi"
                }
            }
        }
    }
