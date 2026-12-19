@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.catalog.importer

import androidx.lifecycle.ViewModel
import app.pantopus.android.data.businesses.BusinessPosRepository
import app.pantopus.android.data.businesses.PosReturn
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/** Hands the end of a Square or Shopify sign-in from its link to the catalog that began it. */
@HiltViewModel
class PosReturnViewModel
    @Inject
    constructor(
        private val pos: BusinessPosRepository,
    ) : ViewModel() {
        fun cameBack(answer: PosReturn) = pos.cameBack(answer)
    }
