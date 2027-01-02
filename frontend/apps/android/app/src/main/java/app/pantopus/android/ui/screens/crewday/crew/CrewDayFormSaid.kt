package app.pantopus.android.ui.screens.crewday.crew

import app.pantopus.android.ui.screens.crewday.crewCents
import java.time.OffsetDateTime
import java.util.Locale

/** Left to the server, which says something of its own there. */
private const val ANY = "\u001a"
private const val NEXT = "\u001f"
private const val HOUR_LENGTH = 5

/**
 * Each part by what it says alone, to find a save of one's own in the day as the server has it: a price without the id it got there and
 * without what is worked out from it, a time as a moment however it is written, hours without their seconds. [ANY]: not said here.
 */
internal fun CrewDayEditorUi.saidParts(): Map<CrewDayFormPart, String> {
    val plain = parts()
    return CrewDayFormPart.entries.associateWith { part ->
        when (part) {
            CrewDayFormPart.Place -> placeSaid()
            CrewDayFormPart.Time -> timeSaid()
            CrewDayFormPart.Sure ->
                when {
                    !form.conditional -> line("sure", ANY, ANY)
                    cardsDecide -> line("held", form.minHomes, ANY)
                    else -> line("held", form.minHomes, moment(form.decideBy))
                }
            CrewDayFormPart.Prices -> pricesSaid()
            CrewDayFormPart.Extras -> line(extras.map { it.plain() })
            CrewDayFormPart.Tax -> line(taxRateBp ?: tax.trim(), form.notTaxed && taxRateBp == 0)
            CrewDayFormPart.Team -> line(form.teamId ?: ANY, form.equipmentIds?.sorted() ?: ANY)
            else -> plain.getValue(part)
        }
    }
}

/** Whether both say the same, apart from what one of them leaves open. */
internal fun sameSaid(
    one: String,
    other: String,
): Boolean {
    val (a, b) = one.split(NEXT) to other.split(NEXT)
    return a.size == b.size && a.zip(b).all { (x, y) -> x == y || x == ANY || y == ANY }
}

/** The lines and packages of [parts] with the ids they have on the day as it was read: the next save changes them, and adds none again. */
internal fun CrewDayEditorUi.knowing(
    theirs: CrewDayEditorUi,
    parts: Set<CrewDayFormPart>,
): CrewDayEditorUi =
    copy(
        homes = if (CrewDayFormPart.Prices in parts) homes.knowing(theirs.homes) else homes,
        packs = if (CrewDayFormPart.Prices in parts) packs?.named(theirs.packs?.options(emptyList()).orEmpty()) else packs,
        extras = if (CrewDayFormPart.Extras in parts) extras.knowing(theirs.extras) else extras,
    )

private fun List<CrewDayPriceLine>.knowing(theirs: List<CrewDayPriceLine>): List<CrewDayPriceLine> {
    val free = theirs.filter { its -> none { it.id == its.id } }.toMutableList()
    return map { line ->
        val its = free.firstOrNull { line.id == null && it.label.trim() == line.label.trim() }
        if (its == null) line else line.copy(id = its.id).also { free.remove(its) }
    }
}

private fun line(vararg said: Any?): String = said.joinToString(NEXT)

private fun CrewDayPriceLine.plain(): String = listOf(label.trim(), needsLook, cents, usualItemId.takeUnless { needsLook }).toString()

private fun CrewDayPacks.plain(): String {
    val filled = rows.filterNot { it.empty }.map { listOf(it.pack, crewCents(it.price), it.minutes.trim()) }
    return listOf(filled, between.trim(), can.sorted(), covered).toString()
}

private fun CrewDayEditorUi.pricesSaid(): String {
    // An open day's minutes aren't sent: the server may raise them for who has reserved.
    val minutes = form.minutesPerHome?.takeIf { packs == null && can("minutes_per_home") }
    return line(packs?.plain() ?: homes.map { it.plain() }, minutes ?: ANY)
}

private fun CrewDayEditorUi.placeSaid(): String {
    val at = form.center?.let { "%.5f %.5f".format(Locale.ROOT, it.latitude, it.longitude) }
    return line(form.streetLabel.trim(), form.city.trim(), form.state.trim(), at, form.radiusM)
}

private fun CrewDayEditorUi.timeSaid(): String {
    val from = hour(form.windowStart)
    val to = hour(form.windowEnd)
    val backup = listOf(form.rainDate, hour(form.rainStart.ifEmpty { from }), hour(form.rainEnd.ifEmpty { to }))
    val rain = backup.takeIf { form.rainDate.isNotEmpty() }
    return line(form.serviceDate, from, to, moment(form.bookingClosesAt), busySaid(from, to), rain)
}

private fun hour(time: String): String = time.take(HOUR_LENGTH)

/** The other jobs as the server keeps them: those within the window, joined where they overlap. */
private fun CrewDayEditorUi.busySaid(
    from: String,
    to: String,
): String {
    val joined = mutableListOf<Pair<String, String>>()
    form.busy
        .map { hour(it.start) to hour(it.end) }
        .filter { (start, end) -> end > from && start < to }
        .sortedBy { it.first }
        .forEach { (start, end) ->
            val last = joined.lastOrNull()
            if (last != null && start <= last.second) {
                joined[joined.lastIndex] = last.first to maxOf(last.second, end)
            } else {
                joined += start to end
            }
        }
    return joined.toString()
}

/** A moment, however it is written. Without one the server sets its own. */
private fun moment(text: String?): String =
    text?.let { said -> runCatching { OffsetDateTime.parse(said).toInstant().toString() }.getOrDefault(said) } ?: ANY
