@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.local_offers

import android.os.SystemClock
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.mailoffers.LocalOfferDto
import app.pantopus.android.data.api.models.mailoffers.OfferQrDto
import app.pantopus.android.data.api.models.mailoffers.OfferReadStartDto
import app.pantopus.android.data.api.models.mailoffers.OfferRedemptionDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessInvoicesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject

/** The corner mark of a paid read (tier E3). Null everywhere else: nothing about reading is ever shown. */
sealed interface OfferReadMark {
    /** [progress] 0 to 1 of the foreground time a read takes. */
    data class Reading(
        val progress: Float,
    ) : OfferReadMark

    /** "+10¢ earned" */
    data class Earned(
        val text: String,
    ) : OfferReadMark
}

/** Which button is working. */
enum class OfferAction { Save, Order, Qr, Release, Share, Say, Stop }

data class LocalOfferContent(
    val offer: LocalOfferDto,
    /** The Home the offer came to (from the shelf); null for a note addressed to the person. */
    val homeId: String?,
    val readMark: OfferReadMark? = null,
    /** The in-store QR, while it is showing. */
    val qr: OfferQrDto? = null,
    /** [qr]'s time ran out before a new one came: it is no longer shown as live (the typed code still works). */
    val qrExpired: Boolean = false,
    val working: OfferAction? = null,
    /** A calm line under the buttons: "Saved to your Vault, in Local Offers." */
    val note: String? = null,
)

sealed interface LocalOfferUiState {
    data object Loading : LocalOfferUiState

    data class Loaded(
        val content: LocalOfferContent,
    ) : LocalOfferUiState

    /** [gone]: the piece is no longer the person's to open (taken off, stopped, or the switch went off). */
    data class Error(
        val message: String,
        val gone: Boolean,
    ) : LocalOfferUiState
}

sealed interface LocalOfferEvent {
    /** The invoice checkout, with the home's coupon attached. */
    data class OpenInvoice(
        val invoiceId: String,
        val redemptionId: String,
        val deliveryId: String,
    ) : LocalOfferEvent

    data class OpenBusiness(
        val businessId: String,
    ) : LocalOfferEvent

    /** The business's page with the coupon on the bag, on one item when the business chose one (Wave D). */
    data class OpenStorefront(
        val businessId: String,
        val itemId: String?,
        val deliveryId: String,
    ) : LocalOfferEvent

    /** The app's booking flow for a service, the coupon already held for it. */
    data class OpenBooking(
        val pageSlug: String,
        val eventTypeSlug: String,
    ) : LocalOfferEvent

    /**
     * The business's checkout by its address: its counter, which the app opens itself, or a booking page while booking is
     * not in this build.
     */
    data class OpenWeb(
        val url: String,
    ) : LocalOfferEvent

    data class Toast(
        val text: String,
        val isError: Boolean = false,
    ) : LocalOfferEvent

    /** Offers from the business were stopped, or this one was not for them: the page closes. */
    data class Stopped(
        val text: String,
    ) : LocalOfferEvent
}

/**
 * Wave E: one Local Offer, opened from the Home drawer's shelf (`/api/mailbox/v2/offers/:deliveryId`).
 *
 * Opening starts a server-timed read. Only time the page is really in the foreground counts ([onForeground] /
 * [onBackground], from the screen's lifecycle): a heartbeat once four seconds of it have passed, and the close once
 * eight have. The server decides whether the read counts; the page says nothing about it unless paid reads are on for
 * the reader (`earn_eligible`), where a small ring fills and then reads "+10¢ earned".
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class LocalOfferViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val offers: MailOffersRepository,
        private val invoices: BusinessInvoicesRepository,
        private val schedulingFlags: SchedulingFeatureFlags,
    ) : ViewModel() {
        private val deliveryId: String = savedStateHandle.get<String>(DELIVERY_ID_KEY).orEmpty()
        private val homeId: String? = savedStateHandle.get<String>(HOME_ID_KEY)?.takeIf { it.isNotBlank() }

        private val _state = MutableStateFlow<LocalOfferUiState>(LocalOfferUiState.Loading)
        val state: StateFlow<LocalOfferUiState> = _state.asStateFlow()

        private val _events = MutableSharedFlow<LocalOfferEvent>(extraBufferCapacity = 4)
        val events: SharedFlow<LocalOfferEvent> = _events.asSharedFlow()

        // The timed read. The nonce lives here only, never on disk.
        private var session: OfferReadStartDto? = null
        private var readSettled = false
        private var heartbeatCounted = false
        private var beatFailures = 0
        private var activeMs = 0L
        private var foregroundSince: Long? = null
        private var inForeground = false
        private var readJob: Job? = null
        private var qrJob: Job? = null
        private var qrClock: Job? = null

        /** When the code on screen was asked for, on the clock that keeps going while the phone sleeps. */
        private var qrAskedAt = 0L

        /** Which showing of the code an answer is for: one that lands after it was hidden, or the page was put away, is left out. */
        private var qrTurn = 0

        /** The code was on screen when the page was put away: a new one is asked for when it comes back. */
        private var qrPutAway = false

        /**
         * Reads of the offer can come back in another order than they were asked in: one asked before what is shown, or before a change of
         * ours went through, says how it was, and is left out.
         */
        private var asked = 0
        private var shown = 0

        /** The booking flow was opened with the coupon: coming back ends that. */
        private var bookingOpened = false
        private var loaded = false

        fun load() {
            if (loaded) return
            loaded = true
            start()
        }

        fun retry() = start()

        private fun start() {
            _state.value = LocalOfferUiState.Loading
            viewModelScope.launch {
                when (val result = offers.startRead(deliveryId)) {
                    is NetworkResult.Success -> {
                        session = result.data
                        readSettled = false
                        heartbeatCounted = false
                        beatFailures = 0
                        activeMs = 0
                        foregroundSince = if (inForeground) SystemClock.elapsedRealtime() else null
                        val mark = if (result.data.earnEligible) OfferReadMark.Reading(0f) else null
                        val offer = result.data.offer
                        _state.value = LocalOfferUiState.Loaded(LocalOfferContent(offer, homeId ?: offer.homeId, readMark = mark))
                        runRead()
                    }
                    // An offer that ended can still be looked at (its ticket reads Expired); it just can't be read for credit.
                    is NetworkResult.Failure -> if (result.error.code == HTTP_GONE) showWithoutRead() else showFailure(result.error)
                }
            }
        }

        private suspend fun showWithoutRead() {
            when (val result = offers.offer(deliveryId)) {
                is NetworkResult.Success ->
                    _state.value = LocalOfferUiState.Loaded(LocalOfferContent(result.data, homeId ?: result.data.homeId))
                is NetworkResult.Failure -> showFailure(result.error)
            }
        }

        private fun showFailure(error: NetworkError) {
            val gone = error is NetworkError.NotFound
            _state.value =
                LocalOfferUiState.Error(
                    message = if (gone) "This offer isn't in your mailbox any more." else error.moneyMessage("Couldn't open this offer."),
                    gone = gone,
                )
        }

        // ---- foreground time ----

        /** The page is on screen with the app in front. */
        fun onForeground() {
            if (inForeground) return
            inForeground = true
            if (session != null && !readSettled) {
                foregroundSince = SystemClock.elapsedRealtime()
                runRead()
            }
            // Back from the checkout or from another app: the coupon may have been used meanwhile.
            // A hold that is found then may be another checkout's, so it is only shown, with the way to cancel it.
            bookingClosed()
            if (_state.value is LocalOfferUiState.Loaded) viewModelScope.launch { refreshOffer() }
            if (qrPutAway) showQr()
            qrPutAway = false
        }

        /** The booking flow this page opened is over: no later booking takes the coupon along. */
        private fun bookingClosed() {
            if (!bookingOpened) return
            bookingOpened = false
            offers.clearBookingCoupon()
        }

        /** The page left the screen, or the app went behind another: the time stops counting. */
        fun onBackground() {
            if (!inForeground) return
            inForeground = false
            bankForegroundTime()
            readJob?.cancel()
            qrPutAway = content()?.qr != null
            hideQr()
        }

        private fun bankForegroundTime() {
            foregroundSince?.let { activeMs += SystemClock.elapsedRealtime() - it }
            foregroundSince = null
        }

        private fun activeNow(): Long = activeMs + (foregroundSince?.let { SystemClock.elapsedRealtime() - it } ?: 0L)

        private fun runRead() {
            val open = session ?: return
            if (readSettled || !inForeground) return
            readJob?.cancel()
            readJob =
                viewModelScope.launch {
                    while (isActive && !readSettled) {
                        val active = activeNow()
                        updateMark(active, open)
                        when {
                            !heartbeatCounted && active >= open.heartbeatAfterMs -> beat(open)
                            heartbeatCounted && active >= open.verifiedAfterMs + CLOSE_MARGIN_MS -> closeRead(open, active)
                            else -> delay(TICK_MS)
                        }
                    }
                }
        }

        private fun updateMark(
            active: Long,
            open: OfferReadStartDto,
        ) {
            if (!open.earnEligible) return
            updateContent {
                if (it.readMark is OfferReadMark.Reading) {
                    it.copy(readMark = OfferReadMark.Reading((active.toFloat() / open.verifiedAfterMs).coerceIn(0f, 1f)))
                } else {
                    it
                }
            }
        }

        private suspend fun beat(open: OfferReadStartDto) {
            when (val result = offers.heartbeatRead(deliveryId, open.sessionId, open.sessionNonce)) {
                is NetworkResult.Success ->
                    if (result.data.counted) heartbeatCounted = true else delay(result.data.retryAfterMs ?: RETRY_MS)
                // A session the server no longer knows can't be verified: stop quietly. So does a phone that stays offline.
                is NetworkResult.Failure -> {
                    beatFailures += 1
                    if (result.error.code in SESSION_OVER || beatFailures >= MAX_BEAT_FAILURES) settleQuietly() else delay(RETRY_MS)
                }
            }
        }

        private suspend fun closeRead(
            open: OfferReadStartDto,
            active: Long,
        ) {
            readSettled = true
            val closed = (offers.closeRead(deliveryId, open.sessionId, open.sessionNonce, active) as? NetworkResult.Success)?.data
            val earned = closed?.earn?.takeIf { closed.verified && it.amountCents > 0 }
            updateContent {
                // The reward shows only where the server says one was reserved for this home; otherwise the ring just goes.
                it.copy(readMark = earned?.let { reward -> OfferReadMark.Earned("+${centsText(reward.amountCents)} earned") })
            }
        }

        private fun settleQuietly() {
            readSettled = true
            updateContent { it.copy(readMark = null) }
        }

        // ---- the coupon ----

        /** "Save to Vault": clips the home's coupon and files it in the Vault's Local Offers folder. */
        fun saveToVault() {
            act(OfferAction.Save) {
                when (val result = offers.clip(deliveryId, saveToVault = true)) {
                    is NetworkResult.Success -> {
                        changed()
                        updateContent { it.with(result.data.offer).copy(note = "Saved to your Vault, in Local Offers.") }
                    }
                    is NetworkResult.Failure -> refuse(result.error, "Couldn't save this coupon. Please try again.")
                }
            }
        }

        /**
         * "Order with N% off": the home's coupon (clipped now if nobody has) goes with the person's open invoice from
         * this business, where the checkout shows the discount line. With no invoice to pay, the coupon stays clipped
         * and the business's page opens.
         */
        fun order() {
            val offer = content()?.offer ?: return
            if (offer.redemption?.isHeld == true) return
            offers.noteTap(deliveryId, "order")
            act(OfferAction.Order) {
                val coupon = couponToOrderWith(offer.redemption != null)
                // The offer as it is now, its business's choice of where it is spent too. Nothing opens over a page they left.
                val now = content()?.offer?.takeUnless { it.isExpired || !inForeground }
                if (coupon != null && now != null) openCheckout(now, coupon.id)
            }
        }

        /**
         * The coupon as it is this moment ([saved]: the home has it, otherwise it is clipped now), for a checkout to start
         * with. Null when none may: someone at home may just have started one, or used it, and the page then says so.
         */
        private suspend fun couponToOrderWith(saved: Boolean): OfferRedemptionDto? {
            if (!saved) {
                val clipped = offers.clip(deliveryId, saveToVault = false)
                if (clipped is NetworkResult.Failure) refuse(clipped.error, NOT_READY)
                val made = (clipped as? NetworkResult.Success)?.data ?: return null
                changed()
                updateContent { it.with(made.offer) }
                return made.redemption.takeIf { it.isReady && !made.offer.isRedeemed }
            }
            val turn = ++asked
            val read = offers.offer(deliveryId)
            if (read is NetworkResult.Failure) refuse(read.error, NOT_READY)
            val now = (read as? NetworkResult.Success)?.data ?: return null
            // Something newer is shown already: this answer is no ground to order on.
            val taken = take(now, turn)
            return now.redemption?.takeIf { taken && it.isReady && !now.isRedeemed }
        }

        /**
         * Where the coupon is spent, as the business chose it (`order_target`). A service booked and paid online opens
         * the app's booking flow with the coupon attached (the web checkout while that flow, or paying in it, is not in
         * this build: its page would not list the service). An invoice the person owes this business takes the coupon
         * there, otherwise the counter's payment page opens with the coupon on it.
         */
        private suspend fun openCheckout(
            offer: LocalOfferDto,
            redemptionId: String,
        ) {
            val target = offer.creative.orderTarget
            val storefront = target?.storefront?.takeIf { target.available }
            if (storefront != null) {
                return _events.emit(LocalOfferEvent.OpenStorefront(storefront.businessId, storefront.itemId, deliveryId))
            }
            val booking = target?.booking?.takeIf { target.available && it.pageSlug.isNotBlank() && it.eventTypeSlug.isNotBlank() }
            if (booking != null && LaunchFeatures.publicScheduling && schedulingFlags.paidSchedulingEnabled) {
                offers.holdBookingCoupon(booking.pageSlug, booking.eventTypeSlug, deliveryId)
                bookingOpened = true
                return _events.emit(LocalOfferEvent.OpenBooking(booking.pageSlug, booking.eventTypeSlug))
            }
            if (booking == null) {
                val owed = (invoices.receivedInvoices(pageSize = INVOICE_PAGE, state = "owed") as? NetworkResult.Success)?.data?.invoices
                val invoice = owed.orEmpty().firstOrNull { it.businessUserId == offer.business.id && it.status in PAYABLE }
                if (invoice != null) return _events.emit(LocalOfferEvent.OpenInvoice(invoice.id, redemptionId, deliveryId))
            }
            if (target?.available == false) return _events.emit(LocalOfferEvent.Toast(closedText(offer), isError = true))
            updateContent { it.copy(note = "Your coupon is ready. It comes off when you pay ${offer.business.name} on Pantopus.") }
            // The web checkout takes the coupon from its link, as the web app's own "Order" button hands it over.
            val web =
                target?.url?.takeIf { ExternalLinks.webUri(it) != null }
                    ?.let { "$it${if ('?' in it) '&' else '?'}coupon=$redemptionId&offer=$deliveryId" }
            _events.emit(if (web != null) LocalOfferEvent.OpenWeb(web) else LocalOfferEvent.OpenBusiness(offer.business.id))
        }

        /** The business can't be paid on Pantopus now: the order would only lead to a closed checkout. */
        private fun closedText(offer: LocalOfferDto): String {
            val inStore = if (offer.creative.allowsQr) " You can still show the QR in store." else ""
            return "${offer.business.name} isn't taking orders on Pantopus right now.$inStore"
        }

        /** "Show QR": the five-minute code, asked again before it runs out, while the page watches for the scan. */
        fun showQr() {
            if (content()?.offer?.redemption?.isHeld == true) return
            act(OfferAction.Qr) {
                val askedAt = SystemClock.elapsedRealtime()
                val turn = qrTurn
                when (val result = offers.qr(deliveryId)) {
                    is NetworkResult.Success -> {
                        if (!inForeground || turn != qrTurn) return@act
                        showCode(result.data, askedAt)
                        watchQr()
                        refreshOffer()
                    }
                    is NetworkResult.Failure -> {
                        if (result.error.isRefusal) refreshOffer()
                        refuse(result.error, "Couldn't show the code. Please try again.")
                    }
                }
            }
        }

        /** "Cancel that checkout": the coupon is the home's again. An order already sent is cancelled from the order, and the answer says so. */
        fun cancelCheckout(version: String) {
            act(OfferAction.Release) {
                val result = offers.release(deliveryId, version)
                if (result is NetworkResult.Failure) refuse(result.error, "Couldn't cancel that checkout. Please try again.") else changed()
                if (!refreshOffer() && result is NetworkResult.Success) _events.emit(LocalOfferEvent.Toast(UNREAD, isError = true))
            }
        }

        /** The code goes, the typed one too, and an answer still on its way shows none. */
        fun hideQr() {
            qrTurn += 1
            stopWatchingQr()
            updateContent { it.copy(qr = null) }
        }

        private fun stopWatchingQr() {
            qrJob?.cancel()
            qrClock?.cancel()
        }

        private fun showCode(
            code: OfferQrDto,
            askedAt: Long,
        ) {
            qrAskedAt = askedAt
            // An answer that lands after a checkout took the coupon, it was used, or the offer ended, shows nothing; a slow one may have run out.
            updateContent {
                val gone = it.offer.redemption?.isHeld == true || it.offer.isRedeemed || it.offer.isExpired
                if (gone) it else it.copy(qr = code, qrExpired = false).onTheClock()
            }
        }

        /** The code as it stands by now. Past the offer's own end none is any use, also with no signal to hear it from. */
        private fun LocalOfferContent.onTheClock(): LocalOfferContent =
            if (offer.hasEnded()) copy(qr = null) else copy(qrExpired = qr != null && qrAge() >= qrDueMs() + QR_SPARE_MS)

        /** While the QR shows: the page flips to Redeemed when staff scan it, and the code is renewed before it expires. */
        private fun watchQr() {
            stopWatchingQr()
            if (!inForeground) return
            // On its own, so a slow answer never leaves a code that ran out shown as live.
            qrClock =
                viewModelScope.launch {
                    while (isActive && content()?.qr != null) {
                        updateContent { it.onTheClock() }
                        delay(QR_CLOCK_MS)
                    }
                }
            qrJob =
                viewModelScope.launch {
                    while (isActive) {
                        renewQrIfDue()
                        delay(QR_POLL_MS)
                        if (content()?.qr == null) return@launch
                        refreshOffer()
                        val offer = content()?.offer
                        if (offer?.isRedeemed == true || offer?.isExpired == true) {
                            updateContent { it.copy(qr = null) }
                            offers.noteShelfChanged()
                            return@launch
                        }
                    }
                }
        }

        private fun LocalOfferDto.hasEnded(): Boolean = commerceInstant(expiresAt)?.isBefore(Instant.now()) == true

        private fun qrAge(): Long = SystemClock.elapsedRealtime() - qrAskedAt

        private fun LocalOfferContent.qrDueMs(): Long = (qr?.refreshAfterSeconds ?: 0) * MILLIS

        /** Asks for a new code once this one is due, and again at each look until one comes. */
        private suspend fun renewQrIfDue() {
            val showing = content()?.takeIf { it.qr != null } ?: return
            if (qrAge() < showing.qrDueMs()) return
            val askedAt = SystemClock.elapsedRealtime()
            val turn = qrTurn
            when (val result = offers.qr(deliveryId)) {
                is NetworkResult.Success -> if (turn == qrTurn && content()?.qr != null) showCode(result.data, askedAt)
                // Used, held, ended or taken back since: no code. With no answer at all the typed one stays, as the counter asks the
                // server about it.
                is NetworkResult.Failure ->
                    if (result.error.isRefusal && turn == qrTurn) {
                        qrTurn += 1
                        updateContent { it.copy(qr = null) }
                        refuse(result.error, "This coupon can't be shown right now.")
                        refreshOffer()
                    }
            }
        }

        /** The server said no to this coupon, or to this person, rather than nothing at all. */
        private val NetworkError.isRefusal: Boolean
            get() = code in REFUSALS

        /** The offer as it is now. A code from before a checkout took the coupon, or it was used or ran out, is no use: it goes at once. */
        private fun LocalOfferContent.with(fresh: LocalOfferDto): LocalOfferContent =
            copy(offer = fresh, qr = qr.takeUnless { fresh.redemption?.isHeld == true || fresh.isRedeemed || fresh.isExpired })

        /** A change of ours went through: whatever was asked before now is from before it. */
        private fun changed() {
            shown = ++asked
        }

        /** Shows it, unless something newer is; false then. */
        private fun take(
            fresh: LocalOfferDto,
            turn: Int,
        ): Boolean {
            if (turn < shown) return false
            shown = turn
            updateContent { it.with(fresh) }
            return true
        }

        /** The offer read again; false when it couldn't be. */
        private suspend fun refreshOffer(): Boolean {
            val turn = ++asked
            val result = offers.offer(deliveryId)
            if (result is NetworkResult.Failure && result.error.isRefusal) {
                hideQr()
                // An answer that was asked for before this no doesn't bring it back.
                changed()
            }
            // Not theirs, or not there any more: nothing of it stays on screen.
            if (result is NetworkResult.Failure && result.error.code in GONE) showFailure(result.error)
            val fresh = (result as? NetworkResult.Success)?.data ?: return false
            val justUsed = fresh.isRedeemed && content()?.offer?.isRedeemed == false
            if (take(fresh, turn) && justUsed) offers.noteOfferUsed()
            return true
        }

        /** "Stop offers from <business>": one tap. Its other unopened pieces leave the shelf at once. */
        fun stopBusiness() {
            val offer = content()?.offer ?: return
            act(OfferAction.Stop) {
                when (val result = offers.dismiss(deliveryId, stopBusiness = true)) {
                    is NetworkResult.Success -> {
                        readSettled = true
                        val what = if (offer.creative.format == "customer_note") "notes" else "offers"
                        _events.emit(LocalOfferEvent.Stopped("You won't get $what from ${offer.business.name} any more."))
                    }
                    is NetworkResult.Failure -> refuse(result.error, "Couldn't stop these offers. Please try again.")
                }
            }
        }

        /** "Share with household": the others who get this home's mail are told, once for each offer; the answer says who. */
        fun share() {
            act(OfferAction.Share) {
                when (val result = offers.share(deliveryId)) {
                    is NetworkResult.Success -> _events.emit(LocalOfferEvent.Toast(result.data.text, isError = false))
                    is NetworkResult.Failure -> refuse(result.error, "Couldn't share this just now. Try again in a moment.")
                }
            }
        }

        /** "Is this useful?": what this home thinks of it, which the business never sees. "Not for me" takes it off the shelf. */
        fun say(what: String) {
            act(OfferAction.Say) {
                when (val result = offers.sayAboutOffer(deliveryId, what)) {
                    is NetworkResult.Success ->
                        if (result.data.removed) {
                            _events.emit(LocalOfferEvent.Stopped(result.data.text))
                        } else {
                            updateContent { it.copy(offer = it.offer.copy(feedback = result.data.feedback)) }
                            _events.emit(LocalOfferEvent.Toast(result.data.text))
                        }
                    is NetworkResult.Failure -> refuse(result.error, "Couldn't save that just now. Please try again.")
                }
            }
        }

        /** Notes what was tapped, for the business's totals (never who): `directions`, `profile` or `website`. */
        fun tapped(what: String) = offers.noteTap(deliveryId, what)

        private fun act(
            action: OfferAction,
            block: suspend () -> Unit,
        ) {
            val shown = content() ?: return
            if (shown.working != null) return
            updateContent { it.copy(working = action, note = null) }
            viewModelScope.launch {
                try {
                    block()
                } finally {
                    updateContent { it.copy(working = null) }
                }
            }
        }

        private suspend fun refuse(
            error: NetworkError,
            fallback: String,
        ) {
            _events.emit(LocalOfferEvent.Toast(error.moneyMessage(fallback), isError = true))
        }

        private fun content(): LocalOfferContent? = (_state.value as? LocalOfferUiState.Loaded)?.content

        private fun updateContent(change: (LocalOfferContent) -> LocalOfferContent) {
            _state.update { now -> if (now is LocalOfferUiState.Loaded) LocalOfferUiState.Loaded(change(now.content)) else now }
        }

        override fun onCleared() {
            // Leaving before the read was settled still closes it, with the foreground time there was.
            val open = session
            if (open != null && !readSettled) {
                bankForegroundTime()
                offers.closeReadDetached(deliveryId, open.sessionId, open.sessionNonce, activeMs)
            }
            bookingClosed()
            super.onCleared()
        }

        companion object {
            const val DELIVERY_ID_KEY = "deliveryId"
            const val HOME_ID_KEY = "homeId"
            private const val NOT_READY = "Couldn't get this coupon ready. Please try again."
            private const val UNREAD = "Couldn't read this coupon again. Check your connection."
            private const val HTTP_GONE = 410

            /** Signed out, not theirs, not there, used or held, ended. */
            private val REFUSALS = setOf(401, 403, 404, 409, HTTP_GONE)
            private val GONE = setOf(403, 404)
            private const val TICK_MS = 250L
            private const val RETRY_MS = 1000L
            private const val MAX_BEAT_FAILURES = 5
            private const val CLOSE_MARGIN_MS = 300L
            private const val QR_POLL_MS = 3000L
            private const val QR_CLOCK_MS = 1000L

            /** How long past its renewal time a code is still good: the server gives a minute; a little is kept in hand. */
            private const val QR_SPARE_MS = 50_000L
            private const val MILLIS = 1000L
            private const val INVOICE_PAGE = 50
            private val SESSION_OVER = setOf(403, 404, 410)
            private val PAYABLE = setOf("sent", "viewed", "overdue")

            /** "10¢" under a dollar, "$1.20" from there. */
            fun centsText(cents: Int): String = if (cents < 100) "$cents¢" else MoneyText.money(cents)
        }
    }
