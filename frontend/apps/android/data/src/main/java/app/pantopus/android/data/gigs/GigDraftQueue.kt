@file:Suppress("PackageNaming")

package app.pantopus.android.data.gigs

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import timber.log.Timber
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Phase 6c — one queued offline gig draft. [form] is the composer's
 * scalar `composeGig2.*` snapshot — the exact encoding the wizard
 * already mirrors into `SavedStateHandle` (module objects stay
 * in-memory there too, so the queue intentionally drops them).
 */
data class GigQueuedDraft(
    val id: String,
    val createdAtEpochMs: Long,
    /** Display label for the feed banner (form title / describe excerpt). */
    val title: String,
    /** `composeGig2.*` key → String / Int / Boolean / List<String>. */
    val form: Map<String, Any?>,
)

/**
 * Phase 6c — offline draft queue behind the composer. A magic-post /
 * classic submit that fails on a connectivity-class error parks the
 * form here; the Gigs feed re-submits (or discards) once back online.
 * Interface so VM unit tests substitute an in-memory fake.
 */
interface GigDraftQueue {
    /** Pending drafts, oldest first. Hot — the feed banner observes it. */
    val drafts: StateFlow<List<GigQueuedDraft>>

    /** Append (or replace by id). Capped at [MAX_DRAFTS], oldest dropped. */
    fun enqueue(draft: GigQueuedDraft)

    /** Changes one where it stands. */
    fun update(draft: GigQueuedDraft) = enqueue(draft)

    /** Drop a draft (posted successfully or discarded by the user). */
    fun remove(id: String)

    companion object {
        const val MAX_DRAFTS: Int = 5

        /** A draft goes after a month, as the privacy page says: thirty days from when it was last saved. */
        const val KEPT_FOR_MS: Long = 30L * 24 * 60 * 60 * 1000

        /** The form's own id in [GigQueuedDraft.form]: sent with every try, so posted twice it is one task. */
        const val REQUEST_ID = "composeGig2.requestId"

        /** The name of its [GigFormReply] while it is one that was sent and got no answer. */
        const val REPLY = "composeGig2.reply"
    }
}

/** SharedPreferences-JSON implementation, hydrated once at first read. */
@Singleton
class GigDraftQueueImpl
    @Inject
    constructor(
        @ApplicationContext private val appContext: Context,
    ) : GigDraftQueue {
        private val prefs by lazy {
            appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        }

        private val _drafts = MutableStateFlow(loadKept())
        override val drafts: StateFlow<List<GigQueuedDraft>> = _drafts.asStateFlow()

        override fun enqueue(draft: GigQueuedDraft) {
            update { current ->
                (current.filterNot { it.id == draft.id } + draft).takeLast(GigDraftQueue.MAX_DRAFTS)
            }
        }

        override fun update(draft: GigQueuedDraft) {
            update { current -> current.map { if (it.id == draft.id) draft else it } }
        }

        override fun remove(id: String) {
            update { current -> current.filterNot { it.id == id } }
        }

        private fun update(transform: (List<GigQueuedDraft>) -> List<GigQueuedDraft>) {
            val next = transform(_drafts.value)
            _drafts.value = next
            persist(next)
        }

        private fun persist(drafts: List<GigQueuedDraft>) {
            runCatching {
                val array = JSONArray()
                drafts.forEach { draft ->
                    array.put(
                        JSONObject()
                            .put(KEY_ID, draft.id)
                            .put(KEY_CREATED_AT, draft.createdAtEpochMs)
                            .put(KEY_TITLE, draft.title)
                            .put(KEY_FORM, encodeForm(draft.form)),
                    )
                }
                prefs.edit().putString(KEY_QUEUE, array.toString()).apply()
            }.onFailure { Timber.w(it, "Failed to persist gig draft queue") }
        }

        /** What is older than a month goes from the phone too, not only from the list. */
        private fun loadKept(): List<GigQueuedDraft> {
            val all = load()
            val oldest = System.currentTimeMillis() - GigDraftQueue.KEPT_FOR_MS
            return all.filter { it.createdAtEpochMs >= oldest }.map(::withRequestId).also { if (it != all) persist(it) }
        }

        /** One from before forms had an id of their own gets it now, before it can be sent. */
        private fun withRequestId(draft: GigQueuedDraft): GigQueuedDraft =
            if (draft.form[GigDraftQueue.REQUEST_ID] != null) {
                draft
            } else {
                draft.copy(form = draft.form + (GigDraftQueue.REQUEST_ID to UUID.randomUUID().toString()))
            }

        private fun load(): List<GigQueuedDraft> {
            val raw = prefs.getString(KEY_QUEUE, null) ?: return emptyList()
            return runCatching {
                val array = JSONArray(raw)
                (0 until array.length()).map { index ->
                    val item = array.getJSONObject(index)
                    GigQueuedDraft(
                        id = item.getString(KEY_ID),
                        createdAtEpochMs = item.getLong(KEY_CREATED_AT),
                        title = item.getString(KEY_TITLE),
                        form = decodeForm(item.getJSONObject(KEY_FORM)),
                    )
                }
            }.onFailure { Timber.w(it, "Failed to read gig draft queue") }.getOrDefault(emptyList())
        }

        /** Nulls are dropped — a missing key restores as null anyway. */
        private fun encodeForm(form: Map<String, Any?>): JSONObject {
            val json = JSONObject()
            form.forEach { (key, value) ->
                when (value) {
                    null -> Unit
                    is List<*> -> json.put(key, JSONArray(value))
                    else -> json.put(key, value)
                }
            }
            return json
        }

        private fun decodeForm(json: JSONObject): Map<String, Any?> {
            val map = mutableMapOf<String, Any?>()
            val keys = json.keys()
            while (keys.hasNext()) {
                val key = keys.next().toString()
                map[key] =
                    when (val value = json.get(key)) {
                        is JSONArray -> ArrayList((0 until value.length()).map { value.getString(it) })
                        else -> value
                    }
            }
            return map
        }

        private companion object {
            const val PREFS_NAME = "gig_draft_queue"
            const val KEY_QUEUE = "drafts_json"
            const val KEY_ID = "id"
            const val KEY_CREATED_AT = "createdAt"
            const val KEY_TITLE = "title"
            const val KEY_FORM = "form"
        }
    }

@Module
@InstallIn(SingletonComponent::class)
abstract class GigDraftQueueModule {
    @Binds
    abstract fun bindGigDraftQueue(impl: GigDraftQueueImpl): GigDraftQueue
}
