package app.pantopus.android.data.takencare

import android.content.Context
import app.pantopus.android.data.api.services.MomentsApi
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.LocalDate
import javax.inject.Inject
import javax.inject.Singleton

/**
 * "Finding things" (`finding_things`; docs/product/autopilot-v2/11-finding-things-contract.md, section 3): the first
 * visit's four choices, one idea on Today and on Around you, and the idea card in Ask Pantopus.
 */
@Singleton
class FindingThingsFeature
    @Inject
    constructor(
        api: MomentsApi,
        auth: AuthRepository,
        takenCare: TakenCareFeature,
        @ApplicationContext context: Context,
    ) : InnerSwitch(api, auth, takenCare, context, flag = "finding_things", prefs = "pantopus.findingThings.flag") {
        // ---- "Not today" (section 7): only the day is kept, per account, on this phone ----

        private val _notTodaySaid = MutableStateFlow(0)

        /** Moves when "Not today" is said. */
        val notTodaySaid: StateFlow<Int> = _notTodaySaid.asStateFlow()

        /** Ideas on Today stay away on [today], the day where the person is. */
        fun isNotToday(today: LocalDate): Boolean = account?.let { prefs.getString(NOT_TODAY + it, null) } == today.toString()

        fun sayNotToday(today: LocalDate) {
            val id = account ?: return
            prefs.edit().putString(NOT_TODAY + id, today.toString()).apply()
            _notTodaySaid.value++
        }

        private companion object {
            const val NOT_TODAY = "notToday."
        }
    }
