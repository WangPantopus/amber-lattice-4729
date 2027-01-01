package app.pantopus.android.data.homes

import app.pantopus.android.data.api.net.NetworkError
import org.json.JSONObject

/** The household fact a save was refused for (`PATCH /api/homes/:id`, `HOME_FACTS_INVALID`), and what fits there. */
data class RefusedFact(val key: String, val words: String)

/** Null when the refusal names no fact: offline, a server fault, or an answer about something else. */
fun NetworkError.refusedFact(): RefusedFact? {
    val body = (this as? NetworkError.ClientError)?.body?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return null
    val key = body.optString("fact").trim()
    val words = body.optString("error").trim()
    return RefusedFact(key, words).takeIf { key.isNotEmpty() && words.isNotEmpty() }
}
