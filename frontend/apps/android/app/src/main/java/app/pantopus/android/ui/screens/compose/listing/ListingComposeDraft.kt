@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import app.pantopus.android.data.listings.PlacePoint
import app.pantopus.android.ui.screens.deals.items.ItemDraft
import org.json.JSONObject

/**
 * A listing that was put aside with "Save draft" (04A): the whole form but its photos, on this phone alone and for this
 * account. The least a seller wants isn't in it: it is private, and is typed again.
 */
internal object ListingComposeDraft {
    /** Its name in the store that keeps what was put aside. */
    const val KEY = "listing"

    fun write(
        form: ListingComposeFormState,
        /** How somebody gets it, where it was written for a private match; null for a public listing. */
        privateAccess: String? = null,
    ): String =
        JSONObject()
            .put("title", form.title)
            .put("category", form.category?.name ?: JSONObject.NULL)
            .put("condition", form.condition?.name ?: JSONObject.NULL)
            .put("body", form.bodyText)
            .put("priceKind", form.priceKind?.name ?: JSONObject.NULL)
            .put("price", form.priceAmount)
            .put("locationKind", form.locationKind?.name ?: JSONObject.NULL)
            .put("location", form.locationLabel)
            .put("showsArea", form.showsArea)
            .put("meetLatitude", form.meetPoint?.latitude ?: JSONObject.NULL)
            .put("meetLongitude", form.meetPoint?.longitude ?: JSONObject.NULL)
            .put("kind", form.backendCategory ?: JSONObject.NULL)
            .put("ingredients", form.ingredients)
            .put("bestBy", form.bestByDay ?: JSONObject.NULL)
            .put("item", form.item.toJson())
            .put("privateAccess", privateAccess ?: JSONObject.NULL)
            .toString()

    /** Set where it was put aside as a private match. */
    fun privateAccess(text: String?): String? =
        text?.let { runCatching { JSONObject(it).run { if (isNull("privateAccess")) null else getString("privateAccess") } }.getOrNull() }

    /** The form as it was, on its first step: the photos are added again. */
    fun read(text: String?): ListingComposeFormState? =
        text?.let {
            runCatching {
                val kept = JSONObject(it)
                val said = { key: String -> if (kept.isNull(key)) null else kept.getString(key) }
                ListingComposeFormState(
                    // Filled in already: nothing is read off new photos over it.
                    entryMode = ListingComposeEntryMode.Manual,
                    title = kept.getString("title"),
                    category = said("category")?.let(ListingComposeCategory::valueOf),
                    condition = said("condition")?.let(ListingComposeCondition::valueOf),
                    bodyText = kept.getString("body"),
                    priceKind = said("priceKind")?.let(ListingComposePriceKind::valueOf),
                    priceAmount = kept.getString("price"),
                    locationKind = said("locationKind")?.let(ListingComposeLocationKind::valueOf),
                    locationLabel = kept.getString("location"),
                    showsArea = kept.optBoolean("showsArea"),
                    meetPoint =
                        PlacePoint.of(
                            kept.optDouble("meetLatitude").takeUnless { one -> one.isNaN() },
                            kept.optDouble("meetLongitude").takeUnless { one -> one.isNaN() },
                        ),
                    backendCategory = said("kind"),
                    ingredients = kept.getString("ingredients"),
                    bestByDay = said("bestBy"),
                    item = ItemDraft.fromJson(kept.getString("item")) ?: ItemDraft(),
                )
            }.getOrNull()
        }
}
