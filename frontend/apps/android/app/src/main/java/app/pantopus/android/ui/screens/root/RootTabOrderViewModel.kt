package app.pantopus.android.ui.screens.root

import androidx.lifecycle.ViewModel
import app.pantopus.android.data.homes.RootTabOrder
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/** Hands [RootTabScreen] the bar's order for the signed-in account ([RootTabOrder]), read once when the tabs are made. */
@HiltViewModel
class RootTabOrderViewModel
    @Inject
    constructor(
        private val order: RootTabOrder,
    ) : ViewModel() {
        /** Today is the first tab and the one the app opens on: the account had a Home the last time its list was read. */
        fun todayFirst(): Boolean = order.todayFirst()

        /** Pulse is the first tab and the one the app opens on: no Home and "Pulse, reinvented" on (2026-11-30). */
        fun pulseFirst(): Boolean = order.pulseFirst()

        /** The first launch of an account with no Home: the tabs wait for the switch's first answer ([awaitSwitch]). */
        fun waitsForSwitch(): Boolean = order.waitsForSwitch()

        /** Waits for the switch's first answer, at most two seconds. */
        suspend fun awaitSwitch() = order.awaitSwitch()
    }
