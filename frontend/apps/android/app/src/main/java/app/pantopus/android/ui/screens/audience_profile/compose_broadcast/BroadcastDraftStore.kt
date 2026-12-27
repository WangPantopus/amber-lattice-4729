@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.audience_profile.compose_broadcast

import android.content.Context
import android.content.SharedPreferences

/**
 * "Save draft" on a broadcast: its words and who they are for, on this phone, one for each Beacon. Photos and videos
 * aren't kept. Gone once the broadcast is sent, and on sign-out. Mirrors iOS `BroadcastDraftStore`. Attached once by the
 * application; before that (unit tests) it keeps nothing.
 */
object BroadcastDraftStore {
    private const val FILE = "broadcast_drafts"
    private const val BODY = "body."
    private const val AUDIENCE = "audience."

    @Volatile private var prefs: SharedPreferences? = null

    fun init(context: Context) {
        prefs = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
    }

    fun save(
        personaId: String,
        draft: ComposeBroadcastDraft,
    ) {
        if (draft.body.isBlank()) return clear(personaId)
        prefs?.edit()?.putString(BODY + personaId, draft.body)?.putString(AUDIENCE + personaId, draft.audience.key)?.apply()
    }

    fun draft(personaId: String): ComposeBroadcastDraft? {
        val body = prefs?.getString(BODY + personaId, null) ?: return null
        val audience = prefs?.getString(AUDIENCE + personaId, null)
        return ComposeBroadcastDraft(
            body = body,
            audience = BroadcastAudience.offered.firstOrNull { it.key == audience } ?: BroadcastAudience.AllBeacons,
        )
    }

    fun clear(personaId: String) {
        prefs?.edit()?.remove(BODY + personaId)?.remove(AUDIENCE + personaId)?.apply()
    }

    fun clearAll() {
        prefs?.edit()?.clear()?.apply()
    }
}
