package app.pantopus.android.data.deals

import android.content.Context
import android.content.SharedPreferences
import app.pantopus.android.core.security.EncryptedPrefsRecovery
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The buyer's code for a door without a connection (docs/product/deal-agent/09-commitment-contract.md, section 5.1). It pays the
 * seller, so it is kept encrypted, for this account and these terms alone, never in a backup, and goes with the sale and on
 * signing out. The page shows it only from [Code.showFrom] on, also without a connection.
 */
@Singleton
class HandoverCodeStore
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val switches: DealSwitches,
    ) {
        /** Never as text: not in a log, a notice or a report. */
        class Code(
            val digits: String,
            val showFrom: String?,
            val warning: String?,
            /** What it was given out for: with other terms it is another one. */
            val terms: String,
        ) {
            override fun toString(): String = "HandoverCode"
        }

        private var opened: SharedPreferences? = null

        private suspend fun <T> withPrefs(use: (SharedPreferences) -> T): T? =
            withContext(Dispatchers.IO) {
                runCatching { use(opened ?: EncryptedPrefsRecovery.open(context, FILE).also { opened = it }) }.getOrNull()
            }

        private fun key(offerId: String): String? = switches.account?.let { "$it.$offerId" }

        /** The one for [terms]; null: the last one there was, for a phone that can't reach the server. */
        suspend fun read(
            offerId: String,
            terms: String?,
        ): Code? {
            val key = key(offerId) ?: return null
            return withPrefs { prefs ->
                val kept = prefs.getString(key + TERMS, null)
                val digits = prefs.getString(key, null)?.takeIf { terms == null || kept == terms }
                digits?.let { Code(it, prefs.getString(key + FROM, null), prefs.getString(key + WARNING, null), kept.orEmpty()) }
            }
        }

        suspend fun keep(
            offerId: String,
            code: Code,
        ) {
            val key = key(offerId) ?: return
            withPrefs { prefs ->
                prefs
                    .edit()
                    .putString(key, code.digits)
                    .putString(key + TERMS, code.terms)
                    .putString(key + FROM, code.showFrom)
                    .putString(key + WARNING, code.warning)
                    .commit()
            }
        }

        /** It is paid, called off or over: the code goes. */
        suspend fun forget(offerId: String) {
            val key = key(offerId) ?: return
            withPrefs { prefs ->
                val edit = prefs.edit()
                listOf("", TERMS, FROM, WARNING).forEach { edit.remove(key + it) }
                edit.commit()
            }
        }

        companion object {
            private const val FILE = "secure_handover_codes"
            private const val TERMS = ".terms"
            private const val FROM = ".from"
            private const val WARNING = ".warning"

            /** On signing out. */
            fun forgetAccounts(context: Context) {
                runCatching { EncryptedPrefsRecovery.open(context, FILE).edit().clear().commit() }
            }
        }
    }
