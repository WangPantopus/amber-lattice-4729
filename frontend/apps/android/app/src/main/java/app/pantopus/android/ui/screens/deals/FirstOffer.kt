@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals

import app.pantopus.android.data.api.models.deals.SuggestedDto
import app.pantopus.android.ui.screens.deals.items.asTyped
import org.json.JSONObject

/**
 * The first offer of an instruction. Until the person types their own it is what such a thing costs here, as the server says it,
 * with where it comes from under it. It is never worked out here, never from a limit or a minimum, and once it was typed or
 * emptied by hand nothing is filled in any more.
 */
data class FirstOffer(
    val typed: String = "",
    /** They typed or emptied it. */
    val own: Boolean = false,
    /** "Typical: $40 to $70 for about 1 hour." */
    val line: String? = null,
) {
    /** With what the server suggests now; empty again where it suggests nothing any more. */
    fun following(suggested: SuggestedDto?): FirstOffer =
        if (own) this else FirstOffer(suggested?.cents.asTyped(), line = suggested?.let { it.line ?: it.label })

    fun toJson(): JSONObject = JSONObject().put("typed", typed).put("own", own).put("line", line ?: JSONObject.NULL)

    override fun toString(): String = "FirstOffer"

    companion object {
        fun saved(cents: Int?) = FirstOffer(cents.asTyped(), own = cents != null)

        fun fromJson(kept: JSONObject) =
            FirstOffer(kept.getString("typed"), kept.getBoolean("own"), if (kept.isNull("line")) null else kept.getString("line"))
    }
}
