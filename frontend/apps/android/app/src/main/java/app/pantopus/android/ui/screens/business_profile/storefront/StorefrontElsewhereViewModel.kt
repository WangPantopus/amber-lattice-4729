@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.StorefrontBagStore
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

/** One other shop that has something like a thing that can't be ordered at its shop now; null until there is one. */
@HiltViewModel
class StorefrontElsewhereViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        private val bags: StorefrontBagStore,
    ) : ViewModel() {
        private val found = MutableStateFlow<ItemSearchHitDto?>(null)
        val hit: StateFlow<ItemSearchHitDto?> = found.asStateFlow()
        private var asked = false

        /** From the place this order would be picked up at, else [fallbackPlace], the first that sells it. */
        fun look(
            businessId: String,
            itemId: String,
            fallbackPlace: String?,
        ) {
            if (asked) return
            asked = true
            viewModelScope.launch {
                val place = bags.bag(businessId).first().locationId ?: fallbackPlace
                val answer = orders.itemElsewhere(businessId, itemId, place)
                if (answer is NetworkResult.Success) found.value = answer.data.item
            }
        }
    }
