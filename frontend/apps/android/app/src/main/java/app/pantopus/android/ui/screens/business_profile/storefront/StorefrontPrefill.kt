@file:Suppress("PackageNaming", "ReturnCount")

package app.pantopus.android.ui.screens.business_profile.storefront

import app.pantopus.android.data.orders.BagLine
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/**
 * The bag an assistant's link carries (`/b/:username?order=1&bag=1&prefill=…`): base64url of
 * `[{"id":"<item>","qty":2,"mods":["<option>"]}]`. It names things and how many, never a price: each is read against what
 * the page sells now, and one that can't be ordered as it was asked for is left out. Anything wrong with the whole of it
 * gives nothing, and the page opens as it would without.
 */
object StorefrontPrefill {
    private const val MAX_LENGTH = 1_200
    private const val MAX_ENTRIES = 20
    private const val MAX_QUANTITY = 20

    fun lines(
        raw: String?,
        items: List<StorefrontItem>,
    ): List<BagLine> {
        return entries(raw).mapNotNull { line(it, items) }
    }

    /** The ids of the things it asks for; none when it can't be read. */
    fun ids(raw: String?): List<String> = entries(raw).mapNotNull { (it.opt("id") as? String)?.lowercase() }

    private fun entries(raw: String?): List<JSONObject> {
        if (raw.isNullOrEmpty() || raw.length > MAX_LENGTH) return emptyList()
        val entries =
            runCatching { JSONArray(String(Base64.getUrlDecoder().decode(raw), Charsets.UTF_8)) }.getOrNull() ?: return emptyList()
        if (entries.length() > MAX_ENTRIES) return emptyList()
        return (0 until entries.length()).mapNotNull { index -> entries.opt(index) as? JSONObject }
    }

    private fun line(
        entry: JSONObject,
        items: List<StorefrontItem>,
    ): BagLine? {
        val item = items.firstOrNull { it.id.equals(entry.opt("id") as? String, ignoreCase = true) }?.takeIf { it.canAdd } ?: return null
        val quantity = (entry.opt("qty") as? Int)?.takeIf { it in 1..MAX_QUANTITY } ?: return null
        val sent = if (entry.has("mods")) entry.optJSONArray("mods") ?: return null else JSONArray()
        val options = (0 until sent.length()).map { sent.opt(it) as? String ?: return null }.toSet()
        if (!item.accepts(options)) return null
        return item.line(options, quantity = quantity)
    }

    /** Every option is one of the item's, each group that needs a choice has one, and none has more than it allows. */
    private fun StorefrontItem.accepts(options: Set<String>): Boolean {
        val offered = choices.flatMap { group -> group.options.orEmpty().filter { it.isLeft }.map { it.id } }.toSet()
        return offered.containsAll(options) &&
            missing(options) == null &&
            choices.all { group -> group.options.orEmpty().count { it.id in options } <= (group.maxSelect ?: 1).coerceAtLeast(1) }
    }
}
