@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.JsonClass

/*
 * What every answer about a deal has beside it (docs/product/deal-agent/18-badge-contract.md and 19-short-sheet-contract.md): one
 * word for where it stands, and what fills the short sheet of an instruction.
 */

/** Where a deal stands for whoever reads it: "Card held · $230". The server's alone; no app works one out of a status. */
@JsonClass(generateAdapter = true)
data class DealBadgeDto(
    val key: String = "",
    val label: String = "",
    /** `gray`, `blue`, `amber` or `green`. */
    val tone: String = "gray",
    /** Only where money went back: "Your $85 was given back." */
    val line: String? = null,
)

/** Where a value could come from that the person hasn't typed. It is no term until it stands in the field and is sent. */
@JsonClass(generateAdapter = true)
data class SuggestedDto(
    val value: Any? = null,
    /** `said`, `preference` or `typical`. */
    val from: String = "",
    /** "Typical here" */
    val label: String? = null,
    val line: String? = null,
) {
    val cents: Int? get() = (value as? Number)?.toInt()

    override fun toString(): String = "Suggested($from)"
}
