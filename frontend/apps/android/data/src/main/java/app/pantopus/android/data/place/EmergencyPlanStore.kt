package app.pantopus.android.data.place

import android.content.Context
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The ticks on a Home's emergency plan (Risk & readiness), kept on this phone for the signed-in account and never shared
 * with the household, as on iPhone.
 */
@Singleton
class EmergencyPlanStore
    @Inject
    constructor(
        @ApplicationContext context: Context,
        private val auth: AuthRepository,
    ) {
        private val prefs = context.getSharedPreferences("place_emergency_plan", Context.MODE_PRIVATE)

        fun ready(homeId: String): Set<String> = key(homeId)?.let { prefs.getStringSet(it, null) }.orEmpty().toSet()

        fun save(
            homeId: String,
            ready: Set<String>,
        ) {
            key(homeId)?.let { prefs.edit().putStringSet(it, ready).apply() }
        }

        private fun key(homeId: String): String? =
            (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id?.let { account -> "$account.$homeId" }
    }
