@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.StorefrontBag
import app.pantopus.android.data.orders.StorefrontBagStore
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** One business's bag, as this phone keeps it. */
@HiltViewModel
class StorefrontBagViewModel
    @Inject
    constructor(
        private val store: StorefrontBagStore,
    ) : ViewModel() {
        private val business = MutableStateFlow<String?>(null)

        @OptIn(ExperimentalCoroutinesApi::class)
        val bag: StateFlow<StorefrontBag> =
            business
                .flatMapLatest { id -> if (id == null) flowOf(StorefrontBag()) else store.bag(id) }
                .stateIn(viewModelScope, SharingStarted.Eagerly, StorefrontBag())

        fun bind(businessId: String) {
            business.value = businessId
        }

        suspend fun hasItems(businessId: String): Boolean = !store.bag(businessId).first().isEmpty

        /** The bag becomes exactly [lines], as "Order again" makes it: what was in it goes, a coupon too. */
        suspend fun fill(
            businessId: String,
            lines: List<BagLine>,
            wayIn: String?,
        ) = store.update(businessId) { lines.fold(StorefrontBag(wayIn = wayIn), StorefrontBag::adding) }

        /** What Pantopus suggested goes in ([StorefrontBag.suggested]). */
        suspend fun takeSuggested(
            businessId: String,
            step: SuggestedStep.Bag,
            placeId: String?,
        ) = store.update(businessId) { it.suggested(step.lines, placeId, step.seenCents) }

        suspend fun current(businessId: String): StorefrontBag = store.bag(businessId).first()

        /** [wayIn]: where the person found the business, and [placeId] the place it was found at, kept with the bag's first item. */
        fun add(
            line: BagLine,
            wayIn: String?,
            placeId: String? = null,
        ) = change { bag ->
            bag.adding(line).copy(
                wayIn = bag.wayIn.takeUnless { bag.isEmpty } ?: wayIn,
                locationId = placeId.takeIf { bag.isEmpty } ?: bag.locationId,
            )
        }

        fun step(
            key: String,
            delta: Int,
        ) = change { it.stepping(key, delta) }

        /** A mail coupon brought to this bag ("Order on Pantopus"); a bag can wait for its first item with one. */
        fun useCoupon(
            deliveryId: String?,
            wayIn: String? = null,
        ) = change {
            it.copy(offerDeliveryId = deliveryId, couponCode = null, useReward = false, couponLost = false, wayIn = wayIn ?: it.wayIn)
        }

        private fun change(edit: (StorefrontBag) -> StorefrontBag) {
            val id = business.value ?: return
            viewModelScope.launch { store.update(id, edit) }
        }
    }
