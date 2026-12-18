package app.pantopus.android.data.paylinks

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/**
 * A payment that was started and not finished with yet. It is written before the server is asked for it, so an app that
 * is killed at any point comes back to the same payment: [requestId] answers the same invoice, never a second one.
 */
data class PendingCheckout(
    val requestId: String = UUID.randomUUID().toString(),
    /** The counter's amount and note; a pay-link has none of its own. */
    val amountCents: Int = 0,
    val memo: String = "",
    /** The invoice the server made for it; null when its answer never arrived. */
    val invoiceId: String? = null,
    /** It went through; kept until the payer is done with its green screen. */
    val paid: Boolean = false,
    val at: Long = System.currentTimeMillis(),
)

/**
 * Keeps [PendingCheckout]s on this phone, by account and by what is paid. No card, secret or link is kept: a pay-link's
 * key is a hash of its token.
 */
@Singleton
class PendingCheckoutStore
    @Inject
    constructor(
        @ApplicationContext context: Context,
    ) {
        private val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

        fun read(
            accountId: String,
            subject: String,
        ): PendingCheckout? {
            val raw = prefs.getString(key(accountId, subject), null) ?: return null
            val kept =
                runCatching {
                    val json = JSONObject(raw)
                    PendingCheckout(
                        requestId = json.getString("request"),
                        amountCents = json.optInt("amount"),
                        memo = json.optString("memo"),
                        invoiceId = json.optString("invoice").takeIf { it.isNotBlank() },
                        paid = json.optBoolean("paid"),
                        at = json.optLong("at"),
                    )
                }.getOrNull()
            val age = System.currentTimeMillis() - (kept?.at ?: 0)
            if (kept != null && age in 0..(if (kept.paid) PAID_KEPT_MS else STARTED_KEPT_MS)) return kept
            clear(accountId, subject)
            return null
        }

        /** Written to disk before it returns: what follows may be the app's last moment. */
        fun save(
            accountId: String,
            subject: String,
            checkout: PendingCheckout,
        ) {
            val json =
                JSONObject()
                    .put("request", checkout.requestId)
                    .put("amount", checkout.amountCents)
                    .put("memo", checkout.memo)
                    .put("invoice", checkout.invoiceId.orEmpty())
                    .put("paid", checkout.paid)
                    .put("at", checkout.at)
            prefs.edit().putString(key(accountId, subject), json.toString()).commit()
        }

        fun clear(
            accountId: String,
            subject: String,
        ) {
            prefs.edit().remove(key(accountId, subject)).apply()
        }

        private fun key(
            accountId: String,
            subject: String,
        ): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(subject.toByteArray())
            return "$accountId.${digest.joinToString("") { "%02x".format(it) }}"
        }

        private companion object {
            const val FILE = "pending_checkouts_v1"

            /** A started payment's card may still answer within the day; after that the server has let it go. */
            const val STARTED_KEPT_MS = 24 * 60 * 60 * 1000L

            /** Long enough to come back and show the staff. */
            const val PAID_KEPT_MS = 60 * 60 * 1000L
        }
    }
