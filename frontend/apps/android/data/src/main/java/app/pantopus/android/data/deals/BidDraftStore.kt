package app.pantopus.android.data.deals

import android.content.Context
import android.content.SharedPreferences
import app.pantopus.android.data.gigs.GigDraftQueue
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * A bid that was put aside with "Save draft": kept on this phone alone, for this account and task. It goes when the bid is
 * sent, on signing out and after a month, as the privacy page says, and it is left out of backups (`backup_rules.xml`,
 * `data_extraction_rules.xml`). It starts nothing and nobody else sees it. The trip numbers aren't in it: they are private and
 * come from the server again.
 */
@Singleton
class BidDraftStore
    @Inject
    constructor(
        @ApplicationContext context: Context,
        private val switches: DealSwitches,
    ) {
        private val prefs: SharedPreferences = prefsOf(context)

        private fun key(gigId: String): String? = switches.account?.let { "$it.$gigId" }

        fun read(gigId: String): String? =
            key(gigId)?.let { key -> prefs.getString(key, null).takeUnless { isOld(prefs.getLong(key + AT, 0)) } }

        fun save(
            gigId: String,
            draft: String,
        ) {
            val key = key(gigId) ?: return
            prefs.edit().putString(key, draft).putLong(key + AT, System.currentTimeMillis()).apply()
        }

        fun remove(gigId: String) {
            key(gigId)?.let { prefs.edit().remove(it).remove(it + AT).apply() }
        }

        companion object {
            private const val PREFS = "deal_bid_drafts"
            private const val AT = ".at"

            private fun prefsOf(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

            private fun isOld(at: Long) = at < System.currentTimeMillis() - GigDraftQueue.KEPT_FOR_MS

            /** At launch: what was put aside more than a month ago goes, also when its task is never opened again. */
            fun forgetOld(context: Context) {
                val prefs = prefsOf(context)
                val old = prefs.all.filter { (key, at) -> key.endsWith(AT) && at is Long && isOld(at) }.keys
                if (old.isEmpty()) return
                val edit = prefs.edit()
                old.forEach { edit.remove(it).remove(it.removeSuffix(AT)) }
                edit.apply()
            }

            /** On signing out. */
            fun forgetAccounts(context: Context) {
                prefsOf(context).edit().clear().apply()
            }
        }
    }
