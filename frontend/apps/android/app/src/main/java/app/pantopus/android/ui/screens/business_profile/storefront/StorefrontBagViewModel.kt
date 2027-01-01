@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.StorefrontBag
import app.pantopus.android.data.orders.StorefrontBagStore
import app.pantopus.android.ui.screens.business_profile.BUSINESS_PROFILE_BUSINESS_ID_KEY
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
        saved: SavedStateHandle,
    ) : ViewModel() {
        // Taken once, and kept with the page: turned, it is still there.
        private val again = store.takeAgain(saved[BUSINESS_PROFILE_BUSINESS_ID_KEY])

        /** What opened the page to order from, with the earlier order that was asked for here again. */
        fun with(opening: StorefrontOpening): StorefrontOpening =
            if (again == null || !opening.bag || opening.bringsOrder) opening else opening.copy(again = again)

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

        /** Who is signed in now: a link's bag is for whoever opened the link. */
        val account: String? get() = store.accountId()

        /**
         * What a link brought goes in ([StorefrontBag.suggested]), while [owner], who opened it, is still the one signed in.
         * [wayIn] is Pantopus's own suggestion, or where the link came from. False when nothing was changed.
         */
        suspend fun takeSuggested(
            businessId: String,
            step: SuggestedStep.Bag,
            placeId: String?,
            wayIn: String?,
            owner: String?,
        ): Boolean =
            owner != null &&
                store.updateFor(owner, businessId) {
                    it.suggested(step.lines, placeId, step.seenCents).copy(wayIn = wayIn, priceMove = step.priceMove)
                }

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

        /** Check the bag in the same update that adds the first line. Never move an existing bag. */
        suspend fun addFromSearch(
            owner: String?,
            businessId: String,
            line: BagLine,
            wayIn: String?,
            placeId: String,
            places: StorefrontPlaces,
        ): Boolean {
            if (owner == null || business.value != businessId) return false
            var previous: Int? = null
            store.updateFor(owner, businessId) { bag ->
                if (!bag.isEmpty && (bag.locationId ?: places.placeFor(bag)?.id) != placeId) return@updateFor bag
                previous = bag.lines.firstOrNull { it.key == line.key }?.quantity ?: 0
                bag.adding(line).copy(
                    wayIn = bag.wayIn.takeUnless { bag.isEmpty } ?: wayIn,
                    locationId = if (bag.isEmpty) placeId else bag.locationId,
                )
            }
            val before = previous ?: return false
            if (account != owner) return false
            val saved = current(businessId)
            return (saved.locationId ?: places.placeFor(saved)?.id) == placeId &&
                saved.lines.any { it.key == line.key && it.quantity > before }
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
            it.withCoupon(deliveryId = deliveryId).copy(useReward = false, wayIn = wayIn ?: it.wayIn)
        }

        private fun change(edit: (StorefrontBag) -> StorefrontBag) {
            val id = business.value ?: return
            viewModelScope.launch { store.update(id, edit) }
        }
    }
