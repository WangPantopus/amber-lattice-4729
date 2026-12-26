package app.pantopus.android.data.deals

import android.content.Context
import android.content.SharedPreferences
import app.pantopus.android.core.security.EncryptedPrefsRecovery
import app.pantopus.android.data.api.models.deals.HandoverCodeDto
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The buyer's code for a door without a connection (docs/product/deal-agent/09-commitment-contract.md, section 5.1). It pays the
 * seller, so it is kept encrypted, for this account alone, never in a backup, and goes with the sale and on
 * signing out. The page shows it only from `showFrom` on, also without a connection.
 */
@Singleton
class HandoverCodeStore
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val switches: DealSwitches,
    ) {
        private var opened: SharedPreferences? = null

        private suspend fun <T> withPrefs(use: (SharedPreferences) -> T): T? =
            withContext(Dispatchers.IO) {
                runCatching { use(opened ?: EncryptedPrefsRecovery.open(context, FILE).also { opened = it }) }.getOrNull()
            }

        /** By the item: a buyer has one agreed offer for it, and its page knows the item before it can ask for the offer. */
        private fun key(listingId: String): String? = switches.account?.let { "$it.$listingId" }

        /** The last one there was, for a phone that can't reach the server: whether it still counts is asked wherever that is possible. */
        suspend fun read(listingId: String): HandoverCodeDto? {
            val key = key(listingId) ?: return null
            return withPrefs { prefs ->
                val code = prefs.getString(key, null)
                code?.let { HandoverCodeDto(it, prefs.getString(key + FROM, null), prefs.getString(key + WARNING, null).orEmpty()) }
            }
        }

        suspend fun keep(
            listingId: String,
            code: HandoverCodeDto,
        ) {
            val key = key(listingId) ?: return
            withPrefs { prefs ->
                prefs
                    .edit()
                    .putString(key, code.code)
                    .putString(key + FROM, code.showFrom)
                    .putString(key + WARNING, code.warning)
                    .commit()
            }
        }

        /** It is paid, called off or over: the code goes. */
        suspend fun forget(listingId: String) {
            val key = key(listingId) ?: return
            withPrefs { prefs ->
                val edit = prefs.edit()
                listOf("", FROM, WARNING).forEach { edit.remove(key + it) }
                edit.commit()
            }
        }

        companion object {
            private const val FILE = "secure_handover_codes"
            private const val FROM = ".from"
            private const val WARNING = ".warning"

            /** On signing out. */
            fun forgetAccounts(context: Context) {
                runCatching { EncryptedPrefsRecovery.open(context, FILE).edit().clear().commit() }
            }
        }
    }
