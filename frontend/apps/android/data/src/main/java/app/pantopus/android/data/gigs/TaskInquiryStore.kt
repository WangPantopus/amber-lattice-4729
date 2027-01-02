package app.pantopus.android.data.gigs

import android.content.Context
import android.content.SharedPreferences
import app.pantopus.android.core.security.EncryptedPrefsRecovery
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

/** A question to a business that isn't known to have arrived. */
@JsonClass(generateAdapter = true)
data class TaskInquiryDraft(
    /** The version of the task it was written for. */
    val updatedAt: String,
    val text: String,
    /** Set right before sending: from then on it is only checked, never sent again. */
    val attempt: TaskInquiryAttempt? = null,
    val savedAt: Long = System.currentTimeMillis(),
)

@JsonClass(generateAdapter = true)
data class TaskInquiryAttempt(
    val roomId: String,
    val clientMessageId: String,
)

/** Whose question it is, about which version of which task, to which business. */
data class TaskInquirySlot(
    val actorId: String,
    val gigId: String,
    val scopeVersion: Int,
    val businessId: String,
) {
    internal val key: String get() = listOf(actorId, gigId, scopeVersion.toString(), businessId).joinToString("|")
}

/**
 * Questions put aside, or sent without an answer: encrypted, on this phone alone and never in a backup
 * (`backup_rules.xml`, `data_extraction_rules.xml`). One goes when it is sent, on signing out and after a month. A store
 * that can't be read or written throws: an interrupted send must never look like a question that wasn't sent.
 */
@Singleton
class TaskInquiryStore
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
    ) {
        private var opened: SharedPreferences? = null
        private val adapter by lazy { Moshi.Builder().build().adapter(TaskInquiryDraft::class.java) }

        private suspend fun <T> withPrefs(use: (SharedPreferences) -> T): T =
            withContext(Dispatchers.IO) {
                runCatching { use(opened ?: EncryptedPrefsRecovery.open(context, FILE).also { opened = it }) }
                    .getOrElse { throw it as? IOException ?: IOException(it) }
            }

        suspend fun read(slot: TaskInquirySlot): TaskInquiryDraft? = withPrefs { it.draft(slot) }

        /** Puts [next] in the place of [expected], or takes it away; another page may have changed it meanwhile. */
        suspend fun replace(
            slot: TaskInquirySlot,
            expected: TaskInquiryDraft?,
            next: TaskInquiryDraft?,
        ) = withPrefs { prefs ->
            if (prefs.draft(slot) != expected) throw IOException("The saved question changed")
            val edit = prefs.edit()
            if (next == null) edit.remove(slot.key) else edit.putString(slot.key, adapter.toJson(next))
            if (!edit.commit()) throw IOException("The question couldn't be saved")
        }

        private fun SharedPreferences.draft(slot: TaskInquirySlot): TaskInquiryDraft? =
            getString(slot.key, null)
                ?.let { adapter.fromJson(it) }
                ?.takeIf { it.savedAt > System.currentTimeMillis() - GigDraftQueue.KEPT_FOR_MS }

        companion object {
            private const val FILE = "secure_task_inquiries"

            /** On signing out. */
            fun forgetAccounts(context: Context) {
                EncryptedPrefsRecovery.open(context, FILE).edit().clear().commit()
            }
        }
    }
