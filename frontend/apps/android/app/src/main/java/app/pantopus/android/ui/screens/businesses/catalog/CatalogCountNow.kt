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
    /** Where each size is counted: the ones that moved, as they are now, by option id. */
    val sizes: Map<String, Int> = emptyMap(),
    /** The item as it is now, where the form didn't know that each size is counted. */
    val row: BusinessCatalogItemRow? = null,
)

/** Null for anything but that refusal. */
internal fun countNowOf(
    itemId: String,
    result: NetworkResult<*>,
): CatalogCountNow? {
    val json = refusalOf(result, "COUNT_CHANGED") ?: return null
    val details = json.optJSONObject("details")
    val moved = details?.optJSONArray("options")
    val sizes =
        (0 until (moved?.length() ?: 0))
            .mapNotNull { moved?.optJSONObject(it) }
            .associate { it.optString("option_id") to it.optInt("left") }
    return CatalogCountNow(itemId, details?.opt("stock_quantity") as? Int, sizes)
}

/** One whole count was sent for an item that has one for each size. */
internal fun saysCountedBySize(result: NetworkResult<*>): Boolean = refusalOf(result, "COUNTED_BY_OPTION") != null

private fun refusalOf(
    result: NetworkResult<*>,
    code: String,
): JSONObject? {
    val body = ((result as? NetworkResult.Failure)?.error as? NetworkError.ClientError)?.body ?: return null
    return runCatching { JSONObject(body) }.getOrNull()?.takeIf { it.optString("code") == code }
}

/** The form has been told the counts as they are now: what else is typed stays, and the next save is over these numbers. */
internal fun BusinessCatalogItemDraft.saw(now: CatalogCountNow): BusinessCatalogItemDraft {
    val row = now.row
    return when {
        row != null -> {
            val fresh = BusinessCatalogItemDraft.from(row)
            copy(stockLeft = fresh.stockLeft, stockWas = fresh.stockWas, counting = fresh.counting)
        }
        now.sizes.isNotEmpty() -> copy(counting = counting.saw(now.sizes))
        else -> {
            val count = now.count?.toString().orEmpty()
            // The old total cannot tell us which size sold. Never pair stale entries with the new total on retry.
            copy(
                stockWas = count,
                stockLeft = count,
                counting = if (counting.was == null) counting.copy(counts = emptyMap()) else counting,
            )
        }
    }
}
