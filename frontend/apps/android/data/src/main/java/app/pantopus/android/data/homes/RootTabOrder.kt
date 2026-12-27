package app.pantopus.android.data.homes

import android.content.SharedPreferences
import app.pantopus.android.core.routing.PlacePendingStore
import app.pantopus.android.data.api.models.homes.MyHomesResponse
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.pulse.PulseReinventedFeature
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton

/**
 * Which of Place and Today is the bar's first tab, and the tab the app opens on (founder decision 2026-11-21). A person
 * with a Home gets Today first: it is the screen they come back to each day. Until they have one, Place is first,
 * because Place is where a home is added and verified.
 *
 * "Has a Home" is the Home Place lands on and Today follows ([MyHomesResponse.defaultHomeId]): a saved address, a claim
 * still in review or entries that all wait on verification keep Place first.
 *
 * The answer is kept on this phone per account each time the home list is read ([note], from
 * [HomesRepository.myHomesStored]), and the tabs read it once, when they are made ([todayFirst]). So the bar is drawn in
 * its order from the first frame, with no request (the stored home list itself is read off the main thread and comes
 * later), and never moves while the app is in use: a home set up now shows Today first the next time the app opens. For
 * an account new to this phone the tabs wait for the list's first answer (at most [ORDER_WAIT_MILLIS]), so its first
 * look is the same as every later one. As on iPhone (`RootTabOrder`).
 *
 * Pulse goes first instead (founder decision 2026-11-30) for an account with no Home while "Pulse, reinvented" is on
 * for it, as this phone last read both ([pulseFirst]): a newcomer lands on the living map and its list, and Place asks
 * for the home when it pays off. An address typed at the signed-out front door that still waits to be saved keeps
 * Place first, where it is offered. Sign-up marks the new account as having no Home ([markNewAccount]), and its first
 * launch waits for the switch's first answer (at most [ORDER_WAIT_MILLIS]) before the tabs are made ([waitsForOrder]),
 * so a newcomer's very first launch already opens on Pulse.
 */
@Singleton
class RootTabOrder
    @Inject
    constructor(
        private val prefs: SharedPreferences,
        private val auth: Provider<AuthRepository>,
        private val pulseReinvented: Provider<PulseReinventedFeature>,
    ) {
        /** Today is the first tab for the signed-in account, as its last home list on this phone says. */
        fun todayFirst(): Boolean = accountId()?.let { prefs.getBoolean(key(it), false) } ?: false

        /** Pulse is the first tab: no Home and the switch on, as this phone last read them, and no front-door address waiting. */
        fun pulseFirst(): Boolean {
            val id = accountId() ?: return false
            if (!knownNoHome(id) || pulseReinvented.get().kept(id) != true) return false
            return PlacePendingStore.read() == null
        }

        /** The signed-in account has no Home, as its last home list on this phone (or its sign-up) says. */
        fun knownNoHome(): Boolean = accountId()?.let(::knownNoHome) ?: false

        /** This phone has read the signed-in account's homes (or it signed up here): it knows whether there is a Home. */
        fun knowsHomes(): Boolean = accountId()?.let { knownNoHome(it) || prefs.contains(key(it)) } ?: true

        /**
         * This phone can't tell the order yet: it has never read the account's homes, or it knows there is no Home but
         * has never read the switch. The tabs wait for the first answers.
         */
        fun waitsForOrder(): Boolean {
            val id = accountId() ?: return false
            return !knowsHomes() || (knownNoHome(id) && pulseReinvented.get().kept(id) == null)
        }

        /** Waits for the signed-in account's first switch answer, at most [ORDER_WAIT_MILLIS]. */
        suspend fun awaitSwitch() {
            val id = accountId() ?: return
            pulseReinvented.get().awaitAnswer(id, ORDER_WAIT_MILLIS)
        }

        /** The home list was read for the signed-in account: its answer is kept for the next launch. */
        fun note(homes: MyHomesResponse) {
            val key = key(accountId() ?: return)
            val hasHome = homes.defaultHomeId != null
            // Kept even when it is "no Home", the default: Pulse first needs to know it ([pulseFirst]).
            if (!prefs.contains(key) || prefs.getBoolean(key, false) != hasHome) prefs.edit().putBoolean(key, hasHome).apply()
        }

        private fun knownNoHome(id: String): Boolean {
            if (newAccount == id) {
                newAccount = null
                if (!prefs.contains(key(id))) prefs.edit().putBoolean(key(id), false).apply()
            }
            return prefs.contains(key(id)) && !prefs.getBoolean(key(id), false)
        }

        private fun accountId(): String? = (auth.get().state.value as? AuthRepository.State.SignedIn)?.user?.id

        companion object {
            /** How long an account's first launch on this phone waits for what the order needs before the tabs are made. */
            const val ORDER_WAIT_MILLIS = 2_000L

            /** The account just made on this phone (sign-up), not yet kept as having no Home. */
            @Volatile private var newAccount: String? = null

            /** A new account has no Home: noted at sign-up, so its first launch already knows. */
            fun markNewAccount(userId: String) {
                newAccount = userId
            }

            internal fun key(userId: String) = "tabs.todayFirst.$userId"
        }
    }
