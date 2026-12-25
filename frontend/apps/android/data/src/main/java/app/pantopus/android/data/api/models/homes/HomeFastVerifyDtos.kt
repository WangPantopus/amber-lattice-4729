package app.pantopus.android.data.api.models.homes

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * `GET /api/homes/:id/verify-options` (FASTVERIFY SPEC section 4): where this person stands at this Home and which
 * ways to verify it the server offers them now. The route answers 404 `FAST_CHECK_OFF` while `home_fast_verify` is
 * off, and the apps then keep today's verify sheet. Strings stay strings, so a new level, way or reason never fails
 * the decode; the app draws only what it knows.
 */
@JsonClass(generateAdapter = true)
data class HomeVerifyOptions(
    @Json(name = "home_id") val homeId: String,
    /** `none`, `added` (a claimed home), `fast` (a standing fast check) or `proven` (mail, document, landlord, review). */
    val level: String,
    /** The standing fast check, when [level] is `fast`. */
    val fast: HomeFastCheck? = null,
    /** In the order the apps draw them: phone, location, document, mail, landlord. */
    val options: List<HomeVerifyOption> = emptyList(),
    /** Add Home in two steps (`home_short_add`). */
    @Json(name = "short_add_home") val shortAddHome: Boolean = false,
    /** The postcard's QR picture and "This wasn't me" (`home_postcard_scan`). */
    @Json(name = "postcard_scan") val postcardScan: Boolean = false,
    /** How a proven (or fast) person was verified: mail, document, landlord, phone, location or bill. Null from servers without it. */
    @Json(name = "verified_by") val verifiedBy: String? = null,
    /** When that verification happened (ISO 8601). Null from servers without it. */
    @Json(name = "verified_at") val verifiedAt: String? = null,
    /** 2 while confirming a home without documents (VERIFY2, `home_verify_v2`) is on for this person; else absent. */
    val version: Int? = null,
    /** The main button's check: the id of the first way open now (phone, id, location, document), or null. */
    val primary: String? = null,
    /** The checks that have passed and still stand. */
    val evidence: List<HomeVerifyEvidence> = emptyList(),
    /** A location match that waits for its second reading, at night. */
    @Json(name = "night_check") val nightCheck: HomeNightCheck? = null,
    /** The county recorded a sale after this person was verified: do they still live here? */
    @Json(name = "sale_question") val saleQuestion: HomeSaleQuestion? = null,
    /** Where the person's ownership check stands; null unless they say they own the home. */
    val owner: HomeOwnerCheck? = null,
) {
    /** The new screens (VERIFY2) are drawn only for this answer; with any other, the app is what it was. */
    val confirmsWithoutDocuments: Boolean get() = version == VERSION_WITHOUT_DOCUMENTS

    /** The option with this id when the server offers it now. */
    fun available(id: String): HomeVerifyOption? = options.firstOrNull { it.id == id && it.available }

    /** The option with this id, offered or not. */
    fun option(id: String): HomeVerifyOption? = options.firstOrNull { it.id == id }

    val isFast: Boolean get() = level == LEVEL_FAST

    val isProven: Boolean get() = level == LEVEL_PROVEN

    companion object {
        const val LEVEL_FAST = "fast"
        const val LEVEL_PROVEN = "proven"
        const val LEVEL_ADDED = "added"

        /** The version this build asks for (`?v=2`) and the only one the new screens are drawn for. */
        const val VERSION_WITHOUT_DOCUMENTS = 2
    }
}

/** A check that passed and still stands: `phone`, `id`, `location` or `document`, and when (ISO 8601). */
@JsonClass(generateAdapter = true)
data class HomeVerifyEvidence(
    val kind: String,
    val at: String? = null,
)

/** A location match waits for a reading between [fromHour] and [toHour] in the home's [timeZone], by [dueAt]. */
@JsonClass(generateAdapter = true)
data class HomeNightCheck(
    @Json(name = "due_at") val dueAt: String? = null,
    @Json(name = "from_hour") val fromHour: Int = DEFAULT_FROM_HOUR,
    @Json(name = "to_hour") val toHour: Int = DEFAULT_TO_HOUR,
    @Json(name = "time_zone") val timeZone: String? = null,
) {
    private companion object {
        const val DEFAULT_FROM_HOUR = 21
        const val DEFAULT_TO_HOUR = 6
    }
}

/** The recorded sale's day (`YYYY-MM-DD`) and when the question ends (ISO 8601). */
@JsonClass(generateAdapter = true)
data class HomeSaleQuestion(
    @Json(name = "sale_date") val saleDate: String,
    @Json(name = "answer_by") val answerBy: String? = null,
    /** `still_here` when that was the answer and a check still has to pass; servers that don't say leave it out. */
    val answer: String? = null,
) {
    val waitsForCheck: Boolean get() = answer == "still_here"
}

/**
 * An owner's check by ID and the county record: `can_start`, `id_needed`, `id_processing`, `checking_title`, `waiting`,
 * `person_review` or `confirmed`. [title] is `matched`, `no_match` or `unavailable`; never whose name the record has.
 */
@JsonClass(generateAdapter = true)
data class HomeOwnerCheck(
    @Json(name = "claim_id") val claimId: String? = null,
    val state: String,
    @Json(name = "id_check_available") val idCheckAvailable: Boolean = false,
    /** `waiting` only: when the owner's tools open (ISO 8601). */
    @Json(name = "opens_at") val opensAt: String? = null,
    val title: String? = null,
    /** `waiting` only: other people at the home were told. Absent from servers that don't say. */
    @Json(name = "people_told") val peopleTold: Boolean? = null,
    /** `person_review` only: nobody can decide before a document is in. */
    @Json(name = "needs_document") val needsDocument: Boolean = false,
)

/** A standing fast check: `phone`, `id`, `location` or `document`, and its dates (ISO 8601). */
@JsonClass(generateAdapter = true)
data class HomeFastCheck(
    val kind: String,
    val at: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "recheck_due_at") val recheckDueAt: String? = null,
)

/**
 * One way to verify: `phone`, `id`, `location`, `document`, `mail` or `landlord`. [reason] says why it isn't offered:
 * `OFF`, `NEEDS_CLAIM`, `ONE_HOME`, `LIMIT`, `APP_ONLY`, `IN_REVIEW` or `UNAVAILABLE`.
 */
@JsonClass(generateAdapter = true)
data class HomeVerifyOption(
    val id: String,
    val available: Boolean,
    val reason: String? = null,
    /** `document` only: true when the photo is read at once (the Bill check), false for today's review-only upload. */
    val fast: Boolean? = null,
)

/** `POST /api/public/postcard-report` body ("This wasn't me" for a scanned card, FASTVERIFY). */
@JsonClass(generateAdapter = true)
data class PostcardReportRequest(
    @Json(name = "home_id") val homeId: String,
    val code: String,
)

/** The report's answer: always `{ recorded: true }`, whatever the input, so it says nothing about the home or code. */
@JsonClass(generateAdapter = true)
data class PostcardReportResponse(
    val recorded: Boolean = false,
)

/** `POST /api/homes/:id/fast-check/phone/start`: text a code to [phone]; the records are asked for the account's name or the one given. */
@JsonClass(generateAdapter = true)
data class PhoneCheckStartRequest(
    val phone: String,
    @Json(name = "account_first_name") val accountFirstName: String? = null,
    @Json(name = "account_last_name") val accountLastName: String? = null,
) {
    /** Never prints the number or the names. */
    override fun toString(): String = "PhoneCheckStartRequest(hidden)"
}

/** The code went out; [resendAfterS] seconds until another may be sent. */
@JsonClass(generateAdapter = true)
data class PhoneCheckStartResponse(
    val sent: Boolean = false,
    @Json(name = "resend_after_s") val resendAfterS: Int? = null,
)

/** `POST /api/homes/:id/fast-check/phone/verify`: the texted [code] for [phone]. */
@JsonClass(generateAdapter = true)
data class PhoneCheckVerifyRequest(
    val phone: String,
    val code: String,
    @Json(name = "account_first_name") val accountFirstName: String? = null,
    @Json(name = "account_last_name") val accountLastName: String? = null,
) {
    /** Never prints the number or the code. */
    override fun toString(): String = "PhoneCheckVerifyRequest(hidden)"
}

/** `verified`, `no_match` or `wrong_code`, the person's level after it, and the code tries left. */
@JsonClass(generateAdapter = true)
data class PhoneCheckVerifyResponse(
    val result: String,
    val level: String? = null,
    @Json(name = "tries_left") val triesLeft: Int? = null,
)

/** `POST /api/homes/:id/fast-check/location/challenge`: a signed, two-minute value the reading's proof binds. */
@JsonClass(generateAdapter = true)
data class LocationChallengeResponse(
    val challenge: String,
    @Json(name = "expires_at") val expiresAt: String? = null,
)

/**
 * The device proof: on Android `{ type: 'play_integrity', token, reading }`, a Play Integrity token whose nonce is
 * base64url(SHA-256(challenge + reading)) and the exact reading text it binds.
 */
@JsonClass(generateAdapter = true)
data class LocationProofDto(
    val type: String,
    val token: String,
    val reading: String,
) {
    override fun toString(): String = "LocationProofDto(hidden)"
}

/** `POST /api/homes/:id/fast-check/location`: one reading. Never kept by the app. */
@JsonClass(generateAdapter = true)
data class LocationCheckRequest(
    val challenge: String,
    val latitude: Double,
    val longitude: Double,
    @Json(name = "accuracy_m") val accuracyM: Double,
    val mocked: Boolean,
    val platform: String,
    val proof: LocationProofDto?,
) {
    /** Never prints where the phone was. */
    override fun toString(): String = "LocationCheckRequest(hidden)"
}

/** `verified`, `confirmed`, `no_match`, `too_rough` or `not_counted`; the level after it; when it is checked again. */
@JsonClass(generateAdapter = true)
data class LocationCheckResponse(
    val result: String,
    val level: String? = null,
    @Json(name = "recheck_due_at") val recheckDueAt: String? = null,
)

/** Body for `POST /api/homes/:id/fast-check/id/start`: the platform picks where Stripe sends the person back. */
@JsonClass(generateAdapter = true)
data class IdCheckStartRequest(
    val platform: String = "android",
)

/** Stripe's single-use page for the ID and selfie. */
@JsonClass(generateAdapter = true)
data class IdCheckStartResponse(
    @Json(name = "verification_url") val verificationUrl: String? = null,
)

/** `GET /api/homes/:id/fast-check/id`: `none`, `started`, `processing`, `try_again`, `verified` or `no_match`. */
@JsonClass(generateAdapter = true)
data class IdCheckResponse(
    val state: String,
    val level: String? = null,
)

/** `GET …/owner-notice`: `waiting`, `objected` or `closed`, and when the owner's tools open (ISO 8601). */
@JsonClass(generateAdapter = true)
data class OwnerNoticeResponse(
    val state: String,
    @Json(name = "opens_at") val opensAt: String? = null,
)

/** `POST …/objection`: `not_the_owner`, `dont_know` or `other`, with a note of up to 500 characters. */
@JsonClass(generateAdapter = true)
data class OwnerObjectionRequest(
    val reason: String,
    val note: String? = null,
) {
    /** Never prints what the person wrote. */
    override fun toString(): String = "OwnerObjectionRequest(hidden)"
}

/** The objection was taken; asking again answers the same. */
@JsonClass(generateAdapter = true)
data class OwnerObjectionResponse(
    val received: Boolean = false,
)

/** `POST /api/homes/:id/sale-answer`: `still_here` or `moved_out`. */
@JsonClass(generateAdapter = true)
data class SaleAnswerRequest(
    val answer: String,
)

/** After `still_here`: the level and whether a check must pass to keep it. After `moved_out`: [leave]. */
@JsonClass(generateAdapter = true)
data class SaleAnswerResponse(
    val level: String? = null,
    @Json(name = "needs_check") val needsCheck: Boolean = false,
    val leave: Boolean = false,
)
