@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.catalog

import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import org.json.JSONObject

/**
 * An item's count as the server has it now, after it refused to write over one the form never showed: the form sends the
 * count it opened with beside a changed one, so that nothing sold meanwhile is counted back in.
 */
internal data class CatalogCountNow(
    val itemId: String,
    /** Null: nobody counts it any more. */
    val count: Int?,
)

/** Null for anything but that refusal. */
internal fun countNowOf(
    itemId: String,
    result: NetworkResult<*>,
): CatalogCountNow? {
    val body = ((result as? NetworkResult.Failure)?.error as? NetworkError.ClientError)?.body ?: return null
    val json = runCatching { JSONObject(body) }.getOrNull()?.takeIf { it.optString("code") == "COUNT_CHANGED" } ?: return null
    return CatalogCountNow(itemId, json.optJSONObject("details")?.opt("stock_quantity") as? Int)
}
