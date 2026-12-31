package app.pantopus.android.ui.screens.crewday.crew

import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.crewday.CrewDayForm
import app.pantopus.android.ui.screens.crewday.crewCents
import app.pantopus.android.ui.screens.crewday.crewDollarsTyped
import org.json.JSONArray
import org.json.JSONObject

private const val STANDARD = "standard"
private const val EXTENDED = "extended"

/** One of the two packages as typed: its price and its minutes of work; [label] as a saved day names it. */
data class CrewDayPackRow(
    val pack: String,
    val id: String? = null,
    val label: String = "",
    val price: String = "",
    val minutes: String = "",
) {
    val empty: Boolean get() = price.isBlank() && minutes.isBlank()
}

/** A crew's packages of one kind of work, and what it can do where neither fits, as typed. */
data class CrewDayPacks(
    val standard: CrewDayPackRow = CrewDayPackRow(STANDARD),
    val extended: CrewDayPackRow = CrewDayPackRow(EXTENDED),
    val otherId: String? = null,
    val between: String = "",
    val can: Set<String> = emptySet(),
    val covered: Boolean = false,
) {
    val rows: List<CrewDayPackRow> get() = listOf(standard, extended)

    fun with(row: CrewDayPackRow): CrewDayPacks = if (row.pack == STANDARD) copy(standard = row) else copy(extended = row)

    /** The price options a day sends: the packages that are filled in, and always what the crew does where none fits. */
    fun options(asks: List<String>): List<CrewDayOptionDto> =
        rows.filterNot { it.empty }.map {
            CrewDayOptionDto(id = it.id, pack = it.pack, priceCents = crewCents(it.price), workMinutes = it.minutes.trim().toIntOrNull())
        } +
            CrewDayOptionDto(
                id = otherId,
                pack = CrewDayForm.OTHER_PACKAGE,
                between = between.trim().toIntOrNull(),
                can = (asks + can).distinct().associateWith { it in can },
                covered = covered,
            )

    /** What still stops it from going out; null: nothing the app can tell. The server checks the bounds. */
    val missing: String?
        get() =
            when {
                rows.all { it.empty } -> "Fill in at least one of the two packages."
                rows.any { it.price.isBlank() != it.minutes.isBlank() } -> "Each package needs its price and its minutes, or neither."
                rows.any { !it.empty && crewCents(it.price) == null } -> "Enter each price as dollars, like 180 or 180.50."
                between.trim().toIntOrNull() == null -> "Say how many minutes it takes to get to the next stop."
                else -> null
            }

    /** After a save the server knows each package by an id. */
    fun named(options: List<CrewDayOptionDto>): CrewDayPacks {
        fun id(pack: String) = options.firstOrNull { it.pack == pack }?.id
        return copy(
            standard = standard.copy(id = id(STANDARD) ?: standard.id),
            extended = extended.copy(id = id(EXTENDED) ?: extended.id),
            otherId = id(CrewDayForm.OTHER_PACKAGE) ?: otherId,
        )
    }

    fun keep(): JSONObject =
        JSONObject()
            .put("standard", standard.keep())
            .put("extended", extended.keep())
            .put("other_id", otherId)
            .put("between", between)
            .put("can", JSONArray(can.toList()))
            .put("covered", covered)

    companion object {
        /** The packages a saved day or a saved form has; null: it names its own prices. */
        fun of(options: List<CrewDayOptionDto>): CrewDayPacks? {
            if (options.none { it.pack != null }) return null

            fun row(pack: String) =
                options.firstOrNull { it.pack == pack }?.let {
                    CrewDayPackRow(pack, it.id, it.label, crewDollarsTyped(it.priceCents), it.workMinutes?.toString().orEmpty())
                } ?: CrewDayPackRow(pack)
            val other = options.firstOrNull { it.pack == CrewDayForm.OTHER_PACKAGE }
            return CrewDayPacks(
                standard = row(STANDARD),
                extended = row(EXTENDED),
                otherId = other?.id,
                between = other?.between?.toString().orEmpty(),
                can = other?.can.orEmpty().filterValues { it }.keys,
                covered = other?.covered == true,
            )
        }

        fun read(saved: JSONObject): CrewDayPacks {
            fun row(pack: String): CrewDayPackRow {
                val at = saved.getJSONObject(pack)
                return CrewDayPackRow(
                    pack,
                    at.optString("id").ifEmpty { null },
                    at.optString("label"),
                    at.optString("price"),
                    at.optString("minutes"),
                )
            }
            val can = saved.getJSONArray("can")
            return CrewDayPacks(
                standard = row(STANDARD),
                extended = row(EXTENDED),
                otherId = saved.optString("other_id").ifEmpty { null },
                between = saved.optString("between"),
                can = List(can.length()) { can.getString(it) }.toSet(),
                covered = saved.optBoolean("covered"),
            )
        }
    }
}

private fun CrewDayPackRow.keep(): JSONObject = JSONObject().put("id", id).put("label", label).put("price", price).put("minutes", minutes)
