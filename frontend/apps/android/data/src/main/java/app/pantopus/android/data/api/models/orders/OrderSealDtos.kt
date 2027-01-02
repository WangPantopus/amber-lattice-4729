package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * At a shop that seals what it brings: the photo of what was packed, the number of its seal, how that was at the door, and what the customer
 * reported missing. The words are the server's, and it draws no conclusion from them; nor does the app.
 */

/** `delivery.seal`: the shop's own while it is on, the buyer's once it is delivered. */
@JsonClass(generateAdapter = true)
data class OrderSealDto(
    val number: String,
    val at: String? = null,
    /** False once something was left out since: it is sealed again before it leaves. */
    val stands: Boolean = true,
    @Json(name = "has_photo") val hasPhoto: Boolean = false,
    /** Whoever brings it has to say how the seal is. */
    @Json(name = "check") val isToCheck: Boolean = false,
    /** "The seal was unbroken". */
    @Json(name = "said_text") val saidText: String? = null,
)

/** `GET …/delivery-seal`: with the photo, by a link that ends after ten minutes, and for the shop what was reported missing. */
@JsonClass(generateAdapter = true)
data class SealPhotoDto(
    val number: String,
    val at: String? = null,
    @Json(name = "said_text") val saidText: String? = null,
    @Json(name = "photo_url") val photoUrl: String? = null,
    @Json(name = "sealed_by") val sealedBy: String? = null,
    val report: MissingReportDto? = null,
    /** How often, for whoever may manage the shop's money. */
    val counts: MissingCountsDto? = null,
) {
    override fun toString(): String = "SealPhotoDto(hidden)"
}

/** What the customer reported missing. */
@JsonClass(generateAdapter = true)
data class MissingReportDto(
    val items: List<LeftOutItemDto>? = null,
    val words: String? = null,
    val at: String? = null,
    /** They ask for the money back; else they only told the shop. */
    @Json(name = "asks_money") val asksMoney: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class MissingCountsDto(
    val by: MissingCountDto? = null,
    val customer: MissingCountDto? = null,
    val note: String? = null,
) {
    /** The server's sentences, as they are. */
    val lines: List<String> get() = listOfNotNull(by?.text, customer?.text, note)
}

@JsonClass(generateAdapter = true)
data class MissingCountDto(
    val text: String? = null,
)
