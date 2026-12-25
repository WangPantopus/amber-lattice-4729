package app.pantopus.android.data.deals

import android.content.Context
import android.content.SharedPreferences
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * A bid that was put aside with "Save draft": kept on this phone, for this account and task, until it is sent or thrown away.
 * It starts nothing and nobody else sees it. The trip numbers aren't in it: they are private and come from the server again.
 */
@Singleton
class BidDraftStore
    @Inject
    constructor(
        @ApplicationContext context: Context,
        private val switches: DealSwitches,
    ) {
        private val prefs: SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        private fun key(gigId: String): String? = switches.account?.let { "$it.$gigId" }

        fun read(gigId: String): String? = key(gigId)?.let { prefs.getString(it, null) }

        fun save(
            gigId: String,
            draft: String,
        ) {
            val key = key(gigId) ?: return
            // The newest few: a draft for a task long gone isn't kept for ever.
            val order = (prefs.getString(ORDER, null)?.split('|').orEmpty() - key + key).filter { it.isNotBlank() }
            val edit = prefs.edit().putString(key, draft)
            order.dropLast(MOST).forEach { edit.remove(it) }
            edit.putString(ORDER, order.takeLast(MOST).joinToString("|")).apply()
        }

        fun remove(gigId: String) {
            key(gigId)?.let { prefs.edit().remove(it).apply() }
        }

        private companion object {
            const val PREFS = "pantopus.deals.bidDrafts"
            const val ORDER = "order"
            const val MOST = 20
        }
    }
