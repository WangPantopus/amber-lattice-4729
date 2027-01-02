package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.crewday.CrewDayForm
import org.json.JSONArray
import org.json.JSONObject

/** These parts of a day as [day] was read: with the number of homes its crew set, not how many fit right now, which moves by itself. */
private fun Map<CrewDayFormPart, String>.asRead(day: CrewDayEditorUi): Map<CrewDayFormPart, String> =
    this + (CrewDayFormPart.Homes to "${day.wantedHomes ?: day.form.capacity}")

/** What of the form belongs together: it is compared, sent and taken over as one. [keys]: the server's names; [words]: for a sentence. */
internal enum class CrewDayFormPart(
    val keys: List<String>,
    val words: String,
) {
    Service(listOf("service"), "the service"),
    Place(listOf("street_label", "city", "state", "center", "radius_m"), "the street"),
    Time(
        listOf("service_date", "window_start", "window_end", "booking_closes_at", "busy", "rain_date"),
        "the date and hours",
    ),
    Homes(listOf("capacity"), "how many homes"),
    Sure(listOf("commitment", "min_homes", "decide_by"), "how it goes ahead"),
    Found(listOf("discoverable"), "who finds it"),
    Reply(listOf("reply_hours"), "the time to answer"),
    Prices(listOf("price_options", "minutes_per_home"), "the prices"),
    Extras(listOf("add_ons"), "the extras"),
    Tax(listOf("tax_rate_bp", "not_taxed"), "the sales tax"),
    Work(listOf("included", "excluded", "outside_only"), "what's included"),
    Note(listOf("prep_note"), "the note to homes"),
    Team(emptyList(), "the team"),

    /** Which fields may still change. Nobody types it: it says that the day has opened meanwhile. */
    Open(emptyList(), ""),
}

/** Each part as it stands, to compare. Prices as they are typed, so that none counts as changed only because it can't be read yet. */
internal fun CrewDayEditorUi.parts(): Map<CrewDayFormPart, String> {
    val sent = form.json()
    return CrewDayFormPart.entries.associateWith { part ->
        when (part) {
            CrewDayFormPart.Prices -> packs?.keep()?.toString() ?: "${JSONArray(homes.map { it.keep() })} ${form.minutesPerHome}"
            CrewDayFormPart.Extras -> JSONArray(extras.map { it.keep() }).toString()
            CrewDayFormPart.Tax -> "${tax.trim()} ${form.notTaxed}"
            CrewDayFormPart.Team -> "${form.teamId} ${form.equipmentIds} $replacingTeam"
            CrewDayFormPart.Open -> editable.toString()
            else -> part.keys.joinToString("\n") { sent.opt(it).toString() }
        }
    }
}

private fun CrewDayEditorUi.may(part: CrewDayFormPart): Boolean = part.keys.isEmpty() || part.keys.any(::can)

/** This form with the [part] of [other] in it. */
private fun CrewDayEditorUi.with(
    part: CrewDayFormPart,
    other: CrewDayEditorUi,
): CrewDayEditorUi {
    val its = other.form
    return when (part) {
        CrewDayFormPart.Service -> copy(form = form.copy(service = its.service))
        CrewDayFormPart.Place ->
            copy(
                street = other.street,
                form = form.placeOf(its),
            )
        CrewDayFormPart.Time -> copy(otherWork = other.otherWork, form = form.timesOf(its))
        CrewDayFormPart.Homes -> copy(form = form.copy(capacity = its.capacity))
        CrewDayFormPart.Sure -> copy(form = form.copy(conditional = its.conditional, minHomes = its.minHomes, decideBy = its.decideBy))
        CrewDayFormPart.Found -> copy(form = form.copy(discoverable = its.discoverable))
        CrewDayFormPart.Reply -> copy(form = form.copy(replyHours = its.replyHours))
        CrewDayFormPart.Prices ->
            copy(
                homes = other.homes,
                packs = other.packs,
                ownPriced = other.ownPriced,
                form = form.copy(minutesPerHome = its.minutesPerHome),
            )
        CrewDayFormPart.Extras -> copy(extras = other.extras)
        CrewDayFormPart.Tax -> copy(tax = other.tax, form = form.copy(notTaxed = its.notTaxed))
        CrewDayFormPart.Work -> copy(form = form.copy(included = its.included, excluded = its.excluded, outsideOnly = its.outsideOnly))
        CrewDayFormPart.Note -> copy(form = form.copy(prepNote = its.prepNote))
        CrewDayFormPart.Team ->
            copy(replacingTeam = other.replacingTeam, form = form.copy(teamId = its.teamId, equipmentIds = its.equipmentIds))
        CrewDayFormPart.Open -> this
    }
}

/** The form with its prices and tax as they were typed. */
internal fun CrewDayEditorUi.typedForm(): CrewDayForm =
    form.copy(
        taxRateBp = taxRateBp ?: 0,
        priceOptions =
            packs?.options(packNames?.can.orEmpty().map { it.key })
                ?: homes.map { it.copy(said = it.said?.withTax(form.notTaxed)).option() },
        // With packages no minutes are said for the day: each package says its own.
        minutesPerHome = form.minutesPerHome.takeIf { packs == null },
        addOns = extras.map { it.option() },
    )

/** The lines have their own ids now: the next save changes them instead of adding them again. */
internal fun CrewDayEditorUi.named(day: CrewDayDetailDto): CrewDayEditorUi =
    copy(
        homes = if (packs == null) homes.named(day.priceOptions) else homes,
        packs = packs?.named(day.priceOptions.orEmpty()),
        extras = extras.named(day.addOns),
    )

private fun List<CrewDayPriceLine>.named(options: List<CrewDayOptionDto>?): List<CrewDayPriceLine> =
    mapIndexed { at, line ->
        options?.getOrNull(at)?.let { line.copy(id = it.id ?: line.id, usual = it.usual, said = null, tripSaid = false) } ?: line
    }

/** The form after somebody else changed the day, and what there is to say about it. */
internal class CrewDayFormMet(
    val ui: CrewDayEditorUi,
    val text: String?,
)

/**
 * What the form was when it was read, beside what is typed now. So a save sends only what this person changed, and a change that somebody
 * else made meanwhile is seen before anything is sent. It stays with what is typed, also after the app was closed.
 */
internal class CrewDayFormRead(
    private val kept: SavedStateHandle,
) {
    val known: Boolean get() = kept.contains(THEIRS) && kept.contains(MINE)

    /** [theirs]: the day as the server has it. [mine]: the page beside it, where nothing is left to send. */
    fun begin(
        theirs: CrewDayEditorUi,
        mine: CrewDayEditorUi = theirs,
        version: String? = null,
    ) {
        kept[THEIRS] = theirs.parts().asRead(theirs).keep()
        kept[MINE] = mine.parts().keep()
        kept[VERSION] = version
        kept.remove<String>(SENT)
        kept.remove<String>(SENT_AS)
    }

    /**
     * The form as it opens. [typed]: what stood in it when the app was closed behind it; the day may have been changed since, by somebody
     * else or by a save of this page whose answer never came.
     */
    fun opened(
        fresh: CrewDayEditorUi,
        proposed: CrewDayEditorUi,
        typed: CrewDayEditorUi?,
        version: String?,
        saved: Boolean,
    ): CrewDayFormMet {
        if (typed == null || !known) {
            begin(fresh, version = version)
            return CrewDayFormMet(typed ?: proposed, null)
        }
        if (!saved) return CrewDayFormMet(typed, null)
        val mine = typed.knowing(fresh, heard(fresh, typed))
        return meet(fresh, proposed, mine, version) ?: CrewDayFormMet(mine, null)
    }

    /** What is about to be sent. Its answer may never come, and then only this tells the person's own save from somebody else's. */
    fun sending(
        ui: CrewDayEditorUi,
        changed: Set<CrewDayFormPart>,
    ) {
        kept[SENT] = ui.parts().filterKeys { it in changed }.keep()
        kept[SENT_AS] = ui.saidParts().filterKeys { it in changed }.keep()
    }

    /**
     * What of a save without an answer the day has now: it got there, so it is nobody else's change, and it isn't sent again unless it was
     * changed since. Gives those parts.
     */
    fun heard(
        theirs: CrewDayEditorUi,
        mine: CrewDayEditorUi,
    ): Set<CrewDayFormPart> {
        val sent = read(SENT_AS) ?: return emptySet()
        val now = theirs.saidParts().asRead(theirs)
        val stands = theirs.parts().asRead(theirs)
        val own = stands.unlike(THEIRS).filter { sent.has(it.name) && sameSaid(sent.getString(it.name), now.getValue(it)) }.toSet()
        if (own.isEmpty()) return own
        val typed = mine.parts()
        val named = mine.knowing(theirs, own).parts()
        val asSent = read(SENT)
        kept.remove<String>(VERSION)
        take(THEIRS, own.associateWith { stands.getValue(it) })
        take(MINE, own.associateWith { if (typed[it] == asSent?.optString(it.name)) named.getValue(it) else SINCE })
        return own
    }

    /** What this person changed since. */
    fun changed(ui: CrewDayEditorUi): Set<CrewDayFormPart> = ui.parts().unlike(MINE)

    /**
     * Null: the day is as it was read. Else the form as the day is now, with this person's own changes on it: nothing typed is lost, except
     * what an open day doesn't let anybody change, and the sentence says so. [proposed]: [theirs] with what the app fills in by itself.
     */
    fun meet(
        theirs: CrewDayEditorUi,
        proposed: CrewDayEditorUi,
        mine: CrewDayEditorUi,
        version: String?,
    ): CrewDayFormMet? {
        val unlike = theirs.parts().asRead(theirs).unlike(THEIRS)
        // The same version: nobody saved the form since, whatever looks different. Only whether it opened isn't in it.
        val moved = if (version != null && version == kept.get<String>(VERSION)) unlike intersect setOf(CrewDayFormPart.Open) else unlike
        if (moved.isEmpty()) return null
        val own = changed(mine)
        val (stays, goes) = own.partition(theirs::may)
        val page =
            proposed.copy(
                packNames = mine.packNames,
                jobs = mine.jobs,
                calendarTimes = mine.calendarTimes,
                pilotDay = mine.pilotDay,
                rainDay = mine.rainDay,
                look = mine.look,
                rainLook = mine.rainLook,
            )
        begin(theirs, version = version)
        return CrewDayFormMet(stays.fold(page) { ui, part -> ui.with(part, mine) }, said(stays.filter { it in moved }, goes))
    }

    private fun said(
        both: List<CrewDayFormPart>,
        goes: List<CrewDayFormPart>,
    ): String =
        listOfNotNull(
            "This day was changed while you had it open. Nothing is saved yet.",
            "What you typed is still here, and the rest shows the day as it is now.",
            both.words()?.let { "Somebody else changed this too: $it. This page shows yours, and saving keeps yours." },
            goes.words()?.let { "This can't change on an open day any more: $it." },
            "Check it, then save again.",
        ).joinToString(" ")

    private fun List<CrewDayFormPart>.words(): String? = takeIf { it.isNotEmpty() }?.joinToString(", ") { it.words }

    private fun Map<CrewDayFormPart, String>.keep(): String =
        JSONObject().also { all -> forEach { (part, text) -> all.put(part.name, text) } }.toString()

    private fun Map<CrewDayFormPart, String>.unlike(key: String): Set<CrewDayFormPart> {
        val before = read(key) ?: return emptySet()
        return filter { (part, text) -> before.optString(part.name) != text }.keys
    }

    private fun read(key: String): JSONObject? = kept.get<String>(key)?.let(::JSONObject)

    private fun take(
        key: String,
        parts: Map<CrewDayFormPart, String>,
    ) {
        kept[key] = (read(key) ?: JSONObject()).also { all -> parts.forEach { (part, text) -> all.put(part.name, text) } }.toString()
    }

    private companion object {
        const val VERSION = "crewDay.formVersion"

        /** What was sent last: as it was typed, and as the server can be compared with. */
        const val SENT = "crewDay.formSent"
        const val SENT_AS = "crewDay.formSentAs"

        /** No part reads like this: it was changed after it was sent. */
        const val SINCE = "\u0000"
        const val THEIRS = "crewDay.formTheirs"
        const val MINE = "crewDay.formMine"
    }
}
