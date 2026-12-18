package app.pantopus.android.ui.screens.businessmap

import androidx.lifecycle.ViewModel
import app.pantopus.android.data.businessdiscovery.BusinessMapFeature
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

/** Lets the side menu and the route ask whether the business map is on for the person (CONTRACT 2). */
@HiltViewModel
class BusinessMapGateViewModel
    @Inject
    constructor(
        feature: BusinessMapFeature,
    ) : ViewModel() {
        /** The server switch `business_map` is on for the signed-in person. */
        val on: StateFlow<Boolean> = feature.on
    }
