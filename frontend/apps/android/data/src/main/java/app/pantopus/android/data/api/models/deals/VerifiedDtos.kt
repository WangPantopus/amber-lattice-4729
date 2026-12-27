@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** What stands between somebody and "Handle everything", in the server's words. [needs] is there for `NOT_VERIFIED` only. */
@JsonClass(generateAdapter = true)
data class DealBlockedDto(
    val code: String = "",
    val line: String = "",
    val needs: List<VerifyNeedDto> = emptyList(),
) {
    override fun toString(): String = "DealBlocked($code)"
}

/** A verified home, or a verified identity: always both, also the one that is done. */
@JsonClass(generateAdapter = true)
data class VerifyNeedDto(
    /** [HOME] or [IDENTITY]. */
    val kind: String = "",
    val title: String = "",
    /** [DONE], [CHECKING], or anything else for not yet. */
    val state: String = "",
    /** "Verified", "Being checked", "Not verified yet" */
    val mark: String = "",
    val line: String? = null,
    /** The next step; at most one of the two has one. */
    val button: VerifyButtonDto? = null,
) {
    override fun toString(): String = "VerifyNeed($kind, $state)"

    companion object {
        const val HOME = "home"
        const val IDENTITY = "identity"
        const val DONE = "done"
        const val CHECKING = "checking"
    }
}

@JsonClass(generateAdapter = true)
data class VerifyButtonDto(
    val label: String = "",
    val action: String = "",
    @Json(name = "home_id") val homeId: String? = null,
) {
    override fun toString(): String = "VerifyButton($action)"

    companion object {
        const val ADD_HOME = "add_home"
        const val VERIFY_HOME = "verify_home"
        const val VERIFY_IDENTITY = "verify_identity"
        const val EDIT_NAME = "edit_name"
    }
}

/** `POST /api/identity-check`. [back]: where the notice about it leads once it is decided. */
@JsonClass(generateAdapter = true)
data class IdentityCheckBody(
    val platform: String = "android",
    val back: Map<String, String>? = null,
)

/** [verificationUrl]: Stripe's page, fresh each time and never kept; null when it is done or being looked at. */
@JsonClass(generateAdapter = true)
data class IdentityCheckStartDto(
    val state: String = "",
    @Json(name = "verification_url") val verificationUrl: String? = null,
) {
    override fun toString(): String = "IdentityCheckStart($state)"
}

/** `GET /api/identity-check`: the row "Your identity" as it stands at Stripe now. */
@JsonClass(generateAdapter = true)
data class IdentityCheckDto(
    val need: VerifyNeedDto = VerifyNeedDto(),
)
