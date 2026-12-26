@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.ui.screens.dispatch.goods.ItemViewModel

/** What a page is about: a listing, or a private match under the address it always had. */
internal fun SavedStateHandle.thing(): ThingRefDto =
    get<String>(ItemOfferViewModel.LISTING_KEY)?.let(ThingRefDto::listing)
        ?: ThingRefDto(ThingRefDto.PRIVATE, checkNotNull(get<String>(ItemViewModel.ITEM_ID_KEY)))

/** "seller" or "owner": a private match says nothing more about whose it is. */
internal val ThingRefDto.whose: String get() = if (isPrivate) "owner" else "seller"
