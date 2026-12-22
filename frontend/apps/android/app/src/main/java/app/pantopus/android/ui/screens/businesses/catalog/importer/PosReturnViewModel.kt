@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.catalog.importer

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.businesses.BusinessPosRepository
import app.pantopus.android.data.businesses.PosReturn
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Hands the end of a Square or Shopify sign-in from its link to the catalog that began it. */
@HiltViewModel
class PosReturnViewModel
    @Inject
    constructor(
        private val pos: BusinessPosRepository,
    ) : ViewModel() {
        fun cameBack(answer: PosReturn) = pos.cameBack(answer)

        /** Businesses whose server knows no registers. */
        val without: StateFlow<Set<String>> = pos.without

        /** Asks once whether this business's server knows registers, so that the Catalog tab offers them only then, as the web does. */
        fun look(businessId: String) {
            viewModelScope.launch { pos.connections(businessId) }
        }
    }
