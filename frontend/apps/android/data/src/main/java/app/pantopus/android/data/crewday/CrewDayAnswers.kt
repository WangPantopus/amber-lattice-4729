package app.pantopus.android.data.crewday

import app.pantopus.android.data.api.models.crewday.CrewDayAddressDto
import app.pantopus.android.data.api.models.crewday.CrewDayDetailsBody
import app.pantopus.android.data.api.models.crewday.CrewDayQuoteBody
import org.json.JSONArray
import org.json.JSONObject

/** Bodies with answers are written by hand: "Not sure" is an explicit null, which the app's encoder leaves out. */
internal fun JSONObject.answers(answers: Map<String, Any?>): JSONObject =
    put("answers", JSONObject().also { json -> answers.forEach { (key, value) -> json.put(key, value ?: JSONObject.NULL) } })

internal fun CrewDayQuoteBody.answered(answers: Map<String, Any?>): JSONObject =
    JSONObject()
        .put("home_id", homeId)
        .put("latitude", latitude)
        .put("longitude", longitude)
        .put("address_line", addressLine)
        .put("add_on_ids", JSONArray(addOnIds))
        .answers(answers)

internal fun CrewDayDetailsBody.answered(answers: Map<String, Any?>): JSONObject =
    JSONObject()
        .put("client_request_id", clientRequestId)
        .put("message", message)
        .put("home_id", homeId)
        .put("address", address?.json())
        .put("add_on_ids", addOnIds?.let { JSONArray(it) })
        .put("note", note)
        .put("share_address", shareAddress)
        .put("via", via)
        .answers(answers)

private fun CrewDayAddressDto.json(): JSONObject =
    JSONObject()
        .put("line", line)
        .put("unit", unit)
        .put("city", city)
        .put("state", state)
        .put("zip", zip)
        .put("latitude", latitude)
        .put("longitude", longitude)
