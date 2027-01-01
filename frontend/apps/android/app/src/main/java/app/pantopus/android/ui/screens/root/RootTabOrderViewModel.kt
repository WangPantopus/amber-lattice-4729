package app.pantopus.android.ui.screens.root

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.homes.RootTabOrder
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

/** Hands [RootTabScreen] the bar's order for the signed-in account ([RootTabOrder]), read once when the tabs are made. */
@HiltViewModel
class RootTabOrderViewModel
    @Inject
    constructor(
        private val order: RootTabOrder,
        private val homes: HomesRepository,
    ) : ViewModel() {
        /** Today is the first tab and the one the app opens on: the account had a Home the last time its list was read. */
        fun todayFirst(): Boolean = order.todayFirst()

        /** Pulse is the first tab and the one the app opens on: no Home and "Pulse, reinvented" on (2026-11-30). */
        fun pulseFirst(): Boolean = order.pulseFirst()

        /** An account's first launch on this phone: the tabs wait for what their order needs ([awaitOrder]). */
        fun waitsForOrder(): Boolean = order.waitsForOrder()

        /**
         * Reads the homes and the switch at once, at most two seconds in all; with a Home the switch doesn't matter.
         * Both reads go on by themselves afterwards and keep their answers for later.
         */
        suspend fun awaitOrder() {
            withTimeoutOrNull(RootTabOrder.ORDER_WAIT_MILLIS) {
                val switch = viewModelScope.launch { order.awaitSwitch() }
                if (!order.knowsHomes()) viewModelScope.launch { homes.myHomesStored() }.join()
                if (!order.todayFirst()) switch.join()
            }
        }
    }
