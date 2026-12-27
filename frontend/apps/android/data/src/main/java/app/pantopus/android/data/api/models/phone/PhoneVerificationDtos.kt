package app.pantopus.android.data.api.models.phone

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Wave 1: proving the account's own mobile number (`backend/routes/userPhone.js`). A number, and its code, are never
// logged: the classes that carry one say nothing about it when printed.

/** How the code gets to the person. */
object PhoneChannel {
    const val SMS = "sms"
    const val CALL = "call"
}

/** Body of `POST /api/users/me/phone/start`. */
@JsonClass(generateAdapter = true)
data class PhoneStartRequest(
    /** `+13605550123`. */
    val phone: String,
    val channel: String = PhoneChannel.SMS,
) {
    override fun toString(): String = "PhoneStartRequest(channel=$channel)"
}

@JsonClass(generateAdapter = true)
data class PhoneStartResponse(
    val sent: Boolean? = null,
    /** "+1 (***) ***-0123". */
    @Json(name = "masked_phone") val maskedPhone: String? = null,
    @Json(name = "expires_in_seconds") val expiresInSeconds: Int? = null,
)

/** Body of `POST /api/users/me/phone/verify`. */
@JsonClass(generateAdapter = true)
data class PhoneVerifyRequest(
    val phone: String,
    val code: String,
) {
    override fun toString(): String = "PhoneVerifyRequest(hidden)"
}

@JsonClass(generateAdapter = true)
data class PhoneVerifyResponse(
    val verified: Boolean? = null,
    @Json(name = "phone_verified_at") val phoneVerifiedAt: String? = null,
    @Json(name = "masked_phone") val maskedPhone: String? = null,
)

/** `GET /api/users/profile`, read only for what it says about the account's number. */
@JsonClass(generateAdapter = true)
data class PhoneAccountResponse(
    val user: Map<String, Any?> = emptyMap(),
) {
    override fun toString(): String = "PhoneAccountResponse(hidden)"
}
