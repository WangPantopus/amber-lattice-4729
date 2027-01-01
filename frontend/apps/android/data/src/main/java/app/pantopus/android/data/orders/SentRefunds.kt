package app.pantopus.android.data.orders

import android.content.Context
import androidx.core.content.edit
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/** A refund as it was sent: the same [id] again is the same refund, another one would be a second. */
@JsonClass(generateAdapter = true)
data class SentRefund(
    val id: String,
    /** Null: all that was left. */
    val amountCents: Int? = null,
    /** The customer's request it answers; null for one the shop makes by itself. */
    val askId: String? = null,
    /** What was refunded already, as it was on the screen; null where the order didn't say. */
    val expectedCents: Int? = null,
    /** What the shop chose about the reward the customer used; null where the sheet didn't ask. */
    val giveRewardBack: Boolean? = null,
    val at: Long = 0,
)

/**
 * Refunds whose answer never came. Each may have gone through, so it is kept on this phone, also when the app is closed,
 * until the server has said what became of it.
 */
@Singleton
class SentRefunds
    @Inject
    constructor(
        @ApplicationContext context: Context,
        moshi: Moshi,
    ) {
        private val prefs by lazy { context.getSharedPreferences(FILE, Context.MODE_PRIVATE) }
        private val adapter = moshi.adapter(SentRefund::class.java)

        fun of(orderId: String): SentRefund? =
            prefs
                .getString(orderId, null)
                ?.let { runCatching { adapter.fromJson(it) }.getOrNull() }
                ?.takeIf { System.currentTimeMillis() - it.at < KEPT_MS }

        fun keep(
            orderId: String,
            sent: SentRefund,
        ) = prefs.edit(commit = true) { putString(orderId, adapter.toJson(sent.copy(at = System.currentTimeMillis()))) }

        fun forget(orderId: String) = prefs.edit(commit = true) { remove(orderId) }

        companion object {
            private const val FILE = "sent_refunds"
            private const val KEPT_MS = 24L * 60 * 60 * 1000

            /** Sign-out: nothing of the last account stays on the phone. */
            fun forgetAccounts(context: Context) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit { clear() }
        }
    }
