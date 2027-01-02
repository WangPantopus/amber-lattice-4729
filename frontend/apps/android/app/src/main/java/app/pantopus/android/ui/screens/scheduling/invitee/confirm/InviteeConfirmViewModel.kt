@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.scheduling.invitee.confirm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.BookingPaymentConfirmedDto
import app.pantopus.android.data.api.models.scheduling.PublicBookingCreatedResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.mayPassLater
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.data.scheduling.SchedulingErrorDecoder
import app.pantopus.android.data.scheduling.SchedulingFeatureFlags
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.ui.screens.scheduling._shared.ManageTokenStore
import app.pantopus.android.ui.screens.scheduling._shared.toBookedBusiness
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.time.ZoneId
import javax.inject.Inject

/**
 * A6 — the public booking commit flow. Owns the intake → review → (payment) →
 * confirmed path inside A5's single `book/{slug}` destination (the steps are
 * local, not separate routes). On a successful create it PERSISTS the one-time
 * `manageToken` (via [ManageTokenStore], keyed by booking id) and moves to the
 * confirmed step; a 409 surfaces the shared `ConflictAlternativesSheet` (never a
 * dead end); 400 validation maps back to field errors; a service paid for when
 * booking (behind [SchedulingFeatureFlags]) opens Stripe's card sheet, and the
 * booking is confirmed only once the server says the payment is in.
 *
 * Seeded via [start] with the in-process [InviteeConfirmArgs] A5 hands over —
 * the VM is scoped to A5's destination, so it takes no `SavedStateHandle`.
 */
@HiltViewModel
class InviteeConfirmViewModel
    @Inject
    constructor(
        private val repo: SchedulingRepository,
        private val manageTokens: ManageTokenStore,
        private val flags: SchedulingFeatureFlags,
        private val errors: SchedulingErrorDecoder,
        private val auth: AuthRepository? = null,
        private val homes: HomesRepository? = null,
        /** Wave E: the mail coupon "Order with N% off" brought to this booking, if any. */
        private val offers: MailOffersRepository? = null,
    ) : ViewModel() {
        private val _state = MutableStateFlow(ConfirmFlowState())
        val state: StateFlow<ConfirmFlowState> = _state.asStateFlow()

        private val _checkout = MutableStateFlow<String?>(null)

        /**
         * Asks the screen for the card sheet, with the payment's client secret. It stays until a screen has opened the
         * sheet ([checkoutShown]), so one asked for while the screen is being made again isn't lost.
         */
        val checkout: StateFlow<String?> = _checkout.asStateFlow()

        /** A sheet queued before a navigation or account change must never be presented. */
        fun takeCheckout(secret: String): Boolean {
            val review = args ?: return false
            if (!checkReviewer(review) || _state.value.step != ConfirmStep.Payment) return false
            if (sheetBookingId != null || !_checkout.compareAndSet(secret, null)) return false
            sheetBookingId = _state.value.createdBookingId
            unpaidCoupon.startPaying()
            return true
        }

        fun canOpen(token: String): Boolean {
            val review = args ?: return false
            if (!checkReviewer(review)) return false
            return token == _state.value.openBooking || token == _state.value.manageToken
        }

        private var args: InviteeConfirmArgs? = null

        /** The offer whose coupon a booking not paid for yet holds: it is the home's again once that payment is left. */
        private val unpaidCoupon = UnpaidCoupon(offers)
        private var sheetBookingId: String? = null

        val questions: List<IntakeQuestion> get() = args?.questions.orEmpty()

        val paidEnabled: Boolean
            get() = flags.paidSchedulingEnabled && paysNow && !_state.value.usingCredit

        private val addressNeeded: Boolean get() = args?.eventType?.addressNeeded == true

        private val signedIn: Boolean get() = auth?.state?.value is AuthRepository.State.SignedIn

        /**
         * It's theirs: in My bookings, and they can pay. One they pay for, or use a package on, is whatever email they
         * typed; a free one only with their own.
         */
        private val bookingAsThemself: Boolean
            get() {
                if (signedIn && (paysNow || _state.value.usingCredit)) return true
                val own = (auth?.state?.value as? AuthRepository.State.SignedIn)?.user?.email?.trim() ?: return false
                return own.equals(_state.value.values.email.trim(), ignoreCase = true)
            }

        private val paysNow: Boolean get() = (args?.eventType?.chargedNowCents ?: 0) > 0

        init {
            viewModelScope.launch {
                auth?.state?.collect {
                    args?.let { review -> checkReviewer(review) }
                }
            }
        }

        /** Preserve work between times only for the same reviewer and service review. */
        fun start(newArgs: InviteeConfirmArgs) {
            if (_state.value.accountChanged || (args == newArgs && !_state.value.timeLetGo)) return
            if (!_state.value.paymentTaken) unpaidCoupon.letGo()
            val old = args
            val typed =
                _state.value.values.takeIf {
                    old != null && old.reviewerId == newArgs.reviewerId && old.termsRefresh == newArgs.termsRefresh
                }
            args = newArgs
            _checkout.value = null
            _state.value =
                ConfirmFlowState(
                    step = ConfirmStep.Details,
                    values = typed ?: prefillValues(newArgs.prefill),
                    slotStartUtc = newArgs.startAtUtc,
                    slotEndUtc = newArgs.endAtUtc,
                    tz = newArgs.tz.ifBlank { ConfirmUtils.deviceTimezone() },
                )
            if (!checkReviewer(newArgs)) return
            if (addressNeeded && _state.value.values.address.isBlank()) fillInHome(newArgs)
            priceCoupon()
            readCredits(newArgs)
        }

        // ─── A package session (Phase A) ─────────────────────────────────────

        private var creditJob: Job? = null

        /**
         * A package they hold that covers this service is offered on the review. It is on from the start unless a coupon
         * came along; once the price is on screen it is only offered, so what Pay does never changes under a tap.
         */
        private fun readCredits(a: InviteeConfirmArgs) {
            creditJob?.cancel()
            // What it costs counts, not only what is paid now: a service paid after the visit uses a session too.
            val costsNothing = (a.eventType.priceCents ?: 0) <= 0 && a.eventType.priceText == null
            if (!signedIn || !flags.paidSchedulingEnabled || costsNothing) return
            val couponCame = offers?.bookingCouponFor(a.slug.orEmpty(), a.eventTypeSlug.orEmpty()) != null
            creditJob =
                viewModelScope.launch {
                    val mine = (repo.getMyPackages() as? NetworkResult.Success)?.data?.credits ?: return@launch
                    val credit = ConfirmUtils.usableCredit(mine, a.eventType, a.page) ?: return@launch
                    _state.update { it.copy(credit = credit, usingCredit = !couponCame && it.step == ConfirmStep.Details) }
                }
        }

        fun useCredit(use: Boolean) {
            _state.update { if (it.submitting || it.step != ConfirmStep.Review) it else it.copy(usingCredit = use, creditNote = null) }
        }

        /** The price reads in full again, and the review says why. [again]: the package may still be used. */
        private fun creditNotTaken(
            why: String,
            again: Boolean = false,
        ) {
            _state.update { it.copy(credit = it.credit.takeIf { again }, usingCredit = false, creditNote = why, submitting = false) }
        }

        // ─── A mail coupon (Wave E) ──────────────────────────────────────────

        private var couponJob: Job? = null

        /**
         * The coupon "Order with N% off" brought to this service: the server says what it takes off, and the price and
         * Pay are shown less it. Nothing is held by asking, and only a coupon priced here is sent with the booking.
         */
        fun priceCoupon() {
            // Never while the booking is being made: its price is the one Pay was tapped on.
            val a = args?.takeUnless { _state.value.submitting } ?: return
            couponJob?.cancel()
            val repo = offers ?: return
            val deliveryId = repo.bookingCouponFor(a.slug.orEmpty(), a.eventTypeSlug.orEmpty())
            if (deliveryId == null || !signedIn || a.oneOffToken != null) return
            val unusable = whyNoCoupon(a)
            _state.update { it.copy(couponChecking = unusable == null, couponNote = unusable, couponRetry = false, couponHint = null) }
            if (unusable != null) return
            couponJob =
                viewModelScope.launch {
                    // An in-use hold may belong to another tab or device. Preview never releases it.
                    repo.awaitRelease(deliveryId)
                    if (!checkReviewer(a)) return@launch
                    val answer =
                        repo.previewBookingCoupon(deliveryId, a.eventType.priceCents ?: 0, a.slug.orEmpty(), a.eventTypeSlug.orEmpty())
                    if (!checkReviewer(a)) return@launch
                    when (answer) {
                        is NetworkResult.Success ->
                            if (answer.data.booking?.payNowText == null) {
                                // Without the booking's own terms there is no sum to show, so none to pay.
                                couponNotKnown(COUPON_UNREAD)
                            } else {
                                _state.update { it.copy(couponChecking = false, coupon = answer.data) }
                            }
                        is NetworkResult.Failure -> {
                            val why = answer.error.moneyMessage("It can't be used on this booking.")
                            when {
                                answer.error.serverCode == COUPON_IN_USE -> couponNotKnown(why, COUPON_WAY_OUT)
                                answer.error.mayPassLater -> couponNotKnown(COUPON_UNREAD)
                                else -> couponNotTaken(why)
                            }
                        }
                    }
                }
        }

        private fun whyNoCoupon(a: InviteeConfirmArgs): String? =
            when {
                !paysNow -> "Nothing is paid here when you book, so your coupon isn't taken off. Use it on the bill, or in store."
                a.eventType.requiresApproval == true ->
                    "This business confirms each booking itself, so your coupon isn't taken off here. Use it on the bill, or in store."
                else -> null
            }

        /** It can't be used: the price reads in full again, the review says why, and the coupon isn't sent. */
        private fun couponNotTaken(why: String) {
            offers?.clearBookingCoupon()
            _state.update { it.copy(coupon = null, couponChecking = false, couponNote = "Your coupon isn't taken off: $why") }
        }

        /**
         * Nothing was decided: the coupon stays, and booking waits until the server has been asked again. What holds it can
         * be a booking of their own whose answer was lost, and booking at the full price could then pay twice.
         */
        private fun couponNotKnown(
            why: String,
            hint: String? = null,
        ) {
            _state.update {
                it.copy(coupon = null, couponChecking = false, couponNote = why, couponRetry = true, couponHint = hint)
            }
        }

        /** A service done at the customer's starts as their home, theirs to change. */
        private fun fillInHome(review: InviteeConfirmArgs) {
            val repo = homes?.takeIf { auth?.state?.value is AuthRepository.State.SignedIn } ?: return
            viewModelScope.launch {
                val mine = repo.myHomesStored().data?.homes.orEmpty()
                if (args !== review || !sameReviewer(review)) return@launch
                val home = mine.firstOrNull { it.isPrimaryOwner == true } ?: mine.firstOrNull() ?: return@launch
                val region = listOfNotNull(home.state, home.zipcode).filter { it.isNotBlank() }.joinToString(" ")
                val address = listOfNotNull(home.address, home.city, region).filter { it.isNotBlank() }.joinToString(", ")
                _state.update { if (it.values.address.isBlank()) it.copy(values = it.values.copy(address = address)) else it }
            }
        }

        /** Collapse a signed-in identity into the prefilled name/email values. */
        private fun prefillValues(prefill: InviteePrefill?): IntakeValues {
            if (prefill == null) return IntakeValues()
            val parts = prefill.name.trim().split(Regex("\\s+"), limit = 2)
            return IntakeValues(
                firstName = parts.firstOrNull().orEmpty(),
                lastName = if (parts.size > 1) parts[1] else "",
                email = prefill.email,
                isPrefilled = true,
            )
        }

        /** "Not you?" — drop the prefilled identity and reveal the editable fields. */
        fun clearPrefill() {
            _state.update {
                it.copy(values = it.values.copy(firstName = "", lastName = "", email = "", isPrefilled = false))
            }
        }

        // ─── Intake editing ──────────────────────────────────────────────────

        fun updateValues(values: IntakeValues) {
            _state.update { current ->
                // Live-clear shown errors for fields the user is fixing.
                val cleared =
                    if (current.shownErrors.isEmpty()) {
                        current.shownErrors
                    } else {
                        ConfirmUtils.validateIntake(values, questions, addressNeeded)
                    }
                current.copy(values = values, shownErrors = if (current.shownErrors.isEmpty()) emptyMap() else cleared)
            }
        }

        fun setAnswer(
            key: String,
            value: AnswerValue,
        ) {
            val current = _state.value
            updateValues(current.values.copy(answers = current.values.answers + (key to value)))
        }

        fun setTz(tz: String) {
            _state.update { it.copy(tz = tz) }
        }

        // ─── Step transitions ────────────────────────────────────────────────

        fun onPrimary() {
            val current = _state.value
            if (current.timeLetGo || current.changedTerms != null) return
            when (current.step) {
                ConfirmStep.Details -> {
                    val live = checkDetails(current.values)
                    if (live.isNotEmpty()) {
                        // What's wrong with a name or email that was filled in is shown where it can be put right.
                        val shows = current.values.isPrefilled && live.keys.none { it in PREFILLED_FIELDS }
                        _state.update { it.copy(values = it.values.copy(isPrefilled = shows), shownErrors = live) }
                        return
                    }
                    review()
                }
                // The price isn't known before the server has said what the coupon takes off.
                ConfirmStep.Review -> if (!current.couponChecking && !current.waitsForCoupon) submit()
                ConfirmStep.Payment -> if (current.paymentTaken) confirmPayment() else presentCheckout()
                ConfirmStep.Confirmed -> Unit
            }
        }

        private fun checkDetails(values: IntakeValues): Map<String, String> = ConfirmUtils.validateIntake(values, questions, addressNeeded)

        private fun review() {
            val a = args ?: return
            if (_state.value.submitting) return
            // Ordinary bookings move straight to review. Only a linked opening needs a calendar read.
            if (a.opening == null) return showReview()
            _state.update { it.copy(step = ConfirmStep.Details, submitting = true, errorMessage = null) }
            viewModelScope.launch {
                if (checkReviewer(a) && checkOpening(a) && checkReviewer(a)) showReview()
            }
        }

        private fun showReview() {
            _state.update { it.copy(step = ConfirmStep.Review, submitting = false, shownErrors = emptyMap(), errorMessage = null) }
            if (_state.value.couponRetry) priceCoupon()
        }

        /** Re-read the chosen interval before review and again on Book. Neither read reserves it. */
        private suspend fun checkOpening(a: InviteeConfirmArgs): Boolean {
            if (a.opening == null) return true
            val shown = _state.value
            val available = repo.openingAvailable(a, shown)
            if (!checkReviewer(a)) return false
            if (available == true && shown == _state.value) return true
            val gone = available == false
            val message =
                if (gone) "This opening is no longer available. Choose another time." else "Check the details and try again."
            _state.update { it.copy(submitting = false, timeLetGo = gone, errorMessage = message) }
            return false
        }

        /**
         * To what was typed, to put it right. While it isn't paid for, booking it again keeps the time and takes the new
         * details; with a coupon on it, the time and the coupon are let go and booked again.
         */
        fun back() {
            _checkout.value = null
            val wasPayment = _state.value.step == ConfirmStep.Payment && !_state.value.paymentTaken
            _state.update { current ->
                when (current.step) {
                    ConfirmStep.Review, ConfirmStep.Payment ->
                        current.copy(step = ConfirmStep.Details, clientSecret = null, errorMessage = null)
                    else -> current
                }
            }
            if (wasPayment) unpaidCoupon.letGo()
        }

        fun dismissConflict() {
            _state.update { it.copy(conflict = null) }
        }

        fun dismissError() {
            _state.update { it.copy(errorMessage = null) }
        }

        fun pickAlternative(
            startUtc: String,
            endUtc: String?,
        ) {
            if (_state.value.submitting || _state.value.changedTerms != null) return
            _state.update { it.copy(conflict = null, slotStartUtc = startUtc, slotEndUtc = endUtc, step = ConfirmStep.Review) }
            // An alternative to an opening is a new choice. Show it before the customer can book.
            if (args?.opening != null) review() else submit(startUtc, endUtc)
        }

        // ─── Create ──────────────────────────────────────────────────────────

        private fun sameReviewer(review: InviteeConfirmArgs): Boolean {
            val current = auth?.state?.value
            if (current == AuthRepository.State.Unknown) return false
            return (current as? AuthRepository.State.SignedIn)?.user?.id == review.reviewerId
        }

        private fun checkReviewer(review: InviteeConfirmArgs): Boolean {
            if (args !== review || _state.value.accountChanged) return false
            if (sameReviewer(review)) return true
            creditJob?.cancel()
            couponJob?.cancel()
            // A create, payment or coupon may still be in flight for the previous
            // account. Leave recovery to that account and ignore all later replies.
            unpaidCoupon.forget()
            _checkout.value = null
            _state.value =
                ConfirmFlowState(
                    accountChanged = true,
                    changedTerms = "Your sign-in changed. Check My bookings or your confirmation email before booking again.",
                )
            return false
        }

        private fun canStartBooking(): Boolean = !_state.value.submitting && _state.value.changedTerms == null

        private fun canSubmitOpening(overrideStart: String?): Boolean {
            if (args?.opening == null) return true
            val current = _state.value
            return current.step == ConfirmStep.Review && !current.submitting && !current.timeLetGo && overrideStart == null
        }

        /** A checkout that was left may take time to let go of its time and coupon. Check the opening after that wait. */
        private suspend fun readyToBook(
            a: InviteeConfirmArgs,
            coupon: String?,
        ): Boolean {
            val offer = coupon?.let { offers?.bookingCouponFor(a.slug.orEmpty(), a.eventTypeSlug.orEmpty()) }
            offers?.awaitReleases()
            if (!checkReviewer(a) || !checkOpening(a) || !checkReviewer(a)) return false
            unpaidCoupon.asked(offer, a.reviewerId)
            return true
        }

        fun submit(
            overrideStartUtc: String? = null,
            overrideEndUtc: String? = null,
        ) {
            val a = args ?: return
            val start = overrideStartUtc ?: _state.value.slotStartUtc
            if (start.isBlank() || !canStartBooking()) return
            val credit = _state.value.credit?.id?.takeIf { signedIn && _state.value.usingCredit }
            if (!canSubmitOpening(overrideStartUtc) || !checkReviewer(a)) return
            if (paysNow && credit == null && !flags.paidSchedulingEnabled) {
                _state.update { it.copy(errorMessage = NOT_IN_APP) }
                return
            }
            _state.update { it.copy(submitting = true, conflict = null, errorMessage = null) }
            viewModelScope.launch {
                val reviewed = _state.value
                // A coupon is only ever sent for the service it was opened on, by the signed-in person who holds it.
                val coupon = _state.value.coupon?.offerRedemptionId?.takeIf { signedIn && a.oneOffToken == null && credit == null }
                if (!readyToBook(a, coupon)) return@launch
                val result = repo.sendReviewedBooking(a, reviewed, start, credit, coupon)
                if (!checkReviewer(a)) return@launch
                when (result) {
                    is NetworkResult.Success -> onCreated(result.data, a)
                    is NetworkResult.Failure -> {
                        unpaidCoupon.forget()
                        onCreateFailed(result.error, a.oneOffToken != null)
                    }
                }
            }
        }

        private suspend fun onCreated(
            data: PublicBookingCreatedResponse,
            a: InviteeConfirmArgs,
        ) {
            unpaidCoupon.booked(data.couponReservationVersion)
            val token = data.manageToken
            if (token != null) manageTokens.save(data.booking.id, token)
            if (!checkReviewer(a)) return
            // Already approved by the time it's read: booked, whatever the service asks of others.
            val pending =
                data.booking.status?.let { it == STATUS_PENDING }
                    ?: data.booking.requiresApproval ?: a.eventType.requiresApproval ?: false
            _state.update { it.copy(whereText = data.whereText, confirmationMessage = data.page?.confirmationMessage) }
            if (data.clientSecret != null && !flags.paidSchedulingEnabled) {
                // The page says what is paid when booking, so this shouldn't come up; the app still takes no money for it.
                unpaidCoupon.letGo()
                _state.update { it.copy(submitting = false, errorMessage = NOT_IN_APP) }
                return
            }
            val otherwise = if (data.clientSecret != null) bookedOtherwise(data, a) else null
            if (otherwise != null) {
                // That booking is paid from My bookings, which shows what it costs. Nothing of it is theirs to let go here.
                unpaidCoupon.forget()
                _state.update { it.copy(submitting = false, errorMessage = otherwise, earlierBooking = otherwise) }
                return
            }
            if (data.clientSecret != null) {
                _state.update {
                    it.copy(
                        step = ConfirmStep.Payment,
                        clientSecret = data.clientSecret,
                        manageToken = token,
                        // Keep the created id: confirmPayment() builds ConfirmedData
                        // from it once the payment step completes.
                        createdBookingId = data.booking.id,
                        submitting = false,
                    )
                }
                // Never a card sheet for more than the button said: the price is shown first, and Pay asks again.
                if (_state.value.usingCredit) creditNotTaken(CREDIT_NOT_ON_BOOKING) else presentCheckout()
                return
            }
            unpaidCoupon.forget()
            // A coupon left aside for a package session is still theirs to use.
            if (data.credit == null) offers?.clearBookingCoupon()
            _state.update {
                it.copy(
                    step = ConfirmStep.Confirmed,
                    manageToken = token,
                    createdBookingId = data.booking.id,
                    submitting = false,
                    confirmed =
                        ConfirmedData(
                            bookingId = data.booking.id,
                            manageToken = token,
                            sentToEmail = it.values.email.trim(),
                            requiresApproval = pending,
                            confirmationMessage = data.page?.confirmationMessage,
                            paid = null,
                            whereText = data.whereText,
                            signedIn = bookingAsThemself,
                            hasAccount = signedIn,
                            packageText = data.credit?.let { used -> packageUsed(used.remaining) },
                        ),
                )
            }
            if (pending) readBusiness()
        }

        private fun packageUsed(left: Int): String {
            val name = _state.value.credit?.bookingPackage?.name ?: "your package"
            return "Paid with 1 session of $name. ${if (left == 0) "None" else "$left"} left."
        }

        /**
         * A booking that is paid now was made with the coupon and for the price on this screen: null. Else what to say, as
         * the time may have been booked before, at another price, and the server answers with that booking.
         */
        private fun bookedOtherwise(
            data: PublicBookingCreatedResponse,
            a: InviteeConfirmArgs,
        ): String? {
            if (_state.value.usingCredit) return null
            val shown = _state.value.coupon
            val booked = data.booking.policySnapshot.orEmpty()
            val used = booked["coupon"] as? Map<*, *>
            val total = (booked["total_cents"] as? Number)?.toInt()
            val sum = if (shown == null) a.eventType.priceCents else shown.netCents
            // Only a business's booking keeps its total, and only a business takes a coupon.
            val samePrice = total == sum || (total == null && shown == null)
            return when {
                shown != null && booked.isNotEmpty() && used == null -> NOT_ON_BOOKING
                used?.get("redemption_id") != shown?.offerRedemptionId || !samePrice -> NOT_AS_SHOWN
                else -> null
            }
        }

        /** Who to write to while the business decides; without it there's no such button. */
        private fun readBusiness() {
            val review = args ?: return
            val token = _state.value.manageToken?.takeIf { signedIn } ?: return
            viewModelScope.launch {
                val read = repo.getManageBookingSignedIn(token) as? NetworkResult.Success
                if (!checkReviewer(review) || token != _state.value.manageToken) return@launch
                _state.update { it.copy(business = read?.data?.business?.toBookedBusiness()) }
            }
        }

        private fun onCreateFailed(
            error: NetworkError,
            oneOff: Boolean,
        ) {
            val decoded =
                errors.decode(error, notFoundAs = if (oneOff) SchedulingError.Expired else SchedulingError.Unavailable)
            when (decoded) {
                is SchedulingError.Conflict ->
                    _state.update { it.copy(conflict = decoded, submitting = false) }
                is SchedulingError.Validation ->
                    _state.update {
                        it.copy(
                            step = ConfirmStep.Details,
                            shownErrors = mapValidation(decoded),
                            errorMessage = "Please fix the highlighted details.",
                            submitting = false,
                        )
                    }
                is SchedulingError.Paused ->
                    _state.update { it.copy(errorMessage = "This page isn't accepting bookings right now.", submitting = false) }
                is SchedulingError.Expired ->
                    _state.update {
                        it.copy(
                            errorMessage = "This link is no longer valid. Ask your host for a new one.",
                            submitting = false,
                        )
                    }
                is SchedulingError.Unavailable -> {
                    if (_state.value.usingCredit) return creditNotTaken("We can't find that package any more.")
                    val hadCoupon = _state.value.coupon != null
                    val gone = "This booking page is unavailable.".takeUnless { hadCoupon }
                    _state.update { it.copy(errorMessage = gone, submitting = false) }
                    // The coupon may be what is gone: the booking is asked for without it next, and says if the page is.
                    if (hadCoupon) couponNotTaken("we can't find it any more.")
                }
                is SchedulingError.Generic -> {
                    if (error.code == CONFLICT && decoded.code in REVIEW_CHANGED) {
                        if (decoded.code == "BOOKING_SESSION_CHANGED") {
                            _state.value = ConfirmFlowState(accountChanged = true, changedTerms = decoded.message)
                        } else {
                            _state.update { it.copy(changedTerms = decoded.message, submitting = false) }
                        }
                    } else {
                        refused(decoded)
                    }
                }
                else -> {
                    val why = (error as? NetworkError.Forbidden)?.reason
                    _state.update { it.copy(errorMessage = why ?: "Something went wrong. Please try again.", submitting = false) }
                }
            }
        }

        private fun refused(error: SchedulingError.Generic) {
            _state.update { it.copy(submitting = false) }
            when {
                _state.value.usingCredit && error.code in CREDIT_CODES ->
                    creditNotTaken(error.message, again = error.code == REDEEM_CONFLICT)
                error.code in ADDRESS_CODES ->
                    _state.update { it.copy(step = ConfirmStep.Details, shownErrors = mapOf("address" to error.message)) }
                // The coupon was used, ended or doesn't fit this sale: it isn't sent again, and the price reads in full.
                _state.value.coupon != null && error.code in COUPON_OVER -> couponNotTaken(error.message)
                _state.value.coupon != null && error.code == COUPON_IN_USE -> couponNotKnown(error.message, COUPON_WAY_OUT)
                _state.value.coupon != null && error.code == COUPON_UNAVAILABLE -> couponNotKnown(COUPON_UNREAD)
                // An earlier booking of theirs has this time: it is in My bookings.
                error.code == BOOKING_CHANGED ->
                    _state.update { it.copy(errorMessage = error.message, earlierBooking = error.message.takeIf { signedIn }) }
                else -> _state.update { it.copy(errorMessage = error.message) }
            }
        }

        private fun presentCheckout() {
            val review = args ?: return
            if (!checkReviewer(review)) return
            if (sheetBookingId != null) return
            val secret = _state.value.clientSecret ?: return
            _state.update { it.copy(errorMessage = null) }
            _checkout.value = secret
        }

        /** How the card sheet ended. Closing it without paying leaves Pay where it was: the time is held for a while. */
        fun onCheckoutOutcome(outcome: CheckoutOutcome) {
            val review = args ?: return
            if (!checkReviewer(review) || _state.value.step != ConfirmStep.Payment) return
            val presentedFor = sheetBookingId
            sheetBookingId = null
            if (presentedFor != null && presentedFor != _state.value.createdBookingId) return
            when (outcome) {
                CheckoutOutcome.Paid -> {
                    unpaidCoupon.forget()
                    confirmPayment()
                }
                CheckoutOutcome.Canceled -> if (unpaidCoupon.mayComeBack) checkNotPaid(review) else unpaidCoupon.stopPaying(notPaid = false)
                is CheckoutOutcome.Declined -> {
                    unpaidCoupon.stopPaying(notPaid = false)
                    _state.update { it.copy(errorMessage = outcome.message ?: "Your card was declined.") }
                }
            }
        }

        /** The card form was closed: only the server's "not paid" lets leaving free the time and the coupon. */
        private fun checkNotPaid(review: InviteeConfirmArgs) {
            val token = _state.value.manageToken ?: return unpaidCoupon.stopPaying(notPaid = false)
            _state.update { it.copy(submitting = true, errorMessage = null) }
            viewModelScope.launch {
                // Back waits for this: a slow line ends in an error, not in a screen that never lets go.
                val result = withTimeoutOrNull(CHECK_MS) { repo.confirmBookingPayment(token) }
                if (!checkReviewer(review) || token != _state.value.manageToken) return@launch
                val code = (result as? NetworkResult.Failure)?.let { (errors.decode(it.error) as? SchedulingError.Generic)?.code }
                unpaidCoupon.stopPaying(notPaid = code == PAYMENT_NOT_COMPLETE)
                when {
                    result is NetworkResult.Success -> paymentAnswered(result.data)
                    code == BOOKING_CLOSED -> letGo()
                    else -> {
                        val unclear = "We couldn't check your payment yet. Try again in a moment.".takeIf { code != PAYMENT_NOT_COMPLETE }
                        _state.update { it.copy(submitting = false, errorMessage = unclear) }
                    }
                }
            }
        }

        /** Asks the server whether the payment is in; only its answer confirms the booking. Safe to ask again. */
        private fun confirmPayment() {
            val review = args ?: return
            if (!checkReviewer(review) || _state.value.step != ConfirmStep.Payment) return
            val token = _state.value.manageToken ?: return
            if (_state.value.submitting) return
            _state.update { it.copy(submitting = true, paymentTaken = true, errorMessage = null) }
            viewModelScope.launch {
                val result = repo.confirmBookingPayment(token)
                if (!checkReviewer(review) || token != _state.value.manageToken) return@launch
                when (result) {
                    is NetworkResult.Success -> paymentAnswered(result.data)
                    is NetworkResult.Failure -> paymentNotConfirmed(result.error)
                }
            }
        }

        /** Booked, or asked for, only when the server says so and that the payment is in. */
        private fun paymentAnswered(answer: BookingPaymentConfirmedDto) {
            if (answer.booking.id != _state.value.createdBookingId) {
                _state.update { it.copy(submitting = false, paymentTaken = true) }
                return
            }
            val status = answer.booking.status
            when {
                status in LET_GO_STATUSES -> letGo(openBooking = _state.value.manageToken.takeIf { answer.paid })
                answer.paid && status in setOf(STATUS_PENDING, STATUS_CONFIRMED) -> paymentConfirmed(pending = status == STATUS_PENDING)
                // Not heard of yet: the line under "Check again" says so.
                else -> _state.update { it.copy(submitting = false, errorMessage = null) }
            }
        }

        private fun paymentNotConfirmed(error: NetworkError) {
            if ((errors.decode(error) as? SchedulingError.Generic)?.code == BOOKING_CLOSED) {
                letGo()
                return
            }
            // The card sheet took it: no answer, a check that failed, or "hasn't gone through yet" (409 PAYMENT_NOT_COMPLETE)
            // all mean it hasn't been heard of yet. The line under "Check again" says so; asking again charges nothing.
            _state.update { it.copy(submitting = false, paymentTaken = true, errorMessage = null) }
        }

        /** They took too long and the time was let go: another one is picked. */
        private fun letGo(openBooking: String? = null) {
            unpaidCoupon.forget()
            _checkout.value = null
            _state.update {
                it.copy(
                    step = ConfirmStep.Review,
                    timeLetGo = true,
                    clientSecret = null,
                    manageToken = null,
                    paymentTaken = false,
                    submitting = false,
                    errorMessage = TOO_LATE,
                    openBooking = openBooking,
                )
            }
        }

        fun bookingOpened() = _state.update { it.copy(openBooking = null) }

        private fun paymentConfirmed(pending: Boolean) {
            val eventType = args?.eventType?.let { ConfirmUtils.lessCoupon(it, _state.value.coupon) } ?: return
            unpaidCoupon.forget()
            offers?.clearBookingCoupon()
            _state.update {
                val bookingId = it.createdBookingId.orEmpty()
                it.copy(
                    step = ConfirmStep.Confirmed,
                    submitting = false,
                    confirmed =
                        ConfirmedData(
                            bookingId = bookingId,
                            manageToken = it.manageToken,
                            sentToEmail = it.values.email.trim(),
                            requiresApproval = pending,
                            confirmationMessage = it.confirmationMessage,
                            whereText = it.whereText,
                            signedIn = bookingAsThemself,
                            hasAccount = signedIn,
                            // Until the business says yes the card is only held: nothing was paid yet.
                            paid =
                                eventType.chargedNowText?.takeIf { _ -> !pending }?.let { paidText ->
                                    PaidConfirmInfo(
                                        paidText = paidText,
                                        balanceText = eventType.balanceText,
                                        txnLine = ConfirmUtils.receiptTxnLine(bookingId = bookingId, tz = it.tz),
                                    )
                                },
                        ),
                )
            }
            if (pending) readBusiness()
        }

        override fun onCleared() {
            val leaves = _state.value.step == ConfirmStep.Payment && !_state.value.paymentTaken
            if (leaves && args?.let(::sameReviewer) == true) unpaidCoupon.letGo()
            super.onCleared()
        }

        private companion object {
            const val STATUS_PENDING = "pending"
            const val STATUS_CONFIRMED = "confirmed"
            val LET_GO_STATUSES = setOf("cancelled", "canceled", "declined")
            val PREFILLED_FIELDS = setOf("firstName", "email")
            const val NOT_IN_APP = "This one is paid when you book, which isn't in the app yet."
            const val BOOKING_CLOSED = "BOOKING_CLOSED"
            const val PAYMENT_NOT_COMPLETE = "PAYMENT_NOT_COMPLETE"
            const val BOOKING_CHANGED = "BOOKING_CHANGED"
            const val CHECK_MS = 20_000L
            val REVIEW_CHANGED = setOf("BOOKING_TERMS_CHANGED", "BOOKING_SESSION_CHANGED")
            const val CONFLICT = 409
            val ADDRESS_CODES = setOf("ADDRESS_REQUIRED", "ADDRESS_TOO_LONG")
            const val COUPON_IN_USE = "COUPON_IN_USE"
            const val COUPON_UNAVAILABLE = "COUPON_UNAVAILABLE"
            const val COUPON_UNREAD = "We couldn't check your coupon, so the price below is without it."

            // Closing drops the coupon. The offer brings it along again, the business's page doesn't.
            const val COUPON_WAY_OUT =
                "If you already booked, it's in My bookings. To book without the coupon, close this and book from the business's page."
            const val NOT_ON_BOOKING =
                "This time is already booked, without your coupon. Pay or cancel it in My bookings, or pick another time for the coupon."
            const val NOT_AS_SHOWN =
                "This time is booked, but not as shown here. Check it in My bookings, where you can pay or cancel it, or pick another time."

            const val CREDIT_NOT_ON_BOOKING = "This time was already booked without your package. To use it, go back and pick another time."
            const val REDEEM_CONFLICT = "REDEEM_CONFLICT"
            val CREDIT_CODES =
                setOf(
                    "CREDIT_NOT_FOUND",
                    "CREDIT_WRONG_OWNER",
                    "CREDIT_WRONG_EVENT_TYPE",
                    "CREDIT_EXPIRED",
                    "NO_CREDIT_REMAINING",
                    "PAYMENT_NOT_CONFIRMED",
                    "CREDIT_WITH_COUPON",
                    "CREDIT_NOT_NEEDED",
                    REDEEM_CONFLICT,
                )

            /** Refusals of the coupon that asking again doesn't change. */
            val COUPON_OVER =
                setOf(
                    "ALREADY_REDEEMED",
                    "COUPON_EXPIRED",
                    "COUPON_OTHER_BUSINESS",
                    "COUPON_IN_STORE_ONLY",
                    "COUPON_MIN_PURCHASE",
                    "COUPON_NOT_APPLICABLE",
                    "COUPON_COVERS_SALE",
                )
            const val TOO_LATE = "That time is no longer held, and you weren't booked. Pick a time again."
        }
    }

/** Keep the reviewed identity, time and terms together even when checkout has to wait for a coupon. */
private suspend fun SchedulingRepository.sendReviewedBooking(
    review: InviteeConfirmArgs,
    shown: ConfirmFlowState,
    start: String,
    credit: String?,
    coupon: String?,
): NetworkResult<PublicBookingCreatedResponse> {
    val body =
        ConfirmUtils.buildBookingRequest(
            values = shown.values,
            startAtUtc = start,
            durationMin = review.eventType.defaultDuration,
            timezone = shown.tz,
            questions = review.questions,
            addressNeeded = review.eventType.addressNeeded == true,
            requestedHostId = review.host?.id,
        ).copy(
            creditId = credit,
            offerRedemptionId = coupon,
            termsRevision = review.eventType.termsRevision,
            expectedActorId = review.reviewerId,
        )
    val oneOff = review.oneOffToken
    val slug = review.slug.orEmpty()
    val service = review.eventTypeSlug.orEmpty()
    return when {
        oneOff != null && review.reviewerId != null -> createOneOffBookingSignedIn(oneOff, body)
        oneOff != null -> publicCreateOneOffBooking(oneOff, body)
        review.reviewerId != null -> createBookingSignedIn(slug, service, body)
        else -> publicCreateBooking(slug, service, body)
    }
}

/** A failed availability read leaves the choice unverified. A successful read can rule it out. */
private suspend fun SchedulingRepository.openingAvailable(
    a: InviteeConfirmArgs,
    shown: ConfirmFlowState,
): Boolean? {
    val link = a.opening ?: return true
    val start = runCatching { Instant.parse(shown.slotStartUtc) }.getOrNull()
    val end = runCatching { Instant.parse(shown.slotEndUtc) }.getOrNull()
    val day = runCatching { start?.atZone(ZoneId.of(shown.tz))?.toLocalDate() }.getOrNull()
    val result =
        day?.let {
            publicGetSlots(
                a.slug.orEmpty(),
                a.eventTypeSlug.orEmpty(),
                it.toString(),
                it.plusDays(1).toString(),
                shown.tz,
                durationMin = link.minutes,
            )
        }
    val host = a.host?.id
    val slots = (result as? NetworkResult.Success)?.data?.let { link.slots(it, a.eventTypeSlug, host) }
    val found =
        slots.orEmpty().any {
            Instant.parse(it.start) == start && Instant.parse(it.end) == end && (host == null || host in it.hostIds.orEmpty())
        }
    return if (result is NetworkResult.Failure) null else found
}

private fun mapValidation(validation: SchedulingError.Validation): Map<String, String> =
    validation.details.mapNotNull { detail ->
        val field = detail.field ?: return@mapNotNull null
        val key =
            when (field) {
                "name" -> "firstName"
                else -> field
            }
        key to (detail.message ?: "This field is invalid")
    }.toMap()
