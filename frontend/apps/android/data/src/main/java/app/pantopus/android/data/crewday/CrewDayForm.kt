package app.pantopus.android.data.crewday

import app.pantopus.android.data.api.models.crewday.CrewDayBusyDto
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.api.models.crewday.CrewDayPointDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.data.api.models.crewday.CrewDaySameWork
import app.pantopus.android.data.api.models.crewday.CrewDayTemplateDto
import app.pantopus.android.data.api.models.crewday.CrewDayTripDto
import app.pantopus.android.data.api.models.crewday.CrewDayTripTermsDto
import org.json.JSONArray
import org.json.JSONObject

/**
 * The form a day is made and changed with. Dates are the day's own ("2027-01-14"), hours "08:00". It is sent as JSON with
 * its nulls, since an empty field and one left out aren't the same to the server ("no minutes for a home" clears them).
 */
data class CrewDayForm(
    val service: String = "",
    val streetLabel: String = "",
    val city: String = "",
    val state: String = "",
    val center: CrewDayPointDto? = null,
    val radiusM: Int = 400,
    val serviceDate: String = "",
    val windowStart: String = "08:00",
    val windowEnd: String = "14:00",
    val capacity: Int = 5,
    val bookingClosesAt: String? = null,
    val conditional: Boolean = false,
    val minHomes: Int = 3,
    val decideBy: String? = null,
    val discoverable: Boolean = false,
    val minutesPerHome: Int? = null,
    val busy: List<CrewDayBusyDto> = emptyList(),
    /** The backup date, or empty for none; its hours are the visit's own unless changed. */
    val rainDate: String = "",
    val rainStart: String = "",
    val rainEnd: String = "",
    val replyHours: Int = 24,
    val taxRateBp: Int = 0,
    /** The crew's own word that this work isn't taxed; a rate of 0 alone says nothing. */
    val notTaxed: Boolean = false,
    val included: List<String> = emptyList(),
    val excluded: List<String> = listOf("Repairs need separate approval"),
    val outsideOnly: Boolean = true,
    val prepNote: String = "",
    val priceOptions: List<CrewDayOptionDto> =
        listOf(CrewDayOptionDto(label = "One story"), CrewDayOptionDto(label = "Two stories", needsLook = true)),
    val addOns: List<CrewDayOptionDto> = emptyList(),
    /** Which team goes, and what of its things; null: not said, which the server reads as the usual. */
    val teamId: String? = null,
    val equipmentIds: List<String>? = null,
    /** Added only to the checked copy being submitted. A separate explicit choice clears saved conditions. */
    val conditions: CrewDayTripTermsDto? = null,
    val clearConditions: Boolean = false,
    val needsHomes: Boolean = true,
) {
    /** The whole form, or only the [fields] an open day may still change. */
    @Suppress("LongMethod")
    fun json(fields: List<String>? = null): JSONObject {
        val all =
            linkedMapOf<String, Any?>(
                "service" to service,
                "street_label" to streetLabel.trim(),
                "city" to city,
                "state" to state,
                "center" to center?.let { JSONObject().put("latitude", it.latitude).put("longitude", it.longitude) },
                "radius_m" to radiusM,
                "service_date" to serviceDate,
                "window_start" to windowStart,
                "window_end" to windowEnd,
                "capacity" to capacity,
                "booking_closes_at" to bookingClosesAt,
                "commitment" to if (conditional) "conditional" else "guaranteed",
                "min_homes" to minHomes.takeIf { needsHomes },
                "decide_by" to decideBy.takeIf { conditional && conditions?.minProceedsCents == null },
                "discoverable" to discoverable,
                "minutes_per_home" to minutesPerHome,
                "busy" to JSONArray(busy.map { JSONObject().put("start", it.start).put("end", it.end) }),
                "rain_date" to rainDate.takeIf(String::isNotEmpty)?.let { rainJson() },
                "reply_hours" to replyHours,
                "tax_rate_bp" to taxRateBp,
                "not_taxed" to (notTaxed && taxRateBp == 0),
                "included" to JSONArray(included.map(String::trim).filter(String::isNotEmpty)),
                "excluded" to JSONArray(excluded.map(String::trim).filter(String::isNotEmpty)),
                "outside_only" to outsideOnly,
                "prep_note" to prepNote.trim(),
                "price_options" to JSONArray(priceOptions.map(::optionJson)),
                "add_ons" to JSONArray(addOns.map(::optionJson)),
            )
        return JSONObject().also { body ->
            all.filterKeys { fields == null || it in fields }.forEach { (key, value) -> body.put(key, value ?: JSONObject.NULL) }
            if (fields == null) teamInto(body)
            if (fields == null || "worth" in fields) {
                if (clearConditions) body.put("worth", JSONObject.NULL)
                conditions?.let { body.put("worth", it.privateTerms()) }
            }
        }
    }

    /** The team and its things, which stay changeable after the form's own fields are not. */
    fun teamInto(body: JSONObject): JSONObject {
        teamId?.let { body.put("team_id", it) }
        equipmentIds?.let { body.put("equipment_ids", JSONArray(it)) }
        return body
    }

    /** What the date check is told while [team] is being planned. */
    fun teamQuery(team: String): Map<String, String> =
        buildMap {
            put("team_id", team)
            put("service", service)
            put("radius_m", "$radiusM")
            equipmentIds?.let { put("equipment_ids", it.joinToString(",")) }
            center?.let {
                put("latitude", "${it.latitude}")
                put("longitude", "${it.longitude}")
            }
        }

    private fun rainJson(): JSONObject =
        JSONObject()
            .put("date", rainDate)
            .put("window_start", rainStart.ifEmpty { windowStart })
            .put("window_end", rainEnd.ifEmpty { windowEnd })

    /** What an offer for a street that asked says: its street, service and place come from the request. */
    fun offer(
        note: String,
        hours: Int,
    ): JSONObject =
        teamInto(json(OFFERED)).put("note", note.trim()).put("hours", hours).apply {
            if (conditions?.acceptsItself == true) getJSONObject("worth").put("accepts_itself", true)
        }

    /** What a template keeps: nothing about a street, a date or a home. */
    fun template(): JSONObject =
        // Said for each day, never by a template.
        copy(priceOptions = priceOptions.map { it.copy(said = null, trip = null, tripSaid = false) }).json(KEPT)

    /** This form with a service's saved prices and work; its own street, date and hours stay. */
    fun using(template: CrewDayTemplateDto): CrewDayForm =
        copy(
            taxRateBp = template.taxRateBp,
            // Said for each day, never by a template.
            notTaxed = notTaxed && template.taxRateBp == 0,
            included = template.included,
            excluded = template.excluded,
            outsideOnly = template.outsideOnly,
            prepNote = template.prepNote.orEmpty(),
            capacity = template.capacity ?: capacity,
            radiusM = template.radiusM ?: radiusM,
            minutesPerHome = template.minutesPerHome ?: minutesPerHome,
            priceOptions = template.priceOptions.map { it.copy(id = null, usual = null) },
            addOns = template.addOns.map { it.copy(id = null) },
        )

    /** At these hours; with another start its deadlines are worked out anew. */
    fun at(
        start: String,
        end: String,
    ): CrewDayForm {
        val moved = start != windowStart
        return copy(
            windowStart = start,
            windowEnd = end,
            decideBy = decideBy.takeUnless { moved },
            bookingClosesAt = bookingClosesAt.takeUnless { moved },
        )
    }

    /** Every field as it stands, to come back to after the app was closed; [kept] reads it. Prices are kept as typed, elsewhere. */
    fun keep(): JSONObject =
        copy(conditions = null, clearConditions = false, needsHomes = true).json()
            .put("conditional", conditional)
            .put("decide_by", decideBy ?: JSONObject.NULL)
            .put("included", JSONArray(included))
            .put("excluded", JSONArray(excluded))
            .put("prep_note", prepNote)
            .put("street_label", streetLabel)

    /** This form with what [keep] wrote. */
    fun kept(saved: JSONObject): CrewDayForm {
        fun words(key: String): String? = if (saved.isNull(key)) null else saved.optString(key)

        fun lines(key: String): List<String> = saved.optJSONArray(key)?.let { list -> List(list.length()) { list.getString(it) } }.orEmpty()
        val jobs = saved.optJSONArray("busy")
        val rain = saved.optJSONObject("rain_date")
        return copy(
            service = words("service").orEmpty(),
            streetLabel = words("street_label").orEmpty(),
            city = words("city").orEmpty(),
            state = words("state").orEmpty(),
            center = saved.optJSONObject("center")?.let { CrewDayPointDto(it.getDouble("latitude"), it.getDouble("longitude")) },
            radiusM = saved.optInt("radius_m", radiusM),
            serviceDate = words("service_date").orEmpty(),
            windowStart = words("window_start") ?: windowStart,
            windowEnd = words("window_end") ?: windowEnd,
            capacity = saved.optInt("capacity", capacity),
            bookingClosesAt = words("booking_closes_at"),
            conditional = saved.optBoolean("conditional"),
            minHomes = saved.optInt("min_homes", minHomes),
            decideBy = words("decide_by"),
            notTaxed = saved.optBoolean("not_taxed"),
            discoverable = saved.optBoolean("discoverable"),
            minutesPerHome = if (saved.isNull("minutes_per_home")) null else saved.optInt("minutes_per_home"),
            busy =
                List(jobs?.length() ?: 0) { at ->
                    val job = jobs?.optJSONObject(at)
                    CrewDayBusyDto(job?.optString("start").orEmpty(), job?.optString("end").orEmpty())
                },
            rainDate = rain?.optString("date").orEmpty(),
            rainStart = rain?.optString("window_start").orEmpty(),
            rainEnd = rain?.optString("window_end").orEmpty(),
            replyHours = saved.optInt("reply_hours", replyHours),
            included = lines("included"),
            excluded = lines("excluded"),
            outsideOnly = saved.optBoolean("outside_only"),
            prepNote = words("prep_note").orEmpty(),
            teamId = words("team_id"),
            equipmentIds = saved.optJSONArray("equipment_ids")?.let { list -> List(list.length()) { list.getString(it) } },
        )
    }

    /** A package says only its price and minutes; `other` says what the crew can do. */
    private fun packageJson(option: CrewDayOptionDto): JSONObject =
        JSONObject()
            .put("package", option.pack)
            .also { json ->
                option.id?.let { json.put("id", it) }
                if (option.pack == OTHER_PACKAGE) {
                    json
                        .put("between", option.between ?: JSONObject.NULL)
                        .put("can", JSONObject(option.can.orEmpty()))
                        .put("covered", option.covered == true)
                } else {
                    json
                        .put("price_cents", option.priceCents ?: JSONObject.NULL)
                        .put("work_minutes", option.workMinutes ?: JSONObject.NULL)
                }
            }

    private fun optionJson(option: CrewDayOptionDto): JSONObject {
        if (option.pack != null) return packageJson(option)
        return JSONObject()
            .put("label", option.label.trim())
            .put("needs_look", option.needsLook)
            .put("price_cents", option.priceCents.takeUnless { option.needsLook } ?: JSONObject.NULL)
            .also { json ->
                option.id?.let { json.put("id", it) }
                option.usualItemId?.takeUnless { option.needsLook }?.let { json.put("usual_item_id", it) }
                option.said?.let { json.put("same_work", if (it.yes) sameWorkJson(it) else JSONObject.NULL) }
                // A price of a new day has no trip at the server yet.
                if (option.tripSaid || (option.id == null && option.trip != null)) json.put("trip", tripJson(option.trip))
            }
    }

    private fun sameWorkJson(said: CrewDaySameWork): JSONObject =
        JSONObject().put("price_cents", said.priceCents).put("tax", said.tax ?: JSONObject.NULL)

    private fun tripJson(trip: CrewDayTripDto?): Any =
        trip?.let {
            JSONObject()
                .put("drive_minutes", it.driveMinutes ?: JSONObject.NULL)
                .put("setup_minutes", it.setupMinutes ?: JSONObject.NULL)
        } ?: JSONObject.NULL

    /** What counts for whether a discount is worth it: the work, how it goes ahead, and the prices that are compared. */
    fun worth(): JSONObject = copy(priceOptions = priceOptions.filter { it.compared }).json(COUNTED)

    companion object {
        const val OTHER_PACKAGE = "other"

        private val KEPT =
            listOf(
                "price_options", "add_ons", "included", "excluded", "outside_only", "prep_note", "tax_rate_bp", "capacity", "radius_m",
                "minutes_per_home", "worth",
            )
        private val COUNTED =
            listOf(
                "service",
                "tax_rate_bp",
                "not_taxed",
                "commitment",
                "min_homes",
                "capacity",
                "minutes_per_home",
                "price_options",
            )
        private val OFFERED =
            KEPT + listOf("service_date", "window_start", "window_end", "commitment", "min_homes", "rain_date", "not_taxed")

        /** A blank form for the crew's first service, or for a street that asked ([request]). */
        fun blank(
            list: CrewDayListDto,
            request: CrewDayRequestDto?,
        ): CrewDayForm {
            val service = list.services.firstOrNull { it.key == request?.service } ?: list.services.firstOrNull()
            val blank = CrewDayForm(service = service?.key.orEmpty(), included = service?.included.orEmpty())
            return request?.let {
                blank.copy(streetLabel = it.streetLabel, city = it.city, state = it.state, center = it.center)
            } ?: blank
        }

        /** A saved day, to change it or ([repeat]) to start another like it: a new date and its hours, not its old jobs. */
        fun of(
            day: CrewDayDetailDto,
            repeat: Boolean,
        ): CrewDayForm {
            val conditional = day.commitment == "conditional"

            fun options(list: List<CrewDayOptionDto>?) = list.orEmpty().map { if (repeat) it.copy(id = null, usual = null) else it }
            return CrewDayForm(
                teamId = day.team?.id,
                equipmentIds = day.team?.equipment?.map { it.id }?.sorted(),
                service = day.service,
                streetLabel = day.streetLabel,
                city = day.city,
                state = day.region,
                center = day.center,
                radiusM = day.radiusM,
                serviceDate = if (repeat) "" else day.serviceDate,
                windowStart = day.windowStart,
                windowEnd = day.windowEnd,
                capacity = day.capacity,
                bookingClosesAt = day.bookingClosesAt.takeUnless { repeat },
                conditional = conditional,
                minHomes = day.minHomes ?: DEFAULT_MINIMUM,
                decideBy = day.decideBy.takeUnless { repeat },
                discoverable = day.discoverable,
                minutesPerHome = day.minutesPerHome,
                busy = if (repeat) emptyList() else day.busy.orEmpty(),
                rainDate = day.rainDate?.date.orEmpty().takeUnless { repeat }.orEmpty(),
                rainStart = day.rainDate?.windowStart.orEmpty(),
                rainEnd = day.rainDate?.windowEnd.orEmpty(),
                replyHours = day.replyHours,
                taxRateBp = day.taxRateBp,
                notTaxed = day.notTaxed == true,
                included = day.included,
                excluded = day.excluded,
                outsideOnly = day.outsideOnly,
                prepNote = day.prepNote.orEmpty(),
                priceOptions = options(day.priceOptions),
                addOns = options(day.addOns),
            )
        }

        private const val DEFAULT_MINIMUM = 3
    }
}

/** Positive integer cents, minutes and selected fixed price ids. Consent is never part of a day or template. */
private fun CrewDayTripTermsDto.privateTerms(): JSONObject =
    JSONObject()
        .put("min_proceeds_cents", minProceedsCents)
        .put("max_stops", maxStops)
        .put("minutes", minutes)
        .put("travel_minutes", travelMinutes)
        .put("stories", stories?.let { JSONArray(it) })
        .put("packages", packages?.let { JSONArray(it) })

/** It stands against one of the crew's own catalog prices. */
val CrewDayOptionDto.compared: Boolean get() = usualItemId != null && !needsLook && priceCents != null

/**
 * What the crew keeps of a price it types, said beside it while it is only a form: the server's own way (rules.js
 * `taxInside`, stripeService.js `percentOfCents`, which rounds Pantopus's fee down). A saved home's share comes from the
 * server ([app.pantopus.android.data.api.models.crewday.CrewDayHomeDto.netCents]).
 */
fun crewKeepsCents(
    totalCents: Int,
    taxRateBp: Int,
    feePct: Double,
): Int {
    val beforeTax = if (taxRateBp > 0) Math.round(totalCents * WHOLE_BP / (WHOLE_BP + taxRateBp)) else totalCents.toLong()
    val fee = Math.floorDiv(beforeTax * Math.round(feePct * PERCENT_BP), WHOLE_BP.toLong())
    return (totalCents - fee).toInt()
}

private const val WHOLE_BP = 10_000.0
private const val PERCENT_BP = 100
