@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.pulse

import android.content.Context
import android.content.SharedPreferences

/**
 * A new post being written stays on this phone until it goes out or is discarded: the system can close the app at any
 * time, and what was typed went with it. The next new post opens with it, and ✕ asks "Discard changes?" as for anything
 * typed. Photos aren't kept. Mirrors iOS `PulseUnsentPost`.
 */
data class PulseUnsentPost(
    /** What was typed, by the form's field ([PulseComposeField.key]). */
    val typed: Map<String, String>,
    /** The kind picked for people nearby ([PulseComposePurpose.key]); connections have none. */
    val kind: String,
    /** Only connections were to see it, so it never comes back as a post for everyone nearby. */
    val toConnections: Boolean,
)

/** One at a time, gone on sign-out and after 30 days. Attached once by the application; before that it keeps nothing. */
object PulseUnsentPostStore {
    private const val FILE = "unsent_post"
    private const val TYPED = "typed."
    private const val KIND = "kind"
    private const val CONNECTIONS = "connections"
    private const val SAVED_AT = "saved_at"
    private const val LIFETIME_MS = 30L * 24 * 60 * 60 * 1000

    @Volatile private var prefs: SharedPreferences? = null

    fun init(context: Context) {
        prefs = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
    }

    fun read(): PulseUnsentPost? {
        val kept = prefs ?: return null
        val typed =
            kept.all
                .filterKeys { it.startsWith(TYPED) }
                .mapNotNull { (key, value) -> (value as? String)?.let { key.removePrefix(TYPED) to it } }
                .toMap()
        val isOld = System.currentTimeMillis() - kept.getLong(SAVED_AT, 0) >= LIFETIME_MS
        if (typed.isEmpty() || isOld) return null
        return PulseUnsentPost(typed, kept.getString(KIND, null).orEmpty(), kept.getBoolean(CONNECTIONS, false))
    }

    /** Null: nothing is typed any more, or it went out. */
    fun save(post: PulseUnsentPost?) {
        val edit = prefs?.edit()?.clear() ?: return
        if (post != null) {
            post.typed.forEach { (field, value) -> edit.putString(TYPED + field, value) }
            edit.putString(KIND, post.kind).putBoolean(CONNECTIONS, post.toConnections)
            edit.putLong(SAVED_AT, System.currentTimeMillis())
        }
        edit.apply()
    }

    fun clear() = save(null)
}
