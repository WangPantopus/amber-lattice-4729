@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessLocationDto
import app.pantopus.android.data.api.models.mailoffers.CampaignForecastDto
import app.pantopus.android.data.api.models.mailoffers.CampaignFundingSheetDto
import app.pantopus.android.data.api.models.mailoffers.CampaignOrderTargetDto
import app.pantopus.android.data.api.models.mailoffers.CampaignOrderTargetOptionDto
import app.pantopus.android.data.api.models.mailoffers.ComposerGoalDto
import app.pantopus.android.data.api.models.mailoffers.ComposerHelpDto
import app.pantopus.android.data.api.models.mailoffers.ComposerLinkDto
import app.pantopus.android.data.api.models.mailoffers.ComposerNoticeDto
import app.pantopus.android.data.api.models.mailoffers.ComposerRemainingItemDto
import app.pantopus.android.data.api.models.mailoffers.EstimateReachRequest
import app.pantopus.android.data.api.models.mailoffers.MailCampaignDto
import app.pantopus.android.data.api.models.mailoffers.ReachEstimateDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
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
    Postcard("postcard", "Local postcard", "A headline and a few lines: an opening, a new menu, a reminder."),
    Note("customer_note", "Customer note", "Free, to your own customers and followers. Two a month."),
}

enum class DiscountType(
    val key: String,
    val label: String,
    /** Given at the counter: no Pantopus checkout can take it off, so the coupon is used in store only. */
    val inStoreOnly: Boolean = false,
) {
    Percent("percentage", "% off"),
    Amount("fixed", "$ off"),
    FreeItem("free_item", "Free item", inStoreOnly = true),
    Bogo("bogo", "Two for one", inStoreOnly = true),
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
    NewNeighbors("new_movers_90d", "Just moved in (under 90 days)"),
    NotYetCustomers("non_customers", "People who haven't visited yet"),
    PastCustomers("returning_customers", "Past customers"),
}

/** Everything the four steps hold. Counts, costs and reach are the server's. */
data class ComposerForm(
    val step: Int = 0,
    /** What the business wants from it, one of the server's goals; it only chooses what is offered first. */
    val goal: String? = null,
    /** "Sell what I have left": asked for an item, the item, and whether one was ever chosen (RemainingItems.kt). */
    val choosingItem: Boolean = false,
    val sellItemId: String? = null,
    val hadItem: Boolean = false,
    /** The headline the item brought: it goes when the item does. */
    val itemHeadline: String? = null,
    val pauseSoldOut: Boolean = true,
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
    /** The business's pick; [usedIn] is where the coupon is used once the discount has its say. */
    val redemption: RedemptionMode = RedemptionMode.Both,
    /** Null: the plain fine print is written for the business. */
    val finePrint: String? = null,
    val byZip: Boolean = false,
    /** The location the ring is drawn around; null until one is picked (the server takes the main location). */
    val locationId: String? = null,
    val radiusMiles: Double = 2.0,
    val zipcodes: String = "",
    val segment: AudienceSegment = AudienceSegment.All,
    val budgetCents: Int = 10_000,
    val customBudget: String = "",
    /** Null: the next morning round. */
    val deliverOn: LocalDate? = null,
    /** A custom last day instead of [expiresInDays]; null uses the days. */
    val expiresOn: LocalDate? = null,
    /** The photo's address, once uploaded (16:9). */
    val heroImageUrl: String? = null,
    /** A postcard's or a note's button: both or neither. */
    val ctaLabel: String = "",
    val ctaUrl: String = "",
    /** 2 to 8 letters or digits the code starts with; empty leaves it to the server. */
    val codePrefix: String = "",
    /** What "Order on Pantopus" opens, from the server's list; null until chosen (the counter is the default). */
    val orderTarget: CampaignOrderTargetDto? = null,
) {
    val isNote: Boolean get() = format == CampaignFormat.Note

    val isSelling: Boolean get() = choosingItem || sellItemId != null

    /** A postcard sells the item at full price, with a button that opens it; a note isn't about an item. */
    fun openingItem(item: ComposerRemainingItemDto?): ComposerForm =
        when {
            isNote -> copy(choosingItem = false, sellItemId = null)
            format == CampaignFormat.Postcard && item != null -> copy(ctaLabel = "Order now", ctaUrl = item.url)
            else -> this
        }

    /** After a change of format or of its item ([before]): what an item brings comes and goes with it. [left] is what can be chosen. */
    fun aboutItem(
        before: ComposerForm,
        left: List<ComposerRemainingItemDto>,
    ): ComposerForm {
        val form = if (before.format != format) openingItem(left.firstOrNull { it.id == sellItemId }) else this
        val id = before.sellItemId?.takeIf { form.sellItemId == null } ?: return form
        // Taken out again: its words, its button and what the coupon opens go too; words of their own stay.
        val brought = form.ctaUrl.contains(id)
        return form.copy(
            itemHeadline = null,
            headline = if (form.headline.trim() == form.itemHeadline) "" else form.headline,
            orderTarget = form.orderTarget?.takeUnless { it.type == "catalog_item" && it.id == id },
            ctaLabel = if (brought) "" else form.ctaLabel,
            ctaUrl = if (brought) "" else form.ctaUrl,
        )
    }

    /** The ways the chosen discount can be used. */
    val redemptionChoices: List<RedemptionMode>
        get() = if (discountType.inStoreOnly) listOf(RedemptionMode.InStore) else RedemptionMode.entries

    val usedIn: RedemptionMode get() = redemption.takeIf { it in redemptionChoices } ?: RedemptionMode.InStore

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

/** A draft a results page made: what is different from the campaign it came from, said on the step it opened on. */
data class MadeFrom(
    val said: String,
    val step: Int,
)

/** What the last step says about the mailer, once it is saved: the server's words, never a stop. */
sealed interface ComposerForecast {
    /** Being worked out for the first time. */
    data object Waiting : ComposerForecast

    /** [stale]: why a newer one couldn't be read, while this one is from before the last change. */
    data class Shown(
        val forecast: CampaignForecastDto,
        val stale: String? = null,
    ) : ComposerForecast

    data class Failed(
        val message: String,
    ) : ComposerForecast

    /** A server from before forecasts: the comparison with paper stands in its place. */
    data object NotHere : ComposerForecast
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
    /** The checkouts "Order on Pantopus" can open, the counter first. */
    val orderTargets: List<CampaignOrderTargetOptionDto> = emptyList(),
    /** The business's locations, to choose between when there is more than one. */
    val locations: List<BusinessLocationDto> = emptyList(),
    val madeFrom: MadeFrom? = null,
    /** Goals, notices to start from and where a button can lead; null without them, and the composer is as it was. */
    val help: ComposerHelpDto? = null,
    val forecast: ComposerForecast = ComposerForecast.Waiting,
    /** What the business keeps of a sale is being saved. */
    val savingMargin: Boolean = false,
    val photoUploading: Boolean = false,
    /** Why the last photo wasn't added, said beside the photo control. */
    val photoError: String? = null,
    /** The campaign is waiting for its payment: it is shown as it was saved and can only be paid. */
    val locked: Boolean = false,
) {
    /** The least this area can be funded with: what its homes can cost, from $5 and never more than $25. */
    val budgetMin: Int get() = reach?.pantopus?.minBudgetCents ?: MailCampaignComposerViewModel.BUDGET_MIN

    /** The budgets offered for this area, smallest first. */
    val budgetChoices: List<Int>
        get() = reach?.pantopus?.budgetChoicesCents.orEmpty().ifEmpty { MailCampaignComposerViewModel.BUDGET_PRESETS }

    /** What suits the goal they picked; a coupon until they pick one. */
    val recommendedFormat: CampaignFormat
        get() {
            val key = help?.goals?.firstOrNull { it.key == form.goal }?.format
            return CampaignFormat.entries.firstOrNull { it.key == key } ?: CampaignFormat.Coupon
        }
}

data class ComposerDone(
    val headline: String,
    val body: String,
    val campaignId: String?,
)

/**
 * Wave E: "Send local mail", the composer behind Mail & Offers (spec §2, surface 1). Four steps for a paid mailer
 * (format, offer, audience, budget and checkout) and three for a free customer note. The reach and every cost come
 * from `POST …/estimate-reach`; the draft is saved with `POST`/`PATCH …/mail-campaigns` when the last step is reached and
 * a moment after each change there, so what to expect (`GET …/forecast`) is about this budget and this morning; it is
 * then funded through Stripe's payment sheet (`…/fund`, `…/confirm-funding`) or, for a note, sent (`…/send-note`).
 */
@HiltViewModel
class MailCampaignComposerViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val offers: MailOffersRepository,
        private val businesses: BusinessesRepository,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow(ComposerUiState())
        val state: StateFlow<ComposerUiState> = _state.asStateFlow()

        private val _checkout = MutableStateFlow<CampaignFundingSheetDto?>(null)

        /**
         * Asks the sheet for Stripe's payment sheet, for the prepaid budget. It stays until one was opened
         * ([checkoutShown]), so one asked for while the phone is being turned isn't lost.
         */
        val checkout: StateFlow<CampaignFundingSheetDto?> = _checkout.asStateFlow()

        fun checkoutShown() {
            _checkout.value = null
        }

        private val _showing = MutableStateFlow(false)

        /** The composer's sheet is up. */
        val showing: StateFlow<Boolean> = _showing.asStateFlow()

        fun close() {
            _showing.value = false
        }

        private var reachJob: Job? = null

        /** They chose a budget (or opened a campaign that has one): it is never changed for them. */
        private var budgetPicked = false

        /** Saving, then funding or sending, the mailer on the sheet. */
        private var finishing: Job? = null

        /** The last step's own save, still waiting for them to stop changing things. */
        private var settling: Job? = null

        /** One save at a time, so a new mailer is never made twice. */
        private val saving = Mutex()

        /** Which mailer is on the sheet: an answer for the one before it changes nothing here. */
        private var mailer = 0

        /** Only the newest forecast counts. */
        private var forecastTurn = 0

        /** One id per checkout, so asking again returns the same payment sheet. */
        private var fundRequestId: String = newRequestId()

        /**
         * The sheet opens. A mailer that was sent starts a fresh one; an unfinished one (the sheet was swiped away by
         * accident, or closed to check something) is still there as it was left. [starts]: a fresh one of that kind.
         */
        fun open(starts: String? = null) {
            _showing.value = true
            val kind = CampaignFormat.entries.firstOrNull { it.key == starts }
            if (kind != null || _state.value.done != null || _state.value.draft != null) startOver()
            if (kind != null) {
                startedWith = null
                _state.update { it.copy(form = it.form.copy(format = kind)) }
            }
            loadOrderTargets()
            expectSoon()
        }

        /** The kind of coupon the unfinished mailer was started with, when the totals page suggested one. */
        private var startedWith: String? = null

        /** A new coupon of the kind the totals page suggested ([DiscountType.key]); one already begun is still there. */
        fun openWith(kind: String) {
            val type = DiscountType.entries.firstOrNull { it.key == kind } ?: return open()
            if (startedWith != kind || _state.value.done != null || _state.value.draft != null) {
                startOver()
                startedWith = kind
                _state.update { it.copy(form = it.form.copy(format = CampaignFormat.Coupon, discountType = type)) }
            }
            open()
        }

        fun startOver() {
            leaveMailer()
            _state.value = blank()
        }

        /** Nothing written yet; what the business can choose from stays. */
        private fun blank() = _state.value.let { ComposerUiState(orderTargets = it.orderTargets, locations = it.locations, help = it.help) }

        /** Another mailer takes this one's place on the sheet: an answer still on its way is not for the new one. */
        private fun leaveMailer() {
            mailer++
            forecastTurn++
            startedWith = null
            settling?.cancel()
            reachJob?.cancel()
            finishing?.cancel()
            _checkout.value = null
            fundRequestId = newRequestId()
        }

        /**
         * The sheet opens on a campaign that was saved before: every answer comes back from the server's `composer`.
         * A draft can be changed; one waiting for its payment is shown as it is and can only be paid. [step]: `offer` or
         * `audience`, for a draft a results page made for one change.
         */
        fun openOn(
            campaignId: String,
            step: String? = null,
            said: String? = null,
        ) {
            _showing.value = true
            leaveMailer()
            _state.value = blank().copy(working = true)
            loadOrderTargets()
            viewModelScope.launch {
                when (val result = offers.campaign(businessId, campaignId)) {
                    is NetworkResult.Success -> {
                        val campaign = result.data
                        budgetPicked = (campaign.composer?.budgetTotalCents ?: campaign.budgetTotalCents) >= BUDGET_FLOOR
                        val opensOn =
                            when (step.takeIf { campaign.editable }) {
                                "offer" -> OFFER_STEP
                                "audience" -> AUDIENCE_STEP
                                else -> 0
                            }
                        _state.update {
                            it.copy(
                                form = formOf(campaign, it.orderTargets).copy(step = opensOn),
                                madeFrom = said?.let { words -> MadeFrom(words, opensOn) },
                                draft = campaign,
                                locked = !campaign.editable,
                                working = false,
                            )
                        }
                        if (opensOn >= AUDIENCE_STEP) estimate(debounce = false)
                    }
                    is NetworkResult.Failure -> fail(result.error.moneyMessage("Couldn't open this mailer. Please try again."))
                }
            }
        }

        private fun loadOrderTargets() {
            viewModelScope.launch {
                val all = (businesses.locations(businessId) as? NetworkResult.Success)?.data?.locations ?: return@launch
                _state.update { it.copy(locations = all) }
            }
            viewModelScope.launch {
                val targets = (offers.orderTargets(businessId) as? NetworkResult.Success)?.data ?: return@launch
                _state.update { it.copy(orderTargets = targets) }
            }
            viewModelScope.launch {
                val help = (offers.composerHelp(businessId) as? NetworkResult.Success)?.data ?: return@launch
                _state.update { it.copy(help = help) }
            }
        }

        /** What they want from it chooses the format and who it is for; a second tap takes the goal back and changes nothing else. */
        fun chooseGoal(goal: ComposerGoalDto) =
            edit { form ->
                if (form.goal == goal.key) return@edit form.copy(goal = null)
                form.copy(
                    goal = goal.key,
                    choosingItem = false,
                    sellItemId = null,
                    format = CampaignFormat.entries.firstOrNull { it.key == goal.format } ?: form.format,
                    segment = AudienceSegment.entries.firstOrNull { it.key == goal.segment } ?: AudienceSegment.All,
                )
            }

        /** "Sell what I have left" asks which item; a second tap takes it back. */
        fun toggleSelling() =
            edit { form ->
                if (form.isSelling) return@edit form.copy(goal = null, choosingItem = false, sellItemId = null)
                form.copy(goal = null, choosingItem = true, format = if (form.isNote) CampaignFormat.Coupon else form.format)
            }

        /** The mailer as it starts for one item: its words unless they wrote their own, and what it opens. */
        fun sell(item: ComposerRemainingItemDto) {
            val brought = item.headline.take(HEADLINE_MAX)
            edit { form ->
                form.copy(
                    goal = SELL_REMAINING,
                    choosingItem = true,
                    sellItemId = item.id,
                    hadItem = true,
                    itemHeadline = brought,
                    headline = if (form.headline.isBlank() || form.headline.trim() == form.itemHeadline) brought else form.headline,
                    segment = AudienceSegment.All,
                    orderTarget = CampaignOrderTargetDto("catalog_item", item.id),
                ).openingItem(item)
            }
        }

        /** Words to start from; what is in [brackets] is filled in on the next step. */
        fun startFrom(notice: ComposerNoticeDto) =
            edit {
                it.copy(
                    headline = notice.headline.take(HEADLINE_MAX),
                    body = notice.body.take(BODY_MAX),
                    ctaLabel = notice.cta?.label.orEmpty(),
                    ctaUrl = notice.cta?.url.orEmpty(),
                )
            }

        /** The morning a check suggested ("2027-01-10"); anything else changes nothing. */
        fun deliverOn(day: String?) {
            val morning = day?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return
            edit { it.copy(deliverOn = morning) }
        }

        /** Where the button leads. Words of their own stay; ones a link brought give way to this link's. */
        fun leadTo(link: ComposerLinkDto) {
            val brought = _state.value.help?.links.orEmpty().map { it.words }
            edit { it.copy(ctaUrl = link.url, ctaLabel = if (it.ctaLabel.isBlank() || it.ctaLabel in brought) link.words else it.ctaLabel) }
        }

        /** A photo the business picked: uploaded (the server crops it to 16:9), then shown on the ticket. */
        fun addPhoto(
            bytes: ByteArray,
            mimeType: String,
        ) {
            if (_state.value.locked || _state.value.photoUploading) return
            _state.update { it.copy(photoUploading = true, photoError = null) }
            viewModelScope.launch {
                when (val result = offers.uploadCampaignPhoto(businessId, bytes, mimeType)) {
                    is NetworkResult.Success ->
                        _state.update { it.copy(photoUploading = false, form = it.form.copy(heroImageUrl = result.data)) }
                    is NetworkResult.Failure ->
                        _state.update {
                            it.copy(
                                photoUploading = false,
                                photoError = result.error.moneyMessage("Couldn't add that photo. Try another one."),
                            )
                        }
                }
            }
        }

        /** Something has been written: the first step offers Start over. */
        val hasDraft: Boolean get() = _state.value.form != ComposerForm() || _state.value.draft != null

        fun edit(change: (ComposerForm) -> ComposerForm) {
            if (_state.value.locked) return
            val before = _state.value.form
            val changed = change(before)
            // "We're closed [day]" is a notice's, never a coupon's.
            val fromNotice =
                changed.format == CampaignFormat.Coupon && before.format != CampaignFormat.Coupon &&
                    _state.value.help?.notices.orEmpty().any { it.headline == changed.headline && it.body == changed.body }
            val worded = if (fromNotice) changed.copy(headline = "", body = "", ctaLabel = "", ctaUrl = "") else changed
            val after = worded.aboutItem(before, _state.value.help?.remaining?.items.orEmpty())
            _state.update { it.copy(form = after, error = null) }
            val audienceMoved =
                before.radiusMiles != after.radiusMiles || before.byZip != after.byZip || before.zipcodes != after.zipcodes ||
                    before.segment != after.segment || before.budgetCents != after.budgetCents || before.format != after.format
            if (audienceMoved && after.step >= AUDIENCE_STEP) estimate(debounce = true)
            val asked =
                before.budgetCents != after.budgetCents || before.deliverOn != after.deliverOn ||
                    before.pauseSoldOut != after.pauseSoldOut
            if (asked) expectSoon()
        }

        fun setCustomBudget(text: String) {
            val cents = MoneyText.centsFromDollars(text)
            budgetPicked = true
            edit { it.copy(customBudget = text, budgetCents = cents?.coerceIn(_state.value.budgetMin, BUDGET_MAX) ?: it.budgetCents) }
        }

        fun pickBudget(cents: Int) {
            budgetPicked = true
            edit { it.copy(budgetCents = cents, customBudget = "") }
        }

        /** Until they choose one, the budget follows the area: what covers every home in a small one, $100 in any other. */
        private fun offerAreaBudget() {
            val area = _state.value.reach?.pantopus ?: return
            if (budgetPicked || area.budgetChoicesCents.isEmpty()) return
            val small = area.maxBudgetCents < BUDGET_PRESETS.first()
            val cents = if (small) maxOf(area.maxBudgetCents, _state.value.budgetMin) else USUAL_BUDGET
            if (_state.value.form.budgetCents != cents) edit { it.copy(budgetCents = cents, customBudget = "") }
        }

        fun back() {
            settling?.cancel()
            forecastTurn++
            _state.update {
                it.copy(
                    form = it.form.copy(step = (it.form.step - 1).coerceAtLeast(0)),
                    error = null,
                    forecast = ComposerForecast.Waiting,
                )
            }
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
            expectSoon()
        }

        private fun problemWith(form: ComposerForm): String? =
            when (form.step) {
                0 -> if (form.isSelling && form.sellItemId == null) "Choose what you have left." else null
                OFFER_STEP -> if (form.headline.isBlank()) "Give it a headline." else problemWithOffer(form) ?: problemWithExtras(form)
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
                form.codePrefix.isNotBlank() && !CODE_PREFIX.matches(form.codePrefix) -> "A code prefix is 2 to 8 letters or digits."
                else -> null
            }
        }

        /** A postcard's or a note's own fields, and the last day when one was picked. */
        private fun problemWithExtras(form: ComposerForm): String? {
            val delivery = form.deliverOn ?: LocalDate.now().plusDays(1)
            val hasCta = form.ctaLabel.isNotBlank() || form.ctaUrl.isNotBlank()
            val written = form.format != CampaignFormat.Coupon
            return when {
                form.expiresOn != null && !form.expiresOn.isAfter(delivery) -> "The last day has to be after the delivery morning."
                // A notice's blanks: "We’re closed [day]" never goes out like that.
                written && listOf(form.headline, form.subline, form.body).any { hasBlanks(it) } -> "Fill in the words in [brackets] first."
                !written || !hasCta -> null
                form.ctaLabel.isBlank() || form.ctaUrl.isBlank() -> "A button needs both its words and its link."
                !form.ctaUrl.trim().startsWith("https://") -> "The button's link starts with https://."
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
                                businessLocationId = form.locationId,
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
                    offerAreaBudget()
                }
        }

        fun retryReach() = estimate(debounce = false)

        // ---- what to expect ----

        /**
         * On a paid mailer's last step: it is saved a moment after they stop changing it, and what to expect is read about
         * the mailer as it was saved.
         */
        private fun expectSoon(waitMs: Long = SETTLE_MS) {
            settling?.cancel()
            if (!expects()) return
            settling =
                viewModelScope.launch {
                    delay(waitMs)
                    // On its own: a change that comes meanwhile starts another, and never cuts off a save on its way.
                    viewModelScope.launch { saveAndExpect() }
                }
        }

        private fun expects(): Boolean = _state.value.let { it.form.isLastStep && !it.form.isNote && !it.locked && it.done == null }

        private suspend fun saveAndExpect() {
            val saved = saveDraft(quietly = true) ?: return
            if (expects()) readForecast(saved.id)
        }

        private suspend fun readForecast(campaignId: String) {
            val mine = ++forecastTurn
            val result = offers.forecast(businessId, campaignId)
            if (mine != forecastTurn) return
            when (result) {
                is NetworkResult.Success -> _state.update { it.copy(forecast = ComposerForecast.Shown(result.data)) }
                is NetworkResult.Failure ->
                    if (result.error is NetworkError.NotFound) {
                        _state.update { it.copy(forecast = ComposerForecast.NotHere) }
                    } else {
                        noForecast(result.error.moneyMessage("Couldn't work out what to expect."))
                    }
            }
        }

        /** The last answer stays, and says it is from before. */
        private fun noForecast(why: String) {
            _state.update {
                val shown = it.forecast as? ComposerForecast.Shown
                it.copy(forecast = shown?.copy(stale = why) ?: ComposerForecast.Failed(why))
            }
        }

        fun retryForecast() {
            _state.update { if (it.forecast is ComposerForecast.Failed) it.copy(forecast = ComposerForecast.Waiting) else it }
            expectSoon(waitMs = 0)
        }

        /** The ordering settings were changed over the sheet: the checks are read again. */
        fun checkAgain() {
            val saved = _state.value.draft ?: return
            if (_showing.value && expects()) viewModelScope.launch { readForecast(saved.id) }
        }

        /** What the business keeps of a full-price sale; null forgets it. How many sales cover the mailing is read again. */
        fun saveMargin(percent: Int?) {
            val draft = _state.value.draft ?: return
            if (_state.value.savingMargin) return
            _state.update { it.copy(savingMargin = true, error = null) }
            viewModelScope.launch {
                when (val result = offers.saveMargin(businessId, percent)) {
                    is NetworkResult.Success -> if (expects()) readForecast(draft.id)
                    is NetworkResult.Failure ->
                        _state.update { it.copy(error = result.error.moneyMessage("Couldn't save that just now. Please try again.")) }
                }
                _state.update { it.copy(savingMargin = false) }
            }
        }

        // ---- save, fund, send ----

        private fun finish() {
            if (_state.value.working) return
            // From here this save is the one that counts.
            settling?.cancel()
            _state.update { it.copy(working = true, error = null) }
            finishing =
                viewModelScope.launch {
                    val saved = saveDraft() ?: return@launch
                    if (_state.value.form.isNote) sendNote(saved) else fund(saved)
                }
        }

        /** [quietly]: the last step's own save, which gives way to paying and says what went wrong where the forecast stands. */
        private suspend fun saveDraft(quietly: Boolean = false): MailCampaignDto? {
            val mine = mailer
            return saving.withLock {
                val existing = _state.value.draft
                if (mine != mailer || (quietly && _state.value.working)) return@withLock null
                // A campaign waiting for its payment can't be changed: it is paid as it was saved.
                if (existing != null && _state.value.locked) return@withLock existing
                val result = offers.saveCampaign(businessId, existing?.id, body(_state.value.form))
                if (mine != mailer) return@withLock null
                when (result) {
                    is NetworkResult.Success -> result.data.also { saved -> _state.update { it.copy(draft = saved) } }
                    is NetworkResult.Failure -> {
                        val why = result.error.moneyMessage("Couldn't save this mailer. Check it and try again.")
                        when {
                            existing != null && result.error.serverCode == CAMPAIGN_LOCKED -> showLocked(existing.id)
                            quietly -> noForecast(why)
                            else -> fail(why)
                        }
                        null
                    }
                }
            }
        }

        /** A checkout was already started for this mailer: it is shown as it was saved, to be paid for as it is. */
        private suspend fun showLocked(campaignId: String) {
            when (val result = offers.campaign(businessId, campaignId)) {
                is NetworkResult.Success ->
                    _state.update {
                        it.copy(
                            form = formOf(result.data, it.orderTargets).copy(step = it.form.step),
                            draft = result.data,
                            locked = !result.data.editable,
                            working = false,
                            error = "A payment was already started, so this mailer is shown as it was saved. Check it and pay.",
                        )
                    }
                is NetworkResult.Failure -> fail(result.error.moneyMessage("Couldn't open this mailer. Please try again."))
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
                        // From here the server keeps the mailer as it was saved: closing the sheet leaves it to be paid, not changed.
                        _state.update { it.copy(locked = true) }
                        _checkout.value = result.data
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

        /**
         * The draft as the server takes it. Written by hand so a field the business cleared goes as an explicit null
         * (and the draft drops it); a field the server refuses as null is left out instead.
         */
        @Suppress("CyclomaticComplexMethod")
        private fun body(form: ComposerForm): JSONObject {
            val coupon = form.format == CampaignFormat.Coupon
            val json = JSONObject()
            json.put("name", form.headline.trim().take(NAME_MAX))
            // Only to a server that has goals.
            if (_state.value.help != null || form.goal != null) json.put("goal", form.goal ?: JSONObject.NULL)
            // Only once it has had an item: an older server doesn't know the words.
            if (form.hadItem && !form.isNote) {
                json.put("sell_item_id", form.sellItemId ?: JSONObject.NULL)
                json.put("pause_when_sold_out", form.sellItemId != null && form.pauseSoldOut)
                json.put("item_headline", form.itemHeadline?.takeIf { form.sellItemId != null } ?: JSONObject.NULL)
            }
            json.put("format", form.format.key)
            json.put(
                "audience_mode",
                if (form.isNote) {
                    "own_customers"
                } else if (form.byZip) {
                    "zipcodes"
                } else {
                    "radius"
                },
            )
            if (!form.isNote) {
                form.locationId?.let { json.put("business_location_id", it) }
                if (form.byZip) json.put("zipcodes", JSONArray(form.zipList)) else json.put("radius_miles", form.radiusMiles)
                json.put("audience_segment", form.segment.key)
            }
            json.put("budget_total_cents", if (form.isNote) 0 else form.budgetCents)
            json.put("deliver_on", form.deliverOn?.format(DateTimeFormatter.ISO_LOCAL_DATE) ?: JSONObject.NULL)
            json.put("expires_on", form.expiresOn?.format(DateTimeFormatter.ISO_LOCAL_DATE) ?: JSONObject.NULL)
            if (form.expiresOn == null) json.put("expires_in_days", form.expiresInDays)
            val cta = !coupon && form.ctaLabel.isNotBlank() && form.ctaUrl.isNotBlank()
            json.put(
                "creative",
                JSONObject()
                    .put("headline", form.headline.trim())
                    .put("subline", form.subline.trim().ifEmpty { null } ?: JSONObject.NULL)
                    .put("body", form.body.trim().takeIf { it.isNotEmpty() && !coupon } ?: JSONObject.NULL)
                    .put("hero_image_url", form.heroImageUrl ?: JSONObject.NULL)
                    .put("fine_print", form.finePrint?.trim()?.ifEmpty { null } ?: JSONObject.NULL)
                    .put(
                        "cta",
                        if (cta) JSONObject().put("label", form.ctaLabel.trim()).put("url", form.ctaUrl.trim()) else JSONObject.NULL,
                    ),
            )
            if (coupon) json.put("offer", offerBody(form))
            return json
        }

        private fun offerBody(form: ComposerForm): JSONObject {
            val offer = JSONObject().put("discount_type", form.discountType.key)
            when (form.discountType) {
                DiscountType.Percent -> form.percent.toIntOrNull()?.let { offer.put("discount_value", it) }
                DiscountType.Amount -> MoneyText.centsFromDollars(form.amount)?.let { offer.put("discount_value", it) }
                else -> offer.put("item_label", form.itemLabel.trim())
            }
            offer.put("min_purchase_cents", MoneyText.centsFromDollars(form.minPurchase) ?: 0)
            offer.put("redemption_mode", form.usedIn.key)
            offer.put("code_prefix", form.codePrefix.trim().uppercase(Locale.US).ifEmpty { null } ?: JSONObject.NULL)
            val target = form.orderTarget ?: CampaignOrderTargetDto(type = "business_page")
            offer.put(
                "order_target",
                if (form.usedIn == RedemptionMode.InStore) {
                    JSONObject.NULL
                } else {
                    JSONObject().put("type", target.type).put("id", target.id ?: JSONObject.NULL)
                },
            )
            return offer
        }

        companion object {
            const val BUSINESS_ID_KEY = "businessId"
            const val OFFER_STEP = 1
            const val AUDIENCE_STEP = 2
            const val BUDGET_STEP = 3

            /** The goal's key. The server lists its items beside the other goals. */
            const val SELL_REMAINING = "sell_remaining"

            /** The least anywhere; the area's own least is the server's ([ComposerUiState.budgetMin]). */
            const val BUDGET_FLOOR = 500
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

            /** How long the last step waits after a change before it saves the draft. */
            private const val SETTLE_MS = 600L
            private const val CAMPAIGN_LOCKED = "CAMPAIGN_LOCKED"
            private val ZIP = Regex("^\\d{5}$")
            private val CODE_PREFIX = Regex("^[A-Za-z0-9]{2,8}$")
            private val BLANK = Regex("\\[[^\\]]+\\]")

            /** Words still to be filled in, as a notice leaves them: "We open [day]". */
            fun hasBlanks(words: String): Boolean = BLANK.containsMatchIn(words)

            val RADII = listOf(0.5, 1.0, 2.0, 3.0, 5.0)

            /** What a campaign starts at, but for a small area. */
            const val USUAL_BUDGET = 10_000
            val BUDGET_PRESETS = listOf(5_000, USUAL_BUDGET, 20_000)

            private const val ISO_DAY = 10

            private fun day(text: String?): LocalDate? = text?.let { runCatching { LocalDate.parse(it.take(ISO_DAY)) }.getOrNull() }

            private fun dollars(cents: Int?): String =
                cents?.takeIf { it > 0 }?.let {
                    MoneyText.dollarsField(
                        it,
                    ).removeSuffix(".00")
                }.orEmpty()

            /** The form a saved campaign opens with, from the server's `composer` (its own creative when that is absent). */
            @Suppress("CyclomaticComplexMethod")
            fun formOf(
                campaign: MailCampaignDto,
                targets: List<CampaignOrderTargetOptionDto>,
            ): ComposerForm {
                val saved = campaign.composer
                val creative = saved?.creative ?: campaign.creative
                val offer = saved?.offer ?: campaign.creative.offer
                val format = CampaignFormat.entries.firstOrNull { it.key == (saved?.format ?: campaign.format) } ?: CampaignFormat.Coupon
                val type = DiscountType.entries.firstOrNull { it.key == offer?.discountType } ?: DiscountType.Percent
                val budget = saved?.budgetTotalCents ?: campaign.budgetTotalCents
                val segment = saved?.audienceSegment ?: campaign.audienceSegment
                return ComposerForm(
                    goal = saved?.goal,
                    sellItemId = saved?.sellItemId,
                    hadItem = saved?.sellItemId != null,
                    itemHeadline = saved?.itemHeadline,
                    pauseSoldOut = saved?.sellItemId == null || saved.pauseWhenSoldOut,
                    format = format,
                    discountType = type,
                    percent = offer?.discountValue?.takeIf { type == DiscountType.Percent }?.toString() ?: "25",
                    amount = offer?.discountValue?.takeIf { type == DiscountType.Amount }?.let { dollars(it) } ?: "5",
                    itemLabel = offer?.itemLabel.orEmpty(),
                    headline = creative.headline.orEmpty(),
                    subline = creative.subline.orEmpty(),
                    body = creative.body.orEmpty(),
                    minPurchase = dollars(offer?.minPurchaseCents),
                    expiresInDays = saved?.expiresInDays ?: 14,
                    redemption = RedemptionMode.entries.firstOrNull { it.key == offer?.redemptionMode } ?: RedemptionMode.Both,
                    // `composer` carries the business's own fine print only; null means the server writes it.
                    finePrint = saved?.creative?.finePrint,
                    byZip = (saved?.audienceMode ?: campaign.audienceMode) == "zipcodes",
                    locationId = saved?.businessLocationId ?: campaign.businessLocationId,
                    radiusMiles = saved?.radiusMiles ?: campaign.radiusMiles ?: 2.0,
                    zipcodes = (saved?.zipcodes ?: campaign.zipcodes).joinToString(", "),
                    segment = AudienceSegment.entries.firstOrNull { it.key == segment } ?: AudienceSegment.All,
                    budgetCents = budget.takeIf { it >= BUDGET_FLOOR } ?: USUAL_BUDGET,
                    customBudget = budget.takeIf { it >= BUDGET_FLOOR && it !in BUDGET_PRESETS }?.let { dollars(it) }.orEmpty(),
                    deliverOn = day(saved?.deliverOn)?.takeIf { it.isAfter(LocalDate.now()) },
                    expiresOn = day(saved?.expiresOn),
                    heroImageUrl = creative.heroImageUrl,
                    ctaLabel = creative.cta?.label.orEmpty(),
                    ctaUrl = creative.cta?.url.orEmpty(),
                    codePrefix = offer?.codePrefix.orEmpty(),
                    orderTarget = offer?.orderTarget ?: targets.firstOrNull()?.let { CampaignOrderTargetDto(it.type, it.id) },
                )
            }

            private fun newRequestId(): String = UUID.randomUUID().toString().replace("-", "")

            /** The plain fine print the server writes when the business leaves it out, for the preview. */
            fun writtenFinePrint(form: ComposerForm): String {
                val ends = form.expiresOn ?: (form.deliverOn ?: LocalDate.now().plusDays(1)).plusDays(form.expiresInDays.toLong())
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
