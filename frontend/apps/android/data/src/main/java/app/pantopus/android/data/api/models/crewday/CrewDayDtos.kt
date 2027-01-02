package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Crew Day (docs/product/crew-day/README.md): one crew serves several homes on one trip, each home with its own private
// price and booking. Shapes: backend/services/crewDay/reads.js. Every state, sentence, deadline and action is the server's
// (services/crewDay/words.js), and amounts are whole cents, tax included, never added up here. Everything has a default,
// so a missing key, or a value this build doesn't know, never fails a screen.

/** Something the reader can do now, most useful first: what [key] does is the screen's, [label] the server's. */
@JsonClass(generateAdapter = true)
data class CrewDayActionDto(
    val key: String = "",
    val label: String = "",
    /** `primary`, `secondary` or `quiet`. */
    val style: String = "secondary",
)

/** Where something stands: a household's visit, a day for its crew ([label]), or one home on it ([group], [line]). */
@JsonClass(generateAdapter = true)
data class CrewDayStateDto(
    val key: String = "",
    val group: String = "",
    /** `good`, `info`, `warn` or `neutral`. */
    val tone: String = "neutral",
    val label: String = "",
    val title: String = "",
    val body: String? = null,
    val line: String? = null,
    val progress: CrewDayStateProgressDto? = null,
    /** Whose move it is: `you`, `crew`, `household`, `pantopus` or nobody's. */
    val who: String? = null,
    /** The whole line, with its verb ("Reserve by Thu, Dec 31 at 8 AM"): drawn as it comes whenever there is one. */
    @Json(name = "deadline_line") val deadlineLine: String? = null,
)

/** The crew's progress counts sure homes or cards that hold. Invitations use a different pair of fields. */
@JsonClass(generateAdapter = true)
data class CrewDayStateProgressDto(
    val done: Int = 0,
    val of: Int = 0,
)

@JsonClass(generateAdapter = true)
data class CrewDayRatingDto(
    val average: Double = 0.0,
    val count: Int = 0,
)

/** A crew as households see it: only the checks Pantopus made, and real reviews. */
@JsonClass(generateAdapter = true)
data class CrewDayCrewDto(
    @Json(name = "business_user_id") val businessUserId: String = "",
    val name: String = "",
    val username: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
    val verified: Boolean = false,
    val rating: CrewDayRatingDto? = null,
)

/** The crew typed its price before tax, and each home's own tax comes on top; missing or anything else: the tax is in the price. */
internal const val TAX_ADDED = "tax_added"

/** A kind of home or an extra, with its price; [priceCents] is null where the crew looks at each one. */
@JsonClass(generateAdapter = true)
data class CrewDayOptionDto(
    val id: String? = null,
    val label: String = "",
    @Json(name = "needs_look") val needsLook: Boolean = false,
    /** What a home pays. With [taxAdded] it is an estimate, and the home reads its exact total before its yes. */
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "pretax_cents") val pretaxCents: Int? = null,
    @Json(name = "price_convention") val priceConvention: String? = null,
    /** The crew's own catalog price for the same work, and what this saves. */
    @Json(name = "usual_price_cents") val usualPriceCents: Int? = null,
    @Json(name = "save_cents") val saveCents: Int? = null,
    @Json(name = "usual_item_id") val usualItemId: String? = null,
    /** Both ways' totals; null: nothing is said of a saving. */
    val compare: CrewDayBothWaysDto? = null,
    /** For whoever sees money at the crew. */
    val usual: CrewDayUsualDto? = null,
    val trip: CrewDayTripDto? = null,
    /** What the crew says now of the same work; null: nothing, and what it said before stays. Only ever sent. */
    @Transient val said: CrewDaySameWork? = null,
    /** The crew changed [trip] here: also "nothing" is sent then. */
    @Transient val tripSaid: Boolean = false,
    /** Where the crew offers packages: `standard`, `extended` or `other`; null for a price it named itself. */
    @Json(name = "package") val pack: String? = null,
    /** A package's minutes of work; the server adds the way there. */
    @Json(name = "work_minutes") val workMinutes: Int? = null,
    /** For `other`: minutes to the next stop, what the crew can do where no package fits, and its insurance's word. */
    val between: Int? = null,
    val can: Map<String, Boolean>? = null,
    val covered: Boolean? = null,
    /** What a home of this kind takes, where the kinds of one day differ; null: one length for all. */
    val minutes: Int? = null,
    /** False where a day of mixed lengths has no room left for this kind: it can still be picked, to wait. */
    val open: Boolean? = null,
) {
    val taxAdded: Boolean get() = priceConvention == TAX_ADDED
}

@JsonClass(generateAdapter = true)
data class CrewDayProgressDto(
    val committed: Int = 0,
    val needed: Int = 0,
)

/** What an invitation says about whether the day goes ahead. */
@JsonClass(generateAdapter = true)
data class CrewDayCardDto(
    val tone: String = "neutral",
    val title: String = "",
    val body: String? = null,
    val progress: CrewDayProgressDto? = null,
)

/** On the day itself, while the crew takes homes that join: whether a visit still fits. [optionIds]: only prices from the list. */
@JsonClass(generateAdapter = true)
data class CrewDayTodayDto(
    val open: Boolean = false,
    val title: String = "",
    val text: String? = null,
    @Json(name = "until_text") val untilText: String? = null,
    @Json(name = "option_ids") val optionIds: List<String> = emptyList(),
)

/**
 * A home that joins on the day itself. [state]: `price`, `closed` (nothing fits any more), `asking` (its card is being asked, and
 * there is no visit yet) or `joined`. The times are the crew's estimate.
 */
@JsonClass(generateAdapter = true)
data class CrewDayWalkUpDto(
    val state: String = "",
    val title: String? = null,
    val text: String = "",
    @Json(name = "arrives_text") val arrivesText: String? = null,
    @Json(name = "done_by_text") val doneByText: String? = null,
    /** The sentence for the box, in place of the quote's. */
    @Json(name = "consent_text") val consentText: String? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
)

/** Whether new paid visits can be taken now, and why not, in words for whoever reads it. Missing: as before, they can. */
@JsonClass(generateAdapter = true)
data class CrewDayPaidRoutesDto(
    val open: Boolean = true,
    val text: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayViewerDto(
    /** `crew`, `household` or `none`. */
    val role: String = "none",
    @Json(name = "booking_id") val bookingId: String? = null,
    /** Every visit of this person on the day: they may book for more than one home. */
    @Json(name = "booking_ids") val bookingIds: List<String>? = null,
    /** Ask Pantopus can read this day for this person. Missing: it can't. */
    @Json(name = "may_ask") val mayAsk: Boolean = false,
    /** A visit of their own stands on this day: not a question, a price or a waitlist place. Missing: no. */
    val reserved: Boolean = false,
)

/** Of `GET /api/ai/health`: 1 when Ask can read Crew Days for whoever may see them. */
@JsonClass(generateAdapter = true)
data class CrewDayAskReadsDto(
    @Json(name = "crew_day_reads") val crewDayReads: Int? = null,
)

/** The backup date a crew names when it opens a day. Nothing is held for it, and each home still chooses. */
@JsonClass(generateAdapter = true)
data class CrewDayRainDateDto(
    val date: String = "",
    @Json(name = "window_start") val windowStart: String = "",
    @Json(name = "window_end") val windowEnd: String = "",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_text") val windowText: String = "",
    val text: String? = null,
)

/** A credit goes back after payment. Only the server's words, including a sponsor when there is one, belong beside the price. */
@JsonClass(generateAdapter = true)
data class CrewDayCreditLineDto(
    val text: String = "",
    val note: String? = null,
)

/** The offer, the same for everyone: an invitation, the day of a visit, and a day near the person's home. */
@JsonClass(generateAdapter = true)
data class CrewDayOfferDto(
    val credit: CrewDayCreditLineDto? = null,
    /** The same work without the street. Null for the crew itself, and where there is no way. */
    @Json(name = "by_itself") val byItself: CrewDayByItselfDto? = null,
    val id: String = "",
    val code: String = "",
    val title: String = "",
    @Json(name = "service_label") val serviceLabel: String = "",
    @Json(name = "street_label") val streetLabel: String = "",
    val city: String = "",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_text") val windowText: String = "",
    /** Under the main button: "Reserve by …" or "Book by …"; null once booking has closed. */
    @Json(name = "book_by_line") val bookByLine: String? = null,
    /** When a home's card is held on this day, one sentence; null from an older server, where it is always 24 to 48 hours before. */
    @Json(name = "hold_text") val holdText: String? = null,
    val included: List<String> = emptyList(),
    val excluded: List<String> = emptyList(),
    @Json(name = "outside_only") val outsideOnly: Boolean = false,
    @Json(name = "prep_note") val prepNote: String? = null,
    @Json(name = "tax_included") val taxIncluded: Boolean = false,
    @Json(name = "price_from") val priceFrom: CrewDayOptionDto? = null,
    @Json(name = "price_options") val priceOptions: List<CrewDayOptionDto> = emptyList(),
    @Json(name = "add_ons") val addOns: List<CrewDayOptionDto> = emptyList(),
    val crew: CrewDayCrewDto? = null,
    @Json(name = "share_url") val shareUrl: String = "",
    /** `open`, `full`, `closed`, `cancelled`, `fell_through` or `done` (an invitation). */
    val availability: String = "",
    /** Whether the day goes ahead, with the count where the crew shows it; on an invitation and on a visit's day. */
    val card: CrewDayCardDto? = null,
    /** Null on any other day, and where nobody joins on the day. */
    val today: CrewDayTodayDto? = null,
    val viewer: CrewDayViewerDto? = null,
    @Json(name = "can_share") val canShare: Boolean = false,
    @Json(name = "paid_routes") val paidRoutes: CrewDayPaidRoutesDto? = null,
    @Json(name = "rain_date") val rainDate: CrewDayRainDateDto? = null,
    /** Null where the crew names its own prices. */
    val packages: CrewDayQuestionsDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayAddressDto(
    val line: String = "",
    val unit: String? = null,
    val city: String? = null,
    val state: String? = null,
    val zip: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
)

/** A stored photo; [url] is signed for a short time, [path] is what a write sends back. */
@JsonClass(generateAdapter = true)
data class CrewDayPhotoDto(
    val path: String = "",
    val url: String = "",
)

/** A quote as it was sent, in the conversation. */
@JsonClass(generateAdapter = true)
data class CrewDayThreadQuoteDto(
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "tax_cents") val taxCents: Int = 0,
    val listed: Boolean = false,
    @Json(name = "accepted_at") val acceptedAt: String? = null,
    val current: Boolean = false,
)

/** Extra work, as a proposal: [description] on the visit, the thread item's own words in the conversation. */
@JsonClass(generateAdapter = true)
data class CrewDayExtraDto(
    val id: String = "",
    val description: String? = null,
    @Json(name = "amount_cents") val amountCents: Int = 0,
    @Json(name = "total_cents") val totalCents: Int = 0,
    /** What approving does to the card, said under the button before the tap. */
    @Json(name = "hold_text") val holdText: String? = null,
    /** How much longer the crew stays for it. */
    val minutes: Int? = null,
    val photos: List<CrewDayPhotoDto> = emptyList(),
    /** What the card is asked for beside its first hold: the extra alone, tax inside. */
    @Json(name = "additional_cents") val additionalCents: Int? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    /** "Answer by 10:42 AM". */
    @Json(name = "expires_text") val expiresText: String? = null,
    /** The server's clock as it answered: what is left is counted from it, never from the phone's. */
    @Json(name = "server_now") val serverNow: String? = null,
    /** False while the bank is still to answer the yes to it. Null from an older server. */
    @Json(name = "can_decline") val canDecline: Boolean? = null,
)

/** How the last extra ended, in the server's words. */
@JsonClass(generateAdapter = true)
data class CrewDayExtraLastDto(
    val id: String = "",
    /** `approved`, `declined`, `withdrawn` or `expired`. */
    val status: String = "",
    val description: String = "",
    val text: String? = null,
)

/** What someone on the route found and can't price; only the crew reads it. */
@JsonClass(generateAdapter = true)
data class CrewDayExtraNoteDto(
    val description: String = "",
    val minutes: Int? = null,
    val photos: List<CrewDayPhotoDto> = emptyList(),
    @Json(name = "by_name") val byName: String? = null,
)

/** One hold on the card: the visit's own, and each extra's. */
@JsonClass(generateAdapter = true)
data class CrewDayHoldDto(
    val label: String = "",
    @Json(name = "amount_cents") val amountCents: Int = 0,
    @Json(name = "state_text") val stateText: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayThreadItemDto(
    val id: String = "",
    val at: String? = null,
    /** `you`, `crew`, `household` or `pantopus`. */
    val from: String = "",
    /** `message`, `quote`, `extra` or `update`. */
    val kind: String = "",
    val text: String? = null,
    val quote: CrewDayThreadQuoteDto? = null,
    val extra: CrewDayExtraDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayLineDto(
    val label: String = "",
    @Json(name = "price_cents") val priceCents: Int = 0,
)

/** One step of a visit, or of what happens to the card: `state` is `done`, `now`, `next` or `failed`. A new [key] is drawn too. */
@JsonClass(generateAdapter = true)
data class CrewDayStepDto(
    val key: String = "",
    val title: String = "",
    val text: String? = null,
    val state: String = "next",
)

/** One line on who sees the address or the access instructions, and from when; [key] picks its picture. */
@JsonClass(generateAdapter = true)
data class CrewDayWhoSeesDto(
    val key: String = "",
    val text: String = "",
)

/** The quote waiting for a yes, or the agreement as it stands: what is paid, for what, and the words that go with it. */
@JsonClass(generateAdapter = true)
data class CrewDayTermsDto(
    /** Both ways' totals beside a price that isn't accepted yet; null: nothing is said of a saving. */
    val compare: CrewDayBothWaysDto? = null,
    val no: Int = 0,
    /** Null: not known, and then nothing says $0; see [priced]. */
    @Json(name = "total_cents") val total: Int? = null,
    @Json(name = "tax_cents") val tax: Int? = null,
    @Json(name = "price_before_tax_cents") val priceBeforeTaxCents: Int? = null,
    @Json(name = "price_convention") val priceConvention: String? = null,
    val items: List<CrewDayLineDto> = emptyList(),
    val scope: String? = null,
    @Json(name = "consent_text") val consentText: String? = null,
    /** When and how it is paid, in the reservation review just above cancelling. */
    @Json(name = "pay_text") val payText: String? = null,
    @Json(name = "cancel_text") val cancelText: String? = null,
    @Json(name = "if_short_text") val ifShortText: String? = null,
    @Json(name = "card_text") val cardText: String? = null,
    @Json(name = "card_status") val cardStatus: String? = null,
    /** What another card does at this moment, as a whole sentence. */
    @Json(name = "card_change_text") val cardChangeText: String? = null,
    val holds: List<CrewDayHoldDto> = emptyList(),
    /** "When your card is used", step by step. */
    @Json(name = "card_steps") val cardSteps: List<CrewDayStepDto>? = null,
    @Json(name = "who_sees") val whoSees: List<CrewDayWhoSeesDto>? = null,
    /** A package's price has a revision, and every price with its tax on top. Echo it verbatim when reserving. */
    @Json(name = "package_revision") val packageRevision: String? = null,
    /** Beside the tick that this person may arrange the work. */
    @Json(name = "permission_text") val permissionText: String? = null,
) {
    val totalCents: Int get() = total ?: 0
    val taxCents: Int get() = tax ?: 0
    val taxAdded: Boolean get() = priceConvention == TAX_ADDED

    /** Every sum of this price is known: only then is it shown, and only then can it be agreed to. */
    val priced: Boolean get() = total != null && (!taxAdded || (tax != null && priceBeforeTaxCents != null))
}

@JsonClass(generateAdapter = true)
data class CrewDayDateDto(
    val date: String = "",
    @Json(name = "window_start") val windowStart: String = "",
    @Json(name = "window_end") val windowEnd: String = "",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_text") val windowText: String = "",
)

/** New dates offered, and by when to answer. A day's own also counts its homes' answers. */
@JsonClass(generateAdapter = true)
data class CrewDayDatesDto(
    val id: String = "",
    val note: String? = null,
    @Json(name = "deadline_text") val deadlineText: String? = null,
    /** That the card is held again before the new date: picking one is the yes. */
    @Json(name = "card_text") val cardText: String? = null,
    val dates: List<CrewDayDateDto> = emptyList(),
    val accepted: Int = 0,
    val waiting: Int = 0,
    val declined: Int = 0,
)

@JsonClass(generateAdapter = true)
data class CrewDayVisitTimeDto(
    val text: String = "",
    val date: String? = null,
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "ends_at") val endsAt: String? = null,
    /** This time no longer stands: new dates are being picked, or the visit was missed. */
    val off: Boolean = false,
    /** The crew said when it comes. */
    @Json(name = "eta_text") val etaText: String? = null,
)

/** Damage from before the crew touched anything. */
@JsonClass(generateAdapter = true)
data class CrewDayDamageDto(
    val note: String = "",
    val photos: List<CrewDayPhotoDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayVisitStopDto(
    @Json(name = "hold_text") val holdText: String? = null,
)

/** What the household asked to have done. */
@JsonClass(generateAdapter = true)
data class CrewDayAskedDto(
    @Json(name = "option_id") val optionId: String? = null,
    @Json(name = "add_on_ids") val addOnIds: List<String>? = null,
    val label: String? = null,
    val note: String? = null,
    val photos: List<CrewDayPhotoDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayAccessDto(
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayWorkDto(
    @Json(name = "received_text") val receivedText: String? = null,
    val summary: String? = null,
    val photos: List<CrewDayPhotoDto> = emptyList(),
    val proof: List<CrewDayProofDto> = emptyList(),
    @Json(name = "proof_note") val proofNote: String? = null,
)

/** How the crew offers to put a problem right: come back (`finish`), take money off (`lower_price`) or `explain`. */
@JsonClass(generateAdapter = true)
data class CrewDayOfferToSettleDto(
    val id: String = "",
    val kind: String = "",
    /** `open`, `accepted`, `declined`, `replaced`; to the crew also `checking` and `no_cover`: whether Pantopus has somebody on duty then. */
    val status: String = "",
    /** What is paid in the end, for a lower price. Zero is a real answer: nothing. */
    @Json(name = "total_cents") val totalCents: Int? = null,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    /** What is taken off, or comes back if it was paid. */
    @Json(name = "back_cents") val backCents: Int? = null,
    @Json(name = "visit_text") val visitText: String? = null,
    val note: String? = null,
    val photos: List<CrewDayPhotoDto> = emptyList(),
    @Json(name = "answer_by_text") val answerByText: String? = null,
    /** To the crew, with the right to see money. */
    @Json(name = "you_keep_cents") val youKeepCents: Int? = null,
    /** To the household: the sum and the card a yes pays with; null when the hold that stands can be taken. */
    val pay: CrewDayPayDto? = null,
    /** To the household, of an open offer only: what may be answered now. A lower price waits while a bank is silent. Null from an older server. */
    @Json(name = "can_accept") val canAccept: Boolean? = null,
    @Json(name = "can_decline") val canDecline: Boolean? = null,
) {
    val isOpen: Boolean get() = status == "open"

    val isChecking: Boolean get() = status == "checking"

    /** Somebody still has to answer it. */
    val waits: Boolean get() = isOpen || isChecking
}

/** A sum and a card the household says yes to: [text] stands beside the tap, and only then is the yes sent. */
@JsonClass(generateAdapter = true)
data class CrewDayPayDto(
    /** The tap it belongs to: `pay`, `looks_good` or `answer`; null on an offer, which has its own. */
    val with: String? = null,
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "card_last4") val cardLast4: String? = null,
    val button: String = "",
    val text: String = "",
) {
    fun yes() = CrewDayChargeOkDto(totalCents, cardLast4)
}

/** This person read this sum and this card. */
@JsonClass(generateAdapter = true)
data class CrewDayChargeOkDto(
    @Json(name = "total_cents") val totalCents: Int,
    @Json(name = "card_last4") val cardLast4: String?,
)

/** One of them: the same work at the same total. What stands here is what the home says yes to. */
@JsonClass(generateAdapter = true)
data class CrewDayInsteadDto(
    val code: String = "",
    val date: String = "",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_start") val windowStart: String = "",
    @Json(name = "window_end") val windowEnd: String = "",
    @Json(name = "window_text") val windowText: String = "",
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "price_text") val priceText: String? = null,
    val hold: String? = null,
    /** What becomes of the hold on its card. */
    @Json(name = "card_text") val cardText: String? = null,
    val text: String? = null,
    /** This day's own yes: what a tap on it agrees to, in the words of [cardText]. */
    val yes: CrewDayYesTermsDto? = null,
) {
    /** Nobody can agree to a day without its own yes, to the very sum and words that stand here. */
    val canMove: Boolean get() = yes != null && yes.isWhole && yes.totalCents == totalCents && yes.text == cardText
}

/** Another day by its code, with the [yes] that stood there; without one it is only put away. */
@JsonClass(generateAdapter = true)
data class CrewDayInsteadBody(
    val code: String,
    val yes: CrewDayYesBody? = null,
    /** This very tap, where the server takes its number. */
    @Json(name = "try_id") val tryId: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayPayBody(
    /** Left out: nothing is charged that the hold doesn't cover, and the payment waits. */
    @Json(name = "charge_ok") val chargeOk: CrewDayChargeOkDto? = null,
    /** This very tap's number, where the visit's `tries` takes one. */
    @Json(name = "try_id") val tryId: String? = null,
)

/** The word after the bank's own page. */
@JsonClass(generateAdapter = true)
data class CrewDayCheckBody(
    /** The code of the card that page was opened for: the server refuses the word where the visit waits for another one by now. */
    val shown: String? = null,
    /** This very tap's number, where the visit's `tries` takes one. */
    @Json(name = "try_id") val tryId: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayReturnDto(
    /** `booked` or `reported`. */
    val status: String = "",
    @Json(name = "visit_text") val visitText: String? = null,
    val note: String? = null,
    val photos: List<CrewDayPhotoDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayCaseLineDto(
    @Json(name = "at_text") val atText: String = "",
    val who: String = "",
    val text: String = "",
)

/** Whose turn a case is: [text] "Your answer", [byText] "by Sun, Jan 17 at 5 PM". */
@JsonClass(generateAdapter = true)
data class CrewDayCaseNextDto(
    val text: String = "",
    @Json(name = "by_text") val byText: String? = null,
)

/** What this reader may do about a problem now. */
@JsonClass(generateAdapter = true)
data class CrewDayCaseCanDto(
    val answer: Boolean = false,
    val help: Boolean = false,
    val appeal: Boolean = false,
    val propose: Boolean = false,
    @Json(name = "lower_price") val lowerPrice: Boolean = false,
    @Json(name = "finish_done") val finishDone: Boolean = false,
    /** Opened by mistake, and nothing was said yet: it can be taken back. */
    val withdraw: Boolean = false,
    /** Coming back to put it right; null from an older server. */
    val finish: Boolean? = null,
)

/** The days a crew may offer for coming back, and the hours it begins with. Null hours: those of the visit. */
@JsonClass(generateAdapter = true)
data class CrewDayReturnDaysDto(
    val first: String = "",
    /** The last one, included. */
    val until: String = "",
    @Json(name = "window_start") val windowStart: String? = null,
    @Json(name = "window_end") val windowEnd: String? = null,
    val text: String? = null,
    /** Each of them with its own hours; null for a day from before the pilot. */
    val dates: List<CrewDayReturnDayDto>? = null,
)

/** [atOnce] false: Pantopus is asked first whether somebody is on duty then. */
@JsonClass(generateAdapter = true)
data class CrewDayReturnDayDto(
    val date: String = "",
    @Json(name = "window_start") val windowStart: String = "",
    @Json(name = "window_end") val windowEnd: String = "",
    @Json(name = "hours_text") val hoursText: String? = null,
    @Json(name = "at_once") val atOnce: Boolean = true,
)

@JsonClass(generateAdapter = true)
data class CrewDayProblemDto(
    val status: String? = null,
    val kind: String = "",
    @Json(name = "kind_label") val kindLabel: String? = null,
    val note: String? = null,
    val photos: List<CrewDayPhotoDto> = emptyList(),
    /** How Pantopus support closed it; null while it is open. */
    @Json(name = "outcome_text") val outcomeText: String? = null,
    /** The crew's answer, as it was sent; a new one replaces it. */
    val offer: CrewDayOfferToSettleDto? = null,
    /** The agreed return visit. */
    @Json(name = "return") val comingBack: CrewDayReturnDto? = null,
    /** The case's number, as support finds it. */
    @Json(name = "case_no") val caseNo: String? = null,
    /** Whose turn it is; null once the case is closed. */
    val next: CrewDayCaseNextDto? = null,
    /** "Pantopus support" once it has the case; null while both sides settle it. */
    @Json(name = "owner_text") val ownerText: String? = null,
    val history: List<CrewDayCaseLineDto> = emptyList(),
    val can: CrewDayCaseCanDto = CrewDayCaseCanDto(),
    /** This reader's own side has asked for another look at the decision. Missing before that, and from an older server. */
    @Json(name = "my_appeal") val myAppeal: Boolean = false,
    /** One line on where the money stands. */
    @Json(name = "money_text") val moneyText: String? = null,
    /** The agreement before anything was taken off. */
    @Json(name = "original_total_cents") val originalTotalCents: Int? = null,
) {
    val isOpen: Boolean get() = status == "open"

    /** Opened with one press: nothing was said yet about what is wrong. */
    val isBare: Boolean get() = isOpen && note.isNullOrBlank()
}

@JsonClass(generateAdapter = true)
data class CrewDayKindDto(
    val key: String = "",
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayReceiptDto(
    @Json(name = "invoice_id") val invoiceId: String = "",
    /** Where this person reads it; null while the visit isn't in an account, and then there is no button. */
    val path: String? = null,
)

/** One payment's receipt; extra work and what was paid later have their own. */
@JsonClass(generateAdapter = true)
data class CrewDayOneReceiptDto(
    val label: String = "",
    @Json(name = "amount_cents") val amountCents: Int = 0,
    @Json(name = "invoice_id") val invoiceId: String = "",
    /** Its paper has the credit memos for what went back, too. */
    @Json(name = "credit_memos") val creditMemos: Boolean = false,
    /** Where this person reads it; null while the visit isn't in an account. */
    val path: String? = null,
)

/** When the home could be written to: [text] says around which day. */
@JsonClass(generateAdapter = true)
data class CrewDayReminderChoiceDto(
    val months: Int = 0,
    val label: String = "",
    val text: String? = null,
)

/** A word before the next season. [choices] has only those whose time is still ahead. */
@JsonClass(generateAdapter = true)
data class CrewDayReminderDto(
    val on: Boolean = false,
    val months: Int = 0,
    val choices: List<CrewDayReminderChoiceDto> = emptyList(),
    val text: String? = null,
)

/** Whether this crew may tell the home about its next days nearby. */
@JsonClass(generateAdapter = true)
data class CrewDayHearAgainDto(
    val on: Boolean = false,
    val title: String = "",
    val text: String? = null,
)

/** What would be kept with the home, and who reads it there (`GET /api/crew-days/visits/:id/home-save`). */
@JsonClass(generateAdapter = true)
data class CrewDayHomeSaveDto(
    @Json(name = "can_save") val canSave: Boolean = false,
    /** Why it can't be, in words; null: nothing to say. */
    val why: String? = null,
    /** "age": the profile has no date of birth yet. */
    @Json(name = "why_key") val whyKey: String? = null,
    val saved: Boolean = false,
    val entry: CrewDayHomeEntryDto? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "readers_text") val readersText: String? = null,
    /** Stands for who can read it and for the price, as they are shown here; null from an older server. */
    val shown: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayHomeEntryDto(
    val title: String = "",
    @Json(name = "date_text") val dateText: String? = null,
    val scope: String? = null,
    val crew: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayHomeSaveBody(
    @Json(name = "show_price") val showPrice: Boolean,
    /** What was on the screen: it is saved for these people, or not at all. */
    val shown: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayCalendarDto(
    val title: String = "",
    val location: String? = null,
    val notes: String? = null,
)

/** A household's own page (`GET /api/crew-days/visits/:id`). */
@JsonClass(generateAdapter = true)
data class CrewDayVisitDto(
    val credit: CrewDayCreditLineDto? = null,
    /** The same work without the street: beside a price that isn't accepted yet, or once this day is nothing any more. */
    @Json(name = "by_itself") val byItself: CrewDayByItselfDto? = null,
    val id: String = "",
    val status: String = "",
    val day: CrewDayOfferDto = CrewDayOfferDto(),
    val state: CrewDayStateDto = CrewDayStateDto(),
    val actions: List<CrewDayActionDto> = emptyList(),
    val visit: CrewDayVisitTimeDto = CrewDayVisitTimeDto(),
    val address: CrewDayAddressDto? = null,
    val request: CrewDayAskedDto? = null,
    /** While a price is worked out: whether the crew may read the address, and whether that can be chosen now. */
    @Json(name = "address_shared") val addressShared: Boolean = false,
    @Json(name = "can_share_address") val canShareAddress: Boolean = false,
    val quote: CrewDayTermsDto? = null,
    /** Joining on the day itself; null for any other visit. */
    @Json(name = "walk_up") val walkUp: CrewDayWalkUpDto? = null,
    val agreement: CrewDayTermsDto? = null,
    val extra: CrewDayExtraDto? = null,
    @Json(name = "extra_last") val extraLast: CrewDayExtraLastDto? = null,
    val proposal: CrewDayDatesDto? = null,
    val access: CrewDayAccessDto? = null,
    val steps: List<CrewDayStepDto>? = null,
    /** The crew stopped before finishing: until when the card hold lasts. Why stands in [state]. */
    val stop: CrewDayVisitStopDto? = null,
    @Json(name = "existing_damage") val existingDamage: CrewDayDamageDto? = null,
    @Json(name = "who_sees") val whoSees: List<CrewDayWhoSeesDto>? = null,
    val work: CrewDayWorkDto? = null,
    val problem: CrewDayProblemDto? = null,
    @Json(name = "problem_kinds") val problemKinds: List<CrewDayKindDto> = emptyList(),
    val receipt: CrewDayReceiptDto? = null,
    @Json(name = "remind_next_season") val remindNextSeason: Boolean = false,
    /** Null when there is none to choose, and from an older server, which only has [remindNextSeason]. */
    val reminder: CrewDayReminderDto? = null,
    /** Null while anything waits for the home, unless it is on. */
    @Json(name = "hear_again") val hearAgain: CrewDayHearAgainDto? = null,
    /** Every payment's; null from an older server, which only has the first one's. */
    val receipts: List<CrewDayOneReceiptDto>? = null,
    val thread: List<CrewDayThreadItemDto> = emptyList(),
    @Json(name = "can_message") val canMessage: Boolean = false,
    val calendar: CrewDayCalendarDto? = null,
    @Json(name = "paid_routes") val paidRoutes: CrewDayPaidRoutesDto? = null,
    /** What stands beside a tap that pays; null while the hold that stands can be taken. */
    val pay: CrewDayPayDto? = null,
    /** An earlier payment paid it, and the card given after that wasn't used. Null also where nobody can say. */
    @Json(name = "first_payment") val firstPayment: CrewDayFirstPaymentDto? = null,
    /** True only where it is certain that no payment of this visit is open. Anything else means: not known. */
    @Json(name = "no_payment_open") val noPaymentOpen: Boolean? = null,
    /** True only where the bank itself says that this very payment still waits for the home's approval. */
    @Json(name = "payment_needs_approval") val paymentNeedsApproval: Boolean? = null,
    /** True only where the bank itself says that this very payment has the home's approval and isn't taken yet. */
    @Json(name = "payment_approved") val paymentApproved: Boolean? = null,
    /** Only present on the signed-in payer's own read. */
    val bank: CrewDayDebitDto? = null,
    /** What was asked as a step of its own, the open ones first. */
    val asks: List<CrewDayAskDto> = emptyList(),
    /** Null while this visit can't ask to move. */
    @Json(name = "can_ask_date") val canAskDate: CrewDayCanAskDateDto? = null,
    /** Other days this crew has open that would take this very visit; none where that is off. */
    val instead: List<CrewDayInsteadDto> = emptyList(),
    /** What a tap agrees to at the bank, for each way that is offered now; null from an older server. */
    val yes: CrewDayYesWaysDto? = null,
    /** The taps that take a number, each by the last part of its address (`pay`, `looks-good`…); null from an older server. */
    val tries: List<String>? = null,
    @Json(name = "package") val pack: CrewDayPackageDto? = null,
) {
    /** The ones of [instead] this home can say yes to. */
    val otherDays: List<CrewDayInsteadDto> get() = instead.filter { it.canMove }
}

/** The payment that went through before another card was given. */
@JsonClass(generateAdapter = true)
data class CrewDayFirstPaymentDto(
    @Json(name = "card_brand") val cardBrand: String? = null,
    @Json(name = "card_last4") val cardLast4: String? = null,
    /** Shown as it is. */
    val text: String = "",
)

/** The ways that ask for such a yes. [card]: another card for this visit, or the same one confirmed. */
@JsonClass(generateAdapter = true)
data class CrewDayYesWaysDto(
    val card: CrewDayYesTermsDto? = null,
    /** Asking for another day, or, once the crew has agreed to one, the yes to exactly that. */
    val date: CrewDayYesTermsDto? = null,
    /** Picking one of the crew's dates: the terms of each, by its date. */
    @Json(name = "new_date") val newDate: Map<String, CrewDayYesTermsDto>? = null,
)

/** What one tap agrees to at the bank, as the server says it now. [shown] never goes back without [text] beside the button. */
@JsonClass(generateAdapter = true)
data class CrewDayYesTermsDto(
    val shown: String = "",
    @Json(name = "total_cents") val totalCents: Int = 0,
    val currency: String = "usd",
    val text: String = "",
) {
    val isWhole: Boolean get() = shown.isNotBlank() && text.isNotBlank()

    fun yes() = CrewDayYesBody(shown, totalCents)
}

/** A day a home names, and the part of it: `morning`, `afternoon` or `any`. */
@JsonClass(generateAdapter = true)
data class CrewDayAskedDateDto(
    val date: String = "",
    val part: String = "any",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "part_text") val partText: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayAskedOfferDto(
    val date: String = "",
    @Json(name = "window_start") val windowStart: String = "",
    @Json(name = "window_end") val windowEnd: String = "",
    val text: String = "",
)

/**
 * Something one side asked the other as a step of its own: one more photo or the address ([kind] `photo`, `address`), or
 * another day (`date`). The words and what may be done now come from the server.
 */
@JsonClass(generateAdapter = true)
data class CrewDayAskDto(
    val id: String = "",
    val kind: String = "",
    /** Who asked: `crew` or `household`. */
    val by: String = "",
    /** `open`, `offered`, `answered`, `refused`, `ended`, `taken_back`, or `moving`: agreed, and the bank isn't done with the old hold. */
    val state: String = "",
    val title: String = "",
    val text: String? = null,
    val note: String? = null,
    @Json(name = "ends_text") val endsText: String? = null,
    @Json(name = "answer_text") val answerText: String? = null,
    val actions: List<CrewDayActionDto> = emptyList(),
    val dates: List<CrewDayAskedDateDto> = emptyList(),
    @Json(name = "crew_note") val crewNote: String? = null,
    val offer: CrewDayAskedOfferDto? = null,
    /** The sum and the card a yes to another day holds again. */
    val card: CrewDayPayDto? = null,
    /** The card on file couldn't be held for that day: another one can be. */
    @Json(name = "needs_card") val needsCard: Boolean = false,
)

/** A home that reserved may ask for another day until [untilText]. */
@JsonClass(generateAdapter = true)
data class CrewDayCanAskDateDto(
    @Json(name = "until_text") val untilText: String = "",
    @Json(name = "first_date") val firstDate: String = "",
    @Json(name = "last_date") val lastDate: String = "",
    /** The days and hours visits run for now; null: any day. */
    @Json(name = "days_text") val daysText: String? = null,
    @Json(name = "hours_text") val hoursText: String? = null,
    @Json(name = "card_text") val cardText: String = "",
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "card_last4") val cardLast4: String? = null,
)

/** A visit in a list: Your Crew Days and Today. */
@JsonClass(generateAdapter = true)
data class CrewDayVisitCardDto(
    val id: String = "",
    val title: String = "",
    @Json(name = "crew_name") val crewName: String? = null,
    @Json(name = "visit_text") val visitText: String = "",
    val state: CrewDayStateDto = CrewDayStateDto(),
    val unread: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CrewDayRequestOfferDto(
    val code: String = "",
    val title: String? = null,
    /** This person's own visit on that day, once there is one. */
    @Json(name = "booking_id") val bookingId: String? = null,
)

/** What homes are asked for each kind of work, in the server's own words and order. A service it doesn't ask about has none. */
@JsonClass(generateAdapter = true)
data class CrewDayQuestionsResponse(
    val services: List<CrewDayServiceQuestionsDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayServiceQuestionsDto(
    val service: String = "",
    val questions: List<CrewDayQuestionDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayQuestionDto(
    val key: String = "",
    val ask: String = "",
    val options: List<CrewDayQuestionOptionDto> = emptyList(),
)

/** [value]: a word, a number or true/false, sent back as it came. */
@JsonClass(generateAdapter = true)
data class CrewDayQuestionOptionDto(
    val value: Any? = null,
    val label: String = "",
)

/** What this reader may do about a request now. */
@JsonClass(generateAdapter = true)
data class CrewDayRequestCanDto(
    @Json(name = "ask_others") val askOthers: Boolean = false,
    @Json(name = "still_right") val stillRight: Boolean = false,
    val renew: Boolean = false,
    @Json(name = "show_neighbors") val showNeighbors: Boolean = false,
    val withdraw: Boolean = false,
    val leave: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CrewDayCompareCanDto(
    val choose: Boolean = false,
    val recommend: Boolean = false,
    @Json(name = "change_mind") val changeMind: Boolean = false,
    @Json(name = "ask_again") val askAgain: Boolean = false,
    /** To say that this offer works for this home; only on a street where each home answers for itself. */
    val works: Boolean = false,
    /** To reserve it before the crew has said yes. */
    val reserve: Boolean = false,
)

/** One crew's offer for a request. Choosing it books nobody and opens nothing: the crew then checks its calendar. */
@JsonClass(generateAdapter = true)
data class CrewDayCompareOfferDto(
    val id: String = "",
    /** `pending`, `chosen` or `expired`. */
    val status: String = "",
    val crew: CrewDayCrewDto? = null,
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_text") val windowText: String = "",
    @Json(name = "needs_text") val needsText: String? = null,
    @Json(name = "price_options") val priceOptions: List<CrewDayOptionDto> = emptyList(),
    @Json(name = "add_ons") val addOns: List<CrewDayOptionDto> = emptyList(),
    @Json(name = "tax_included") val taxIncluded: Boolean = false,
    val included: List<String> = emptyList(),
    val excluded: List<String> = emptyList(),
    @Json(name = "outside_only") val outsideOnly: Boolean = false,
    @Json(name = "prep_note") val prepNote: String? = null,
    val note: String? = null,
    @Json(name = "rain_date") val rainDate: CrewDayRainDateDto? = null,
    @Json(name = "expires_text") val expiresText: String? = null,
    @Json(name = "confirm_by_text") val confirmByText: String? = null,
    @Json(name = "fits_my_home") val fitsMyHome: Boolean? = null,
    @Json(name = "recommended_text") val recommendedText: String? = null,
    @Json(name = "recommended_by_me") val recommendedByMe: Boolean = false,
    @Json(name = "choose_text") val chooseText: String? = null,
    @Json(name = "asked_again") val askedAgain: Boolean = false,
    val can: CrewDayCompareCanDto = CrewDayCompareCanDto(),
    /** Chosen, and only somebody on duty at Pantopus is missing: the crew's time to answer doesn't run yet. */
    @Json(name = "waits_for_pantopus") val waitsForPantopus: Boolean = false,
    /** What it costs this home, in the server's words. */
    @Json(name = "price_text") val priceText: String? = null,
    // Only on a street where each home answers for itself.
    @Json(name = "price_for_me") val priceForMe: CrewDayPriceForMeDto? = null,
    /** This home's own answer; null until it gave one. */
    val works: CrewDayWorksDto? = null,
    /** Its day, once each home can confirm there. */
    @Json(name = "open_day") val openDay: CrewDayRequestOfferDto? = null,
    /** False: this crew can't be booked yet, and [bookingText] says what a yes means then. */
    @Json(name = "booking_open") val bookingOpen: Boolean? = null,
    @Json(name = "booking_text") val bookingText: String? = null,
)

/** `GET /api/crew-days/requests/:id`; [role] `starter`, `joined` or `nearby`. */
@JsonClass(generateAdapter = true)
data class CrewDayRequestPageDto(
    val role: String = "starter",
    val request: CrewDayRequestDto = CrewDayRequestDto(),
    @Json(name = "paid_routes") val paidRoutes: CrewDayPaidRoutesDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayNearHomeDto(
    val id: String = "",
    val line: String = "",
    val joined: Boolean = false,
)

/** Work that homes near one of the person's want; how many only as the server's band ([homesText]). */
@JsonClass(generateAdapter = true)
data class CrewDayNearbyRequestDto(
    val id: String = "",
    @Json(name = "service_label") val serviceLabel: String = "",
    @Json(name = "area_text") val areaText: String = "",
    val title: String = "",
    val line: String? = null,
    @Json(name = "homes_text") val homesText: String? = null,
    val months: List<String> = emptyList(),
    val joined: Boolean = false,
    @Json(name = "joined_text") val joinedText: String? = null,
    @Json(name = "my_homes") val myHomes: List<CrewDayNearHomeDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CrewDayNearbyRequestsResponse(
    val requests: List<CrewDayNearbyRequestDto> = emptyList(),
)

/** The last crew that was chosen and said no, or didn't answer in time. */
@JsonClass(generateAdapter = true)
data class CrewDayLastNoDto(
    val text: String = "",
    /** The crew's own words. */
    val note: String? = null,
)

/** The first dates an offer sent now can name; they move with time. */
@JsonClass(generateAdapter = true)
data class CrewDayOfferFromDto(
    val conditional: String? = null,
    val guaranteed: String? = null,
)

/** A day someone asked for: their own ([statusText], [offer]), or as the crew it asked reads it ([months], [note], [center]). */
@JsonClass(generateAdapter = true)
data class CrewDayRequestDto(
    val id: String = "",
    val service: String = "",
    @Json(name = "service_label") val serviceLabel: String = "",
    @Json(name = "street_label") val streetLabel: String = "",
    val city: String = "",
    val state: String = "",
    val months: List<String> = emptyList(),
    val note: String? = null,
    val status: String = "",
    @Json(name = "status_text") val statusText: String? = null,
    @Json(name = "answer_note") val answerNote: String? = null,
    val crew: CrewDayCrewDto? = null,
    val offer: CrewDayRequestOfferDto? = null,
    val center: CrewDayPointDto? = null,
    val neighbors: Boolean = false,
    /** What this home answered, by the question's key, and `days`: `any`, `weekday` or `weekend`. */
    val fit: Map<String, Any?>? = null,
    @Json(name = "months_text") val monthsText: String? = null,
    /** "2+ homes": never an exact number, and null for one. */
    @Json(name = "homes_text") val homesText: String? = null,
    @Json(name = "ends_text") val endsText: String? = null,
    val joined: Boolean = false,
    val offers: List<CrewDayCompareOfferDto> = emptyList(),
    val steps: List<CrewDayStepDto>? = null,
    /** To a crew: its own offer for it, and whether it may make one. */
    @Json(name = "my_offer") val myOffer: CrewDayMyOfferDto? = null,
    @Json(name = "asked_again") val askedAgain: Boolean = false,
    @Json(name = "can_offer") val canOffer: Boolean = false,
    /** To a crew: what suits all its homes together ("Two stories, weekends suit them"). */
    @Json(name = "fit_text") val fitText: String? = null,
    @Json(name = "offer_from") val offerFrom: CrewDayOfferFromDto? = null,
    @Json(name = "last_no") val lastNo: CrewDayLastNoDto? = null,
    /** Null from an older server, whose requests have no page of their own. */
    val can: CrewDayRequestCanDto? = null,
    /** What else this home can do while no offer fits it, best first. */
    val alternatives: List<CrewDayOtherWayDto> = emptyList(),
    /** When it hears again, in the server's words; null: nothing is said about a time. */
    @Json(name = "next_word") val nextWord: CrewDayNextWordDto? = null,
    /** To a crew: it asked for any local crew, not this one by name. */
    @Json(name = "any_crew") val anyCrew: Boolean = false,
    /** To a crew: how far it is, and how many homes close by want the same. */
    val detail: String? = null,
    /** To a crew setting up a day for it: who hears, and what they said. */
    @Json(name = "setup_note") val setupNote: String? = null,
    /** Its running offers side by side; null with fewer than two, and from an older server. */
    val beside: CrewDayBesideDto? = null,
    /** Each home answers for itself; null where one home chooses for its street. */
    val pool: CrewDayPoolDto? = null,
    /** The same, to a crew that may not offer there yet. */
    val pooled: Boolean = false,
    /** What this home reserved there before a crew said yes. */
    val reservation: CrewDayReservationLineDto? = null,
    /** Why each running offer fits this home, and orders it may choose; null with fewer than two, and while it is off. */
    @Json(name = "fit_order") val fitOrder: CrewDayFitDto? = null,
) {
    val where: String get() = if (cityOnly) "in $city" else "on $streetLabel"

    val whereInCity: String get() = if (cityOnly) where else "$where, $city"
}

/** A request without its street has the city in that place. Outside the class: what makes the JSON code takes no private property in it. */
private val CrewDayRequestDto.cityOnly: Boolean get() = streetLabel.isBlank() || streetLabel.equals(city, ignoreCase = true)

/** [text] stands under every order: no crew can pay for a place, and Pantopus recommends none. */
@JsonClass(generateAdapter = true)
data class CrewDayFitDto(
    val reasons: List<CrewDayFitReasonDto> = emptyList(),
    val orders: List<CrewDayFitChoiceDto> = emptyList(),
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayFitReasonDto(
    @Json(name = "offer_id") val offerId: String,
    /** Null: nothing to say about this one. */
    val text: String? = null,
)

/** One order: [ids] are the running offers in it, [text] says how it was made. */
@JsonClass(generateAdapter = true)
data class CrewDayFitChoiceDto(
    val key: String,
    val label: String,
    val text: String = "",
    val ids: List<String> = emptyList(),
)

/** [key]: `day` opens the invitation [code]; `months`, `neighbors` and `ask_others` change the request. Others are left out. */
@JsonClass(generateAdapter = true)
data class CrewDayOtherWayDto(
    val key: String = "",
    val title: String = "",
    val text: String = "",
    val code: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayNextWordDto(
    val text: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayPointDto(
    val latitude: Double = 0.0,
    val longitude: Double = 0.0,
)

/** `GET /api/crew-days/mine`. */
@JsonClass(generateAdapter = true)
data class MyCrewDaysResponse(
    val upcoming: List<CrewDayVisitCardDto> = emptyList(),
    val past: List<CrewDayVisitCardDto> = emptyList(),
    val requests: List<CrewDayRequestDto> = emptyList(),
    val nearby: List<CrewDayOfferDto> = emptyList(),
    @Json(name = "joined_requests") val joinedRequests: List<CrewDayRequestDto> = emptyList(),
    @Json(name = "nearby_requests") val nearbyRequests: List<CrewDayNearbyRequestDto> = emptyList(),
)

/** `GET /api/crew-days/today`: visits that need the person or are close, else a day coming to their street. */
@JsonClass(generateAdapter = true)
data class CrewDaysTodayResponse(
    val visits: List<CrewDayVisitCardDto> = emptyList(),
    val nearby: List<CrewDayOfferDto> = emptyList(),
)

/** An open day on its crew's page (`GET /api/crew-days/public/business/:id`). */
@JsonClass(generateAdapter = true)
data class CrewDayPublicDto(
    val code: String = "",
    val title: String = "",
    val city: String = "",
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "price_from") val priceFrom: CrewDayOptionDto? = null,
    /** It isn't shown longer than that, and read anew. Null from an older server. */
    val until: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayPublicResponse(
    val days: List<CrewDayPublicDto> = emptyList(),
)

/** `POST /api/crew-days/public/:code/quote`: what a home would pay; null [priceCents]: the crew prices it. */
@JsonClass(generateAdapter = true)
data class CrewDayQuoteResponse(
    @Json(name = "in_area") val inArea: Boolean = false,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "tax_cents") val tax: Int? = null,
    /** With the tax on top nobody has looked up the address yet: [priceCents] is an estimate. */
    @Json(name = "price_convention") val priceConvention: String? = null,
    val message: String? = null,
    /** Where the home answered questions: what that comes to. */
    val fit: CrewDayPackageFitDto? = null,
) {
    val taxCents: Int get() = tax ?: 0
    val taxAdded: Boolean get() = priceConvention == TAX_ADDED
}

/** Every household step answers its page; with [approve] when the bank wants the household to approve the payment itself. */
@JsonClass(generateAdapter = true)
data class CrewDayVisitResponse(
    val booking: CrewDayVisitDto? = null,
    val approve: CrewDayApproveDto? = null,
    /** What became of the tap with a number that this answers. */
    @Json(name = "try") val tried: CrewDayTryDto? = null,
)

/** One tap by its number. A card change needs a recognized final outcome and both flags. */
@JsonClass(generateAdapter = true)
data class CrewDayTryDto(
    val id: String = "",
    val outcome: String = "",
    /** That tap is over. Else nobody can say yet what became of it. */
    val known: Boolean = false,
    /** Whether a new tap may be offered. Null means the answer omitted this decision. */
    val again: Boolean? = null,
    val text: String? = null,
    /**
     * True, and sent only then: the tap hasn't ended, but its bank has said that nothing was taken for it. The crew's offer may be accepted
     * meanwhile, in the place of that tap.
     */
    @Json(name = "bank_answered") val bankAnswered: Boolean? = null,
)

/** The payment the household's bank wants it to approve. */
@JsonClass(generateAdapter = true)
data class CrewDayApproveDto(
    @Json(name = "client_secret") val clientSecret: String = "",
    @Json(name = "payment_method_id") val paymentMethodId: String = "",
    @Json(name = "publishable_key") val publishableKey: String? = null,
)

/** An existing choice can still be serviced when new bank choices are unavailable. */
@JsonClass(generateAdapter = true)
data class CrewDayDebitDto(
    val state: String = "",
    val text: String = "",
    val account: String? = null,
    @Json(name = "can_change") val canChange: Boolean = false,
    val shown: String? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
)

@JsonClass(generateAdapter = true)
class CrewDayDebitSetupDto(
    @Json(name = "setup_intent_id") val setupIntentId: String,
    @Json(name = "client_secret") val clientSecret: String,
    @Json(name = "publishable_key") val publishableKey: String? = null,
    val text: String,
    val shown: String,
    @Json(name = "total_cents") val totalCents: Int,
)

/** Both choices echo the exact amount and terms. Only saving a new bank supplies a setup. */
@JsonClass(generateAdapter = true)
class CrewDayDebitBody(
    val shown: String,
    @Json(name = "total_cents") val totalCents: Int,
    @Json(name = "setup_intent_id") val setupIntentId: String? = null,
) {
    init {
        require(shown.isNotBlank() && totalCents > 0)
    }
}

@JsonClass(generateAdapter = true)
data class CrewDayCardDeviceBody(
    val device: Map<String, String>? = null,
    /** With the tax on top: the price that was read. Without it the server opens no card form. */
    @Json(name = "package_revision") val packageRevision: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayPayWithDto(
    val use: String? = null,
    val wallets: List<String> = emptyList(),
    val text: String? = null,
)

/** `POST /api/crew-days/visits/:id/card-setup`: what the card sheet opens with. */
@JsonClass(generateAdapter = true)
data class CrewDayCardSetupDto(
    @Json(name = "pay_with") val payWith: CrewDayPayWithDto? = null,
    @Json(name = "setup_intent_id") val setupIntentId: String = "",
    @Json(name = "client_secret") val clientSecret: String = "",
    @Json(name = "customer_id") val customerId: String? = null,
    @Json(name = "ephemeral_key") val ephemeralKey: String? = null,
    @Json(name = "publishable_key") val publishableKey: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayUploadResponse(
    val path: String = "",
)

// ── What the household sends ──

/** Which home, for a price: one of the person's own ([homeId]), or a point and its address. */
@JsonClass(generateAdapter = true)
data class CrewDayQuoteBody(
    @Json(name = "home_id") val homeId: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    @Json(name = "address_line") val addressLine: String? = null,
    @Json(name = "option_id") val optionId: String? = null,
    @Json(name = "add_on_ids") val addOnIds: List<String>,
    /** Answers to the crew's questions, instead of [optionId]; sent by hand, since "Not sure" is an explicit null. */
    @Transient val answers: Map<String, Any?>? = null,
)

/** A question ([message]), or a home's details for a price. [clientRequestId] only starts a visit, once for one tap. */
@JsonClass(generateAdapter = true)
data class CrewDayDetailsBody(
    @Json(name = "client_request_id") val clientRequestId: String? = null,
    val message: String? = null,
    @Json(name = "home_id") val homeId: String? = null,
    val address: CrewDayAddressDto? = null,
    @Json(name = "option_id") val optionId: String? = null,
    @Json(name = "add_on_ids") val addOnIds: List<String>? = null,
    val note: String? = null,
    @Json(name = "share_address") val shareAddress: Boolean? = null,
    /** From where the person came to this day ([CrewDayVia]); left out when that isn't known. */
    val via: String? = null,
    /** As [CrewDayQuoteBody.answers]. */
    @Transient val answers: Map<String, Any?>? = null,
)

/** The ways to a day that the server knows. `crew` is the crew's own link. No page says anything about it. */
object CrewDayVia {
    const val CREW = "crew"
    const val NEARBY = "nearby"
    const val REQUEST = "request"
    const val INVITE = "invite"

    /** A home that shared the day with another. */
    const val NEIGHBOR = "neighbor"
    const val SEARCH = "search"

    private val ALL = setOf(CREW, NEIGHBOR, NEARBY, REQUEST, INVITE, SEARCH)

    private const val MARK = "via"

    /** [said] when it is one of them. */
    fun known(said: String?): String? = said?.takeIf { it in ALL }

    /** Who passed a link on, by its [query]. Marks that contradict each other say nothing, also one without a value. */
    fun inLink(query: String): String? =
        known(query.split('&').filter { it.substringBefore('=') == MARK }.map { it.substringAfter('=', "") }.distinct().singleOrNull())
}

@JsonClass(generateAdapter = true)
data class CrewDayShareAddressBody(
    val on: Boolean,
)

@JsonClass(generateAdapter = true)
data class CrewDayTextBody(
    val text: String,
    /** The press it belongs to: the same one again, after a lost answer, reaches nobody twice. Null from where nothing is numbered. */
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

/** Reserving for exactly the total that was shown, or ([quoteNo] null) another card for the visit. */
@JsonClass(generateAdapter = true)
data class CrewDayCardBody(
    @Json(name = "setup_intent_id") val setupIntentId: String,
    @Json(name = "quote_no") val quoteNo: Int? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    val consent: Boolean? = null,
    @Json(name = "may_arrange") val mayArrange: Boolean? = null,
    /** With another card: left out only where the visit has no terms, as from an older server. */
    val yes: CrewDayYesBody? = null,
    /** This very tap's number, where the visit's `tries` takes one. */
    @Json(name = "try_id") val tryId: String? = null,
    @Json(name = "package_revision") val packageRevision: String? = null,
)

/** The yes itself, to exactly the terms that stood beside the button. */
@JsonClass(generateAdapter = true)
data class CrewDayYesBody(
    val shown: String,
    @Json(name = "total_cents") val totalCents: Int,
)

@JsonClass(generateAdapter = true)
data class CrewDayNoteBody(
    val note: String,
)

@JsonClass(generateAdapter = true)
data class CrewDayDeclineBody(
    val note: String,
    @Json(name = "business_id") val businessId: String,
)

@JsonClass(generateAdapter = true)
data class CrewDayNewDateBody(
    @Json(name = "proposal_id") val proposalId: String,
    /** One of the dates, or `cancel`. */
    val choice: String,
    /** With a date: left out only where the visit has no terms, as from an older server. */
    val yes: CrewDayYesBody? = null,
    /** This very tap's number, where the visit's `tries` takes one. */
    @Json(name = "try_id") val tryId: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayExtraAnswerBody(
    val id: String,
    val approve: Boolean,
    @Json(name = "total_cents") val totalCents: Int,
    /** Another card, for the extra alone. */
    @Json(name = "setup_intent_id") val setupIntentId: String? = null,
    /** This very tap's number, where the visit's `tries` takes one. */
    @Json(name = "try_id") val tryId: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayReportBody(
    /** Without a kind and a note the case only opens, which pauses the money; what is wrong can follow. */
    val kind: String? = null,
    val note: String? = null,
    @Json(name = "photo_paths") val photoPaths: List<String>? = null,
)

/** The household's answer to an offer; [answer] `accept`, `decline` or `help`. */
@JsonClass(generateAdapter = true)
data class CrewDaySettleBody(
    val answer: String,
    @Json(name = "offer_id") val offerId: String? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    @Json(name = "charge_ok") val chargeOk: CrewDayChargeOkDto? = null,
    /** This very tap's number, where the visit's `tries` takes one. */
    @Json(name = "try_id") val tryId: String? = null,
)

/** `photo` with the whole list, `share`, `yes` with the card as it was shown, or `no`. */
@JsonClass(generateAdapter = true)
data class CrewDayAskAnswerBody(
    val id: String,
    val answer: String,
    @Json(name = "photo_paths") val photoPaths: List<String>? = null,
    @Json(name = "card_ok") val cardOk: CrewDayChargeOkDto? = null,
    /** With a yes that holds a card; [cardOk] is the same for a server from before it. */
    val yes: CrewDayYesBody? = null,
    /** This very tap's number, where the visit's `tries` takes one. */
    @Json(name = "try_id") val tryId: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayAskIdBody(
    val id: String,
)

@JsonClass(generateAdapter = true)
data class CrewDayNamedDateBody(
    val date: String,
    val part: String,
)

/** One to three days a home names. [cardOk]: only with the sentence about its card on screen. */
@JsonClass(generateAdapter = true)
data class CrewDayAskDateBody(
    val dates: List<CrewDayNamedDateBody>,
    val note: String?,
    @Json(name = "card_ok") val cardOk: CrewDayChargeOkDto?,
    val yes: CrewDayYesBody? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayPhotosBody(
    @Json(name = "photo_paths") val photoPaths: List<String>,
)

@JsonClass(generateAdapter = true)
data class CrewDayReminderBody(
    val on: Boolean,
    val months: Int? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayHearAgainBody(
    val on: Boolean,
)

@JsonClass(generateAdapter = true)
data class CrewDayRemindBody(
    @Json(name = "remind_next_season") val remindNextSeason: Boolean,
)

@JsonClass(generateAdapter = true)
data class CrewDayRecommendBody(
    val on: Boolean,
)
