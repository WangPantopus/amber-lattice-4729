package app.pantopus.android.ui.screens.crewday.crew

import app.pantopus.android.data.api.models.crewday.CrewBarrierDto
import app.pantopus.android.data.api.models.crewday.CrewEquipmentDto
import app.pantopus.android.data.api.models.crewday.CrewTeamDayDto
import app.pantopus.android.data.api.models.crewday.CrewTeamDto
import org.json.JSONArray
import org.json.JSONObject
import java.io.Serializable
import java.util.UUID

/*
 * What is being typed in a sheet. Each is Serializable, so it is kept when the phone turns, folds or closes the app behind
 * it, and each new one gets its id here, so a second tap makes no second one.
 */

/** Where a sheet's write stands: the step under way, why the last one was refused, and the days that stopped a delete. */
internal data class CrewSheetSteps(
    val busy: String?,
    val problem: String?,
    val inUse: List<CrewTeamDayDto>,
)

/** A first and a last day, empty until picked. [open]: until further notice, so no last day. */
data class CrewStretch(
    val from: String = "",
    val to: String = "",
    val open: Boolean = false,
) : Serializable {
    private companion object {
        const val serialVersionUID = 1L
    }
}

/** Hours of one stretch of a day. */
data class CrewSpan(
    val start: String,
    val end: String,
) : Serializable {
    private companion object {
        const val serialVersionUID = 1L
    }
}

data class CrewPoint(
    val latitude: Double,
    val longitude: Double,
) : Serializable {
    private companion object {
        const val serialVersionUID = 1L
    }
}

private fun List<CrewStretch>.json() =
    JSONArray(map { JSONObject().put("from", it.from).put("to", if (it.open) JSONObject.NULL else it.to) })

data class CrewTeamDraft(
    val id: String,
    /** As read; null: it is a new team. */
    val updatedAt: String? = null,
    val name: String = "",
    val people: List<String> = emptyList(),
    val equipment: List<String> = emptyList(),
    val work: List<String> = emptyList(),
    /** Work with a last day: the date, or empty until one is picked. */
    val lasts: Map<String, String> = emptyMap(),
    val reachM: Int = 0,
    /** As typed. Never filled in with a number of ours. */
    val minutes: String = "",
    val anyDay: Boolean = true,
    /** Weekday 1 (Monday) to 7. */
    val hours: Map<Int, List<CrewSpan>> = emptyMap(),
    val daysOff: List<CrewStretch> = emptyList(),
    val hasArea: Boolean = false,
    /** The middle of the area; null until an address is picked. */
    val center: CrewPoint? = null,
    val typed: String = "",
    val radiusM: Int = USUAL_RADIUS,
) : Serializable {
    /** What still has to be filled in; null when it can be sent. The server says the rest. */
    val missing: String?
        get() =
            when {
                name.isBlank() -> "Name the team."
                work.any { lasts[it] == "" } -> "Pick the last date, or no end date."
                daysOff.any { it.from.isEmpty() || it.to.isEmpty() } -> "Pick both dates of each time off, or remove it."
                hasArea && center == null -> "Pick the area's address from the list."
                minutes.toIntOrNull() == null -> "Say how many minutes from one street to the next."
                else -> null
            }

    fun body(): JSONObject {
        val body =
            JSONObject()
                .put("name", name.trim())
                .put("people", JSONArray(people))
                .put("equipment_ids", JSONArray(equipment))
                .put("work", JSONArray(work.map { JSONObject().put("service", it).put("until", lasts[it] ?: JSONObject.NULL) }))
                .put("hours", if (anyDay) JSONObject.NULL else hoursJson())
                .put("days_off", daysOff.json())
                .put("area", areaJson() ?: JSONObject.NULL)
                .put("reach_m", reachM)
                .put("minutes_between", minutes.toIntOrNull() ?: JSONObject.NULL)
        return if (updatedAt == null) body.put("id", id) else body.put("updated_at", updatedAt)
    }

    private fun areaJson(): JSONObject? =
        center?.takeIf { hasArea }?.let {
            JSONObject().put("latitude", it.latitude).put("longitude", it.longitude).put("radius_m", radiusM)
        }

    private fun hoursJson() =
        JSONObject().also { all ->
            hours.filterValues { it.isNotEmpty() }.forEach { (day, spans) ->
                all.put("$day", JSONArray(spans.map { JSONObject().put("start", it.start).put("end", it.end) }))
            }
        }

    companion object {
        const val USUAL_RADIUS = 5000
        private const val serialVersionUID = 1L

        fun new() = CrewTeamDraft(id = UUID.randomUUID().toString())

        fun of(team: CrewTeamDto) =
            CrewTeamDraft(
                id = team.id,
                updatedAt = team.updatedAt,
                name = team.name,
                people = team.people.map { it.id },
                equipment = team.equipmentIds,
                work = team.work.map { it.service },
                lasts = team.work.mapNotNull { work -> work.until?.let { work.service to it } }.toMap(),
                reachM = team.reachM,
                minutes = team.minutesBetween.toString(),
                anyDay = team.hours == null,
                hours =
                    team.hours.orEmpty().mapNotNull { (day, spans) ->
                        day.toIntOrNull()?.let { number -> number to spans.map { CrewSpan(it.start, it.end) } }
                    }.toMap(),
                daysOff = team.daysOff.map { CrewStretch(it.from, it.to.orEmpty()) },
                hasArea = team.area != null,
                center = team.area?.let { CrewPoint(it.latitude, it.longitude) },
                radiusM = team.area?.radiusM ?: USUAL_RADIUS,
            )
    }
}

data class CrewEquipmentDraft(
    val id: String,
    val isNew: Boolean,
    val name: String = "",
    val vehicle: Boolean = true,
    val out: List<CrewStretch> = emptyList(),
) : Serializable {
    val missing: String?
        get() =
            when {
                name.isBlank() -> "Give it a name."
                out.any { it.from.isEmpty() || (!it.open && it.to.isEmpty()) } -> "Pick the dates it is out, or remove them."
                else -> null
            }

    fun body(): JSONObject {
        val body = JSONObject().put("name", name.trim()).put("kind", if (vehicle) "vehicle" else "equipment").put("out", out.json())
        return if (isNew) body.put("id", id) else body
    }

    companion object {
        private const val serialVersionUID = 1L

        fun new() = CrewEquipmentDraft(id = UUID.randomUUID().toString(), isNew = true)

        fun of(one: CrewEquipmentDto) =
            CrewEquipmentDraft(
                one.id,
                false,
                one.name,
                one.kind == "vehicle",
                one.out.map { CrewStretch(it.from, it.to.orEmpty(), it.to == null) },
            )
    }
}

/** A river or a road: its name, the extra minutes, and its line, drawn by tapping along it. */
data class CrewBarrierDraft(
    val id: String,
    val isNew: Boolean,
    val name: String = "",
    val minutes: String = "",
    val line: List<CrewPoint> = emptyList(),
) : Serializable {
    val missing: String?
        get() =
            when {
                name.isBlank() -> "Name the barrier."
                minutes.toIntOrNull() == null -> "Say how many minutes longer the way around takes."
                line.size < 2 -> "Draw its line: tap the map at both ends at least."
                else -> null
            }

    fun body(): JSONObject {
        val body =
            JSONObject()
                .put("name", name.trim())
                .put("minutes", minutes.toIntOrNull() ?: 0)
                .put("line", JSONArray(line.map { JSONArray().put(it.latitude).put(it.longitude) }))
        return if (isNew) body.put("id", id) else body
    }

    companion object {
        private const val serialVersionUID = 1L

        fun new() = CrewBarrierDraft(id = UUID.randomUUID().toString(), isNew = true)

        fun of(one: CrewBarrierDto) =
            CrewBarrierDraft(
                one.id,
                false,
                one.name,
                one.minutes.toString(),
                one.line.mapNotNull { point -> if (point.size == 2) CrewPoint(point[0], point[1]) else null },
            )
    }
}
