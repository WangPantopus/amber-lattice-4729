@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailoffers.CampaignCreativeDto
import app.pantopus.android.data.api.models.mailoffers.CampaignFundingSheetDto
import app.pantopus.android.data.api.models.mailoffers.CampaignOfferDto
import app.pantopus.android.data.api.models.mailoffers.CampaignOrderTargetDto
import app.pantopus.android.data.api.models.mailoffers.EstimateReachRequest
import app.pantopus.android.data.api.models.mailoffers.MailCampaignDto
import app.pantopus.android.data.api.models.mailoffers.MailCampaignRequest
import app.pantopus.android.data.api.models.mailoffers.ReachEstimateDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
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
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID
import javax.inject.Inject

enum class CampaignFormat(
    val key: String,
    val title: String,
    val blurb: String,
) {
    Coupon("coupon", "Coupon ticket", "A perforated coupon: use it on Pantopus or scan it in store."),
    Postcard("postcard", "Neighborhood postcard", "A headline and a few lines: an opening, a new menu, a reminder."),
    Note("customer_note", "Customer note", "Free, to your own customers and followers. Two a month."),
}

enum class DiscountType(
    val key: String,
    val label: String,
) {
    Percent("percentage", "% off"),
    Amount("fixed", "$ off"),
    FreeItem("free_item", "Free item"),
    Bogo("bogo", "Two for one"),
}

enum class RedemptionMode(
    val key: String,
    val label: String,
) {
    Both("both", "Order on Pantopus or show the QR in store"),
    Online("online", "Order on Pantopus only"),
    InStore("instore", "Show the QR in store only"),
}

enum class AudienceSegment(
    val key: String,
    val label: String,
) {
    All("all", "All verified homes"),
    NewNeighbors("new_movers_90d", "New neighbors (under 90 days)"),
    NotYetCustomers("non_customers", "People who haven't visited yet"),
    PastCustomers("returning_customers", "Past customers"),
}

/** Everything the four steps hold. Counts, costs and reach are the server's. */
data class ComposerForm(
    val step: Int = 0,
    val format: CampaignFormat = CampaignFormat.Coupon,
    val discountType: DiscountType = DiscountType.Percent,
    val percent: String = "25",
    val amount: String = "5",
    val itemLabel: String = "",
    val headline: String = "",
    val subline: String = "",
    val body: String = "",
    val minPurchase: String = "",
    val expiresInDays: Int = 14,
    val redemption: RedemptionMode = RedemptionMode.Both,
    /** Null: the plain fine print is written for the business. */
    val finePrint: String? = null,
    val byZip: Boolean = false,
    val radiusMiles: Double = 2.0,
    val zipcodes: String = "",
    val segment: AudienceSegment = AudienceSegment.All,
    val budgetCents: Int = 10_000,
    val customBudget: String = "",
    /** Null: the next morning round. */
    val deliverOn: LocalDate? = null,
) {
    val isNote: Boolean get() = format == CampaignFormat.Note

    /** A note has no budget step. */
    val steps: List<String>
        get() = if (isNote) listOf("Format", "Your note", "Who gets it") else listOf("Format", "Your offer", "Audience", "Budget")

    val isLastStep: Boolean get() = step == steps.lastIndex

    val zipList: List<String> get() = zipcodes.split(',', ' ', '\n').map { it.trim() }.filter { it.isNotEmpty() }

    /** "25% OFF" as the ticket will read; the server's own pill replaces it once the draft is saved. */
    val pill: String?
        get() =
            when {
                format != CampaignFormat.Coupon -> null
                discountType == DiscountType.Percent -> percent.toIntOrNull()?.let { "$it% OFF" }
                discountType == DiscountType.Amount ->
                    MoneyText.centsFromDollars(amount)?.let { "${MoneyText.money(it).removeSuffix(".00")} OFF" }
                discountType == DiscountType.FreeItem ->
                    itemLabel.trim().takeIf { it.isNotEmpty() }?.let {
                        "FREE ${it.uppercase(
                            Locale.US,
                        )}"
                    }
                else -> "2 FOR 1"
            }
}

data class ComposerUiState(
    val form: ComposerForm = ComposerForm(),
    val reach: ReachEstimateDto? = null,
    val reachLoading: Boolean = false,
    val reachError: String? = null,
    val working: Boolean = false,
    val error: String? = null,
    /** The draft on the server, once Budget or Send has saved it. */
    val draft: MailCampaignDto? = null,
    /** Set when the campaign is on its way: the sheet shows this and closes on Done. */
    val done: ComposerDone? = null,
)

data class ComposerDone(
    val headline: String,
    val body: String,
    val campaignId: String?,
)

sealed interface ComposerEvent {
    /** Present Stripe's payment sheet for the prepaid budget. */
    data class PresentCheckout(
        val sheet: CampaignFundingSheetDto,
    ) : ComposerEvent
}

/**
 * Wave E: "Send local mail", the composer behind Mail & Offers (spec §2, surface 1). Four steps for a paid mailer
 * (format, offer, audience, budget and checkout) and three for a free customer note. The reach and every cost come
 * from `POST …/estimate-reach`; the draft is saved with `POST`/`PATCH …/mail-campaigns` when the last step is reached,
 * then funded through Stripe's payment sheet (`…/fund`, `…/confirm-funding`) or, for a note, sent (`…/send-note`).
 */
@HiltViewModel
class MailCampaignComposerViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow(ComposerUiState())
        val state: StateFlow<ComposerUiState> = _state.asStateFlow()

        private val _events = MutableSharedFlow<ComposerEvent>(extraBufferCapacity = 2)
        val events: SharedFlow<ComposerEvent> = _events.asSharedFlow()

        private var reachJob: Job? = null

        /** One id per checkout, so asking again returns the same payment sheet. */
        private var fundRequestId: String = newRequestId()

        /**
         * The sheet opens. A mailer that was sent starts a fresh one; an unfinished one (the sheet was swiped away by
         * accident, or closed to check something) is still there as it was left.
         */
        fun open() {
            if (_state.value.done != null) startOver()
        }

        fun startOver() {
            reachJob?.cancel()
            fundRequestId = newRequestId()
            _state.value = ComposerUiState()
        }

        /** Something has been written: the first step offers Start over. */
        val hasDraft: Boolean get() = _state.value.form != ComposerForm() || _state.value.draft != null

        fun edit(change: (ComposerForm) -> ComposerForm) {
            val before = _state.value.form
            val after = change(before)
            _state.update { it.copy(form = after, error = null) }
            val audienceMoved =
                before.radiusMiles != after.radiusMiles || before.byZip != after.byZip || before.zipcodes != after.zipcodes ||
                    before.segment != after.segment || before.budgetCents != after.budgetCents || before.format != after.format
            if (audienceMoved && after.step >= AUDIENCE_STEP) estimate(debounce = true)
        }

        fun setCustomBudget(text: String) {
            val cents = MoneyText.centsFromDollars(text)
            edit { it.copy(customBudget = text, budgetCents = cents?.coerceIn(BUDGET_MIN, BUDGET_MAX) ?: it.budgetCents) }
        }

        fun back() {
            _state.update { it.copy(form = it.form.copy(step = (it.form.step - 1).coerceAtLeast(0)), error = null) }
        }

        /** Continue: the step's own fields are checked here, in plain words; the server checks everything again. */
        fun next() {
            val form = _state.value.form
            val problem = problemWith(form)
            if (problem != null) {
                _state.update { it.copy(error = problem) }
                return
            }
            if (form.isLastStep) return finish()
            val nextStep = form.step + 1
            _state.update { it.copy(form = form.copy(step = nextStep), error = null) }
            if (nextStep >= AUDIENCE_STEP) estimate(debounce = false)
        }

        private fun problemWith(form: ComposerForm): String? =
            when (form.step) {
                OFFER_STEP -> if (form.headline.isBlank()) "Give it a headline." else problemWithOffer(form)
                AUDIENCE_STEP -> problemWithAudience(form)
                else -> null
            }

        private fun problemWithOffer(form: ComposerForm): String? {
            if (form.format != CampaignFormat.Coupon) return null
            val needsItem = form.discountType == DiscountType.FreeItem || form.discountType == DiscountType.Bogo
            return when {
                form.discountType == DiscountType.Percent && form.percent.toIntOrNull()?.let { it in 1..100 } != true ->
                    "A percentage is a whole number from 1 to 100."
                form.discountType == DiscountType.Amount && (MoneyText.centsFromDollars(form.amount) ?: 0) < MIN_AMOUNT_OFF ->
                    "An amount off is at least $0.50."
                needsItem && form.itemLabel.isBlank() -> "Say which item the offer is for."
                form.minPurchase.isNotBlank() && MoneyText.centsFromDollars(form.minPurchase) == null ->
                    "Enter the minimum purchase in dollars, like 8 or 15.50."
                else -> null
            }
        }

        private fun problemWithAudience(form: ComposerForm): String? {
            val reach = _state.value.reach
            return when {
                form.isNote -> null
                form.byZip && !zipsValid(form) -> "Enter one to five 5-digit ZIP codes."
                reach?.canLaunch == false -> reach.message ?: "This audience can't be mailed yet."
                else -> null
            }
        }

        private fun zipsValid(form: ComposerForm): Boolean = form.zipList.size in 1..MAX_ZIPS && form.zipList.all { ZIP.matches(it) }

        // ---- reach ----

        private fun estimate(debounce: Boolean) {
            val form = _state.value.form
            reachJob?.cancel()
            if (!form.isNote && form.byZip && !zipsValid(form)) {
                _state.update { it.copy(reach = null, reachLoading = false, reachError = null) }
                return
            }
            _state.update { it.copy(reachLoading = true, reachError = null) }
            reachJob =
                viewModelScope.launch {
                    if (debounce) delay(DEBOUNCE_MS)
                    val request =
                        if (form.isNote) {
                            EstimateReachRequest(audienceMode = "own_customers")
                        } else {
                            EstimateReachRequest(
                                audienceMode = if (form.byZip) "zipcodes" else "radius",
                                radiusMiles = form.radiusMiles.takeIf { !form.byZip },
                                zipcodes = form.zipList.takeIf { form.byZip },
                                audienceSegment = form.segment.key,
                                // Only on the budget step: before it the card compares paper with the audience's most.
                                budgetTotalCents = form.budgetCents.takeIf { form.step >= BUDGET_STEP },
                            )
                        }
                    val result = offers.estimateReach(businessId, request)
                    _state.update {
                        when (result) {
                            is NetworkResult.Success -> it.copy(reach = result.data, reachLoading = false)
                            is NetworkResult.Failure ->
                                it.copy(
                                    reach = null,
                                    reachLoading = false,
                                    reachError = result.error.moneyMessage("Couldn't work out the reach. Try again."),
                                )
                        }
                    }
                }
        }

        fun retryReach() = estimate(debounce = false)

        // ---- save, fund, send ----

        private fun finish() {
            if (_state.value.working) return
            _state.update { it.copy(working = true, error = null) }
            viewModelScope.launch {
                val saved = saveDraft()
                if (saved == null) return@launch
                if (_state.value.form.isNote) sendNote(saved) else fund(saved)
            }
        }

        private suspend fun saveDraft(): MailCampaignDto? {
            val request = request(_state.value.form)
            val existing = _state.value.draft
            val result =
                if (existing == null) {
                    offers.createCampaign(
                        businessId,
                        request,
                    )
                } else {
                    offers.updateCampaign(businessId, existing.id, request)
                }
            return when (result) {
                is NetworkResult.Success -> result.data.also { saved -> _state.update { it.copy(draft = saved) } }
                is NetworkResult.Failure -> {
                    fail(result.error.moneyMessage("Couldn't save this mailer. Check it and try again."))
                    null
                }
            }
        }

        private suspend fun sendNote(draft: MailCampaignDto) {
            when (val result = offers.sendNote(businessId, draft.id)) {
                is NetworkResult.Success -> {
                    val people = result.data.recipients ?: 0
                    val left = result.data.sendsLeft
                    _state.update {
                        it.copy(
                            working = false,
                            done =
                                ComposerDone(
                                    headline = "Your note is on its way",
                                    body =
                                        "It goes to $people ${if (people == 1) "customer" else "customers"} with the next morning round." +
                                            (
                                                left?.let {
                                                        n ->
                                                    " You have $n free ${if (n == 1) "note" else "notes"} left this month."
                                                } ?: ""
                                            ),
                                    campaignId = result.data.campaign.id,
                                ),
                        )
                    }
                }
                is NetworkResult.Failure -> fail(result.error.moneyMessage("Couldn't send this note. Please try again."))
            }
        }

        private suspend fun fund(draft: MailCampaignDto) {
            if (!draft.canLaunch) {
                return fail(
                    "Your area has fewer than 25 verified homes right now. Try a wider area, or send a free note to your own customers.",
                )
            }
            when (val result = offers.fund(businessId, draft.id, fundRequestId)) {
                is NetworkResult.Success ->
                    if (result.data.clientSecret.isNullOrBlank()) {
                        fail("Couldn't start the checkout. Please try again.")
                    } else {
                        _events.emit(ComposerEvent.PresentCheckout(result.data))
                    }
                is NetworkResult.Failure -> fail(result.error.moneyMessage("Couldn't start the checkout. Please try again."))
            }
        }

        /** Stripe's sheet closed. The server, asking Stripe, says whether the budget was paid. */
        fun onCheckoutOutcome(outcome: CheckoutOutcome) {
            val draft = _state.value.draft ?: return fail("Couldn't find this mailer. Please try again.")
            when (outcome) {
                CheckoutOutcome.Canceled -> _state.update { it.copy(working = false, error = "Checkout closed. Nothing was charged.") }
                is CheckoutOutcome.Declined -> fail(outcome.message ?: "That payment didn't go through. Nothing was charged.")
                CheckoutOutcome.Paid -> viewModelScope.launch { confirm(draft) }
            }
        }

        private suspend fun confirm(draft: MailCampaignDto) {
            when (val result = offers.confirmFunding(businessId, draft.id)) {
                is NetworkResult.Success -> {
                    val answer = result.data
                    val done =
                        when {
                            answer.review == "rejected" ->
                                ComposerDone(
                                    "This mailer can't be sent",
                                    "It didn't pass our content check, so your budget was refunded in full. Change it and try again.",
                                    draft.id,
                                )
                            answer.funding == "funded" ->
                                ComposerDone(
                                    "Funded and scheduled",
                                    "Your mailer goes out with the 7:00 a.m. round. You pay only when a verified home reads it, and " +
                                        "every unspent dollar goes back to your card when it ends.",
                                    draft.id,
                                )
                            answer.funding == "processing" ->
                                ComposerDone(
                                    "Payment is processing",
                                    "Your bank payment hasn't cleared yet. The mailer is scheduled as soon as it does.",
                                    draft.id,
                                )
                            else -> null
                        }
                    if (done == null) {
                        fail(
                            "That payment didn't complete. Nothing was charged.",
                        )
                    } else {
                        _state.update { it.copy(working = false, done = done) }
                    }
                }
                is NetworkResult.Failure -> fail(result.error.moneyMessage("Couldn't confirm the payment. Open the campaign to check it."))
            }
        }

        private fun fail(message: String) {
            _state.update { it.copy(working = false, error = message) }
        }

        private fun request(form: ComposerForm): MailCampaignRequest {
            val coupon = form.format == CampaignFormat.Coupon
            val offer =
                if (coupon) {
                    CampaignOfferDto(
                        discountType = form.discountType.key,
                        discountValue =
                            when (form.discountType) {
                                DiscountType.Percent -> form.percent.toIntOrNull()
                                DiscountType.Amount -> MoneyText.centsFromDollars(form.amount)
                                else -> null
                            },
                        itemLabel =
                            form.itemLabel.trim().takeIf {
                                it.isNotEmpty() && form.discountType in setOf(DiscountType.FreeItem, DiscountType.Bogo)
                            },
                        minPurchaseCents = MoneyText.centsFromDollars(form.minPurchase) ?: 0,
                        redemptionMode = form.redemption.key,
                        orderTarget = CampaignOrderTargetDto(type = "business_page").takeIf { form.redemption != RedemptionMode.InStore },
                    )
                } else {
                    null
                }
            return MailCampaignRequest(
                name = form.headline.trim().take(NAME_MAX),
                format = form.format.key,
                audienceMode =
                    if (form.isNote) {
                        "own_customers"
                    } else if (form.byZip) {
                        "zipcodes"
                    } else {
                        "radius"
                    },
                radiusMiles = form.radiusMiles.takeIf { !form.isNote && !form.byZip },
                zipcodes = form.zipList.takeIf { !form.isNote && form.byZip },
                audienceSegment = form.segment.key.takeIf { !form.isNote },
                budgetTotalCents = if (form.isNote) 0 else form.budgetCents,
                deliverOn = form.deliverOn?.format(DateTimeFormatter.ISO_LOCAL_DATE),
                expiresInDays = form.expiresInDays,
                creative =
                    CampaignCreativeDto(
                        headline = form.headline.trim(),
                        subline = form.subline.trim().takeIf { it.isNotEmpty() },
                        body = form.body.trim().takeIf { it.isNotEmpty() && !coupon },
                        finePrint = form.finePrint?.trim()?.takeIf { it.isNotEmpty() },
                    ),
                offer = offer,
            )
        }

        companion object {
            const val BUSINESS_ID_KEY = "businessId"
            const val OFFER_STEP = 1
            const val AUDIENCE_STEP = 2
            const val BUDGET_STEP = 3
            const val BUDGET_MIN = 2_500
            const val BUDGET_MAX = 500_000
            const val HEADLINE_MAX = 48
            const val SUBLINE_MAX = 72
            const val BODY_MAX = 600
            const val FINE_PRINT_MAX = 400
            private const val NAME_MAX = 120
            private const val MAX_ZIPS = 5
            private const val MIN_AMOUNT_OFF = 50
            private const val DEBOUNCE_MS = 350L
            private val ZIP = Regex("^\\d{5}$")
            val RADII = listOf(0.5, 1.0, 2.0, 3.0, 5.0)
            val BUDGET_PRESETS = listOf(5_000, 10_000, 20_000)

            private fun newRequestId(): String = UUID.randomUUID().toString().replace("-", "")

            /** The plain fine print the server writes when the business leaves it out, for the preview. */
            fun writtenFinePrint(form: ComposerForm): String {
                val ends = (form.deliverOn ?: LocalDate.now().plusDays(1)).plusDays(form.expiresInDays.toLong())
                val coupon = form.format == CampaignFormat.Coupon
                val minimum = MoneyText.centsFromDollars(form.minPurchase)?.takeIf { coupon && it > 0 }
                return listOfNotNull(
                    "One per household.".takeIf { coupon },
                    "Valid through ${ends.format(DateTimeFormatter.ofPattern("MMMM d, yyyy", Locale.US))}.",
                    minimum?.let { "Minimum purchase ${MoneyText.money(it)}." },
                    "Cannot be combined with other offers.".takeIf { coupon },
                    "From a business Pantopus has verified.",
                ).joinToString(" ")
            }
        }
    }
