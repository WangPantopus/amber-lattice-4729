package app.pantopus.android.data.crewday

import org.json.JSONArray
import org.json.JSONObject

/** Asks one crew, or any, for a day. */
data class CrewDayAskBody(
    val service: String,
    val businessId: String?,
    val homeId: String,
    val months: List<String>,
    val note: String?,
    /** Homes close by may see that somebody wants this work, never who. */
    val neighbors: Boolean,
    val fit: Map<String, Any?>,
) {
    internal fun json(): JSONObject =
        jsonOf("business_id" to businessId, "note" to note)
            .put("service", service)
            .put("home_id", homeId)
            .put("months", JSONArray(months))
            .put("neighbors", neighbors)
            .put("fit", fitJson(fit))
}

/** One change to a request, or an answer about it. */
data class CrewDayRequestChangeBody(
    val neighbors: Boolean? = null,
    val fit: Map<String, Any?>? = null,
    val months: List<String>? = null,
    val stillRight: Boolean? = null,
    val renew: Boolean? = null,
    val askOthers: Boolean? = null,
) {
    internal fun json(): JSONObject =
        jsonOf(
            "neighbors" to neighbors,
            "fit" to fit?.let { fitJson(it) },
            "months" to months?.let { JSONArray(it) },
            "still_right" to stillRight,
            "renew" to renew,
            "ask_others" to askOthers,
        )
}

data class CrewDayInterestBody(
    val homeId: String?,
    val months: List<String>,
    val fit: Map<String, Any?>,
) {
    internal fun json(): JSONObject = jsonOf("home_id" to homeId).put("months", JSONArray(months)).put("fit", fitJson(fit))
}

/** Only what is there: a null here means that nothing is said about it. */
private fun jsonOf(vararg fields: Pair<String, Any?>): JSONObject =
    JSONObject().also { body -> fields.forEach { (key, value) -> value?.let { body.put(key, it) } } }

/** Every answer, "Not sure" too: it goes as null, while a question nobody answered isn't in [fit] at all. */
private fun fitJson(fit: Map<String, Any?>): JSONObject =
    JSONObject().also { body -> fit.forEach { (key, value) -> body.put(key, value ?: JSONObject.NULL) } }
