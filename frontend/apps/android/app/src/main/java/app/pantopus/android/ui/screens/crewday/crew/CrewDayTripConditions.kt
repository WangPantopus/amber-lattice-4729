package app.pantopus.android.ui.screens.crewday.crew

import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.api.models.crewday.CrewDayTemplateDto
import app.pantopus.android.data.api.models.crewday.CrewDayTripTermsDto
import app.pantopus.android.data.api.models.crewday.tripControls
import app.pantopus.android.data.crewday.CrewDayForm
import app.pantopus.android.ui.screens.crewday.crewCents
import app.pantopus.android.ui.screens.crewday.crewDollarsTyped
import java.time.LocalTime
import java.time.temporal.ChronoUnit

/** What was actually checked. Editing a selected price must not silently bind a different price. */
data class CrewDayTripPrice(
    val id: String,
    val name: String,
    val cents: Int,
    val pack: String?,
    val minutes: Int?,
    val stories: List<Int>?,
)

data class CrewDayTripDraft(
    val proceeds: String = "",
    val asksProceeds: Boolean = false,
    val chooseMinimum: Boolean = false,
    val needHomes: Boolean = true,
    val stops: String = "",
    val minutes: String = "",
    val travel: String = "",
    val stories: Set<Int> = emptySet(),
    val prices: Set<CrewDayTripPrice> = emptySet(),
    val missingPrice: Boolean = false,
    val fromSaved: Boolean = false,
    val templateService: String? = null,
    val clear: Boolean = false,
    val thisOffer: Boolean = false,
) {
    internal val active: Boolean get() = asksProceeds || limits || stories.isNotEmpty() || prices.isNotEmpty()
    private val limits: Boolean get() = stops.isNotBlank() || minutes.isNotBlank() || travel.isNotBlank()

    internal fun terms(offer: Boolean): CrewDayTripTermsDto? {
        val accepted = thisOffer && offer
        if (!active && !accepted) return null
        return CrewDayTripTermsDto(
            minProceedsCents = crewCents(proceeds).takeIf { asksProceeds },
            maxStops = stops.toIntOrNull(),
            minutes = minutes.toIntOrNull(),
            travelMinutes = travel.toIntOrNull(),
            stories = stories.sorted().ifEmpty { null },
            packages = prices.map { it.id }.ifEmpty { null },
            acceptsItself = true.takeIf { accepted },
        )
    }
}

private const val MAX_CENTS = 10_000_000
private const val MIN_ROUTE = 15
private const val TALLEST = 3
private const val MIN_HOMES = 2

/** Stable inside this form. The server replaces each temporary id and returns the saved prices. */
private fun CrewDayEditorUi.priceId(
    index: Int,
    option: CrewDayOptionDto,
): String = option.id?.takeIf(String::isNotBlank) ?: option.pack?.let { "pack-$it" } ?: "price-${homes[index].key}"

internal fun CrewDayEditorUi.fixedPrices(): List<CrewDayTripPrice> =
    typedForm().priceOptions.mapIndexedNotNull { index, option ->
        val cents = option.priceCents?.takeIf { it > 0 && !option.needsLook } ?: return@mapIndexedNotNull null
        val name = option.label.trim().ifEmpty { option.pack.orEmpty().replaceFirstChar { it.uppercase() } }
        val known =
            form.priceOptions.singleOrNull { original ->
                if (option.id != null) original.id == option.id else original.pack == option.pack && original.label == option.label
            }
        CrewDayTripPrice(priceId(index, option), name, cents, option.pack, option.workMinutes, known?.takes?.stories)
    }

internal fun CrewDayEditorUi.availableStories(): List<Int> {
    if (form.service !in setOf("gutter_cleaning", "window_washing")) return emptyList()
    val chosen = trip?.prices.orEmpty()
    val fixed = fixedPrices().filter { chosen.isEmpty() || it in chosen }
    return (1..TALLEST).filter { count ->
        fixed.any { price ->
            price.stories?.contains(count) ?: when (price.pack) {
                "standard" -> count == 1
                "extended" -> count <= 2
                else -> true
            }
        }
    }
}

internal fun CrewDayEditorUi.tripFor(
    terms: CrewDayTripTermsDto?,
    saved: List<CrewDayOptionDto>,
    needHomes: Boolean,
): CrewDayTripDraft {
    if (terms == null) return CrewDayTripDraft()
    val selected = terms.packages.orEmpty()
    val options = typedForm().priceOptions
    val fixed = fixedPrices()
    val chosen =
        selected.mapNotNull { id ->
            val original = saved.singleOrNull { it.id == id } ?: return@mapNotNull null
            val index = if (original.pack == null) saved.indexOf(original) else options.indexOfFirst { it.pack == original.pack }
            val option = options.getOrNull(index) ?: return@mapNotNull null
            fixed.singleOrNull { it.id == priceId(index, option) && it.cents == original.priceCents }
        }.toSet()
    return CrewDayTripDraft(
        proceeds = crewDollarsTyped(terms.minProceedsCents),
        asksProceeds = terms.minProceedsCents != null,
        needHomes = needHomes,
        stops = terms.maxStops?.toString().orEmpty(),
        minutes = terms.minutes?.toString().orEmpty(),
        travel = terms.travelMinutes?.toString().orEmpty(),
        stories = terms.stories.orEmpty().toSet(),
        prices = chosen,
        missingPrice = chosen.size != selected.size,
        fromSaved = true,
    )
}

internal fun CrewDayEditorUi.withTrip(
    day: CrewDayDetailDto?,
    newDay: Boolean,
    gap: Boolean,
): CrewDayEditorUi {
    val allowed = list.tripControls != null && !gap && (newDay || day?.editableFields?.contains("worth") == true)
    val saved = day?.hasTripConditions == true
    val conditions = day?.savedTerms
    val restricted = conditions?.minProceedsCents != null && list.tripControls?.leastProceeds != true
    val guarded = saved && (!allowed || restricted || conditions == null)
    val draft = if (!allowed || guarded) null else tripFor(conditions, day?.priceOptions.orEmpty(), day?.minHomes != null)
    return copy(trip = draft, protectedTerms = guarded)
}

internal fun CrewDayEditorUi.withTemplateTerms(template: CrewDayTemplateDto): CrewDayEditorUi {
    if (trip == null) return this
    val saved = template.worth ?: return copy(trip = trip.copy(thisOffer = false))
    if (saved.minProceedsCents != null && list.tripControls?.leastProceeds != true) return copy(trip = null, protectedTerms = true)
    val minimum = saved.minProceedsCents != null
    return copy(
        form = form.copy(conditional = minimum || form.conditional),
        trip = tripFor(saved, template.priceOptions, needHomes = !minimum).copy(templateService = template.service),
    )
}

private fun elapsed(
    start: String,
    end: String,
): Int = runCatching { ChronoUnit.MINUTES.between(LocalTime.parse(start), LocalTime.parse(end)).toInt() }.getOrDefault(0)

private fun CrewDayForm.availableTime(): Int {
    val used = busy.sumOf { elapsed(maxOf(windowStart, it.start), minOf(windowEnd, it.end)).coerceAtLeast(0) }
    return (elapsed(windowStart, windowEnd) - used).coerceAtLeast(0)
}

private fun CrewDayTripDraft.timeIssue(form: CrewDayForm): String? {
    val available = form.availableTime()
    return when {
        stops.isNotBlank() && (stops.toIntOrNull() ?: -1) !in 1..form.capacity -> "Choose a stop limit from 1 to ${form.capacity}."
        minutes.isNotBlank() && (minutes.toIntOrNull() ?: -1) !in MIN_ROUTE..available ->
            "Allow at least 15 minutes within the time left on this route."
        travel.isNotBlank() && (travel.toIntOrNull() ?: -1) !in 0..(minutes.toIntOrNull() ?: available) ->
            "Keep travel time within the route minutes."
        else -> null
    }
}

private fun CrewDayEditorUi.proceedsIssue(draft: CrewDayTripDraft): String? {
    val minimum = draft.asksProceeds
    val needHomes = form.conditional && (!minimum || draft.needHomes)
    return when {
        minimum && (list.tripControls?.leastProceeds != true || !form.conditional) -> "Choose a conditional day for minimum proceeds."
        minimum && (crewCents(draft.proceeds) ?: 0) !in 1..MAX_CENTS -> "Enter a minimum from $0.01 to $100,000."
        needHomes && form.minHomes !in MIN_HOMES..form.capacity -> "Choose a home minimum within capacity."
        needHomes && form.minHomes > (draft.stops.toIntOrNull() ?: form.capacity) -> "The stop limit must cover the home minimum."
        else -> null
    }
}

internal fun CrewDayEditorUi.tripIssue(template: Boolean = false): String? {
    val prior = list.templates?.firstOrNull { it.service == form.service }
    val replace = template && prior?.worth != null
    if (replace && trip?.templateService != prior?.service && trip?.clear != true) {
        return "Use your saved conditions first or explicitly clear them before replacing these prices."
    }
    if (protectedTerms && editable == null) return "Reload this day to check its private conditions before changing it."
    return trip?.let { limitsIssue(it) }
}

private fun CrewDayEditorUi.limitsIssue(draft: CrewDayTripDraft): String? {
    val fixed = fixedPrices()
    val stale = draft.missingPrice || !fixed.containsAll(draft.prices)
    val ambiguous = fixed.map { it.id }.distinct().size != fixed.size
    return when {
        draft.chooseMinimum -> "Choose when this day goes ahead again."
        draft.fromSaved && !draft.active && !draft.clear -> "Choose Clear conditions to remove the saved limits."
        stale || ambiguous -> "Prices changed. Clear the selection and pick the prices again."
        !availableStories().containsAll(draft.stories) -> "Choose stories covered by the selected prices."
        else -> proceedsIssue(draft) ?: draft.timeIssue(form)
    }
}

/** Called only after checking the editor and current terms. Never used for discount previews or local persistence. */
internal fun CrewDayEditorUi.forSubmission(offer: Boolean = false): CrewDayForm {
    val typed = typedForm()
    val draft = trip ?: return typed
    val terms = draft.terms(offer)
    val options =
        typed.priceOptions.mapIndexed { index, option ->
            if (terms?.packages == null || !option.id.isNullOrBlank()) option else option.copy(id = priceId(index, option))
        }
    return typed.copy(
        priceOptions = options,
        conditions = terms,
        needsHomes = terms?.minProceedsCents == null || draft.needHomes,
        clearConditions = terms == null && draft.clear && !offer,
    )
}

/** For a price with a temporary id, verify the new id by the exact option the service just saved. */
private fun CrewDayForm.savedPrices(options: List<CrewDayOptionDto>): List<String>? =
    conditions?.packages?.map { id ->
        val index = priceOptions.indexOfFirst { it.id == id }
        val submitted = priceOptions.getOrNull(index)
        val saved = if (submitted?.pack == null) options.getOrNull(index) else options.singleOrNull { it.pack == submitted.pack }
        val work = submitted?.pack != null || saved?.label?.trim() == submitted?.label?.trim()
        saved?.id?.takeIf { work && it.isNotBlank() && saved.priceCents == submitted?.priceCents }.orEmpty()
    }

internal fun CrewDayForm.matchesTerms(
    actual: CrewDayTripTermsDto?,
    options: List<CrewDayOptionDto>,
): Boolean {
    if (clearConditions) return actual == null
    val asked = conditions ?: return true
    val ids = savedPrices(options)
    if (ids?.any(String::isBlank) == true || actual == null) return false
    val saved = actual.copy(stories = actual.stories?.sorted(), packages = actual.packages?.sorted())
    return saved == asked.copy(packages = ids?.sorted())
}

internal fun CrewDayForm.matchesDay(day: CrewDayDetailDto): Boolean {
    if (clearConditions && day.hasTripConditions) return false
    if (!matchesTerms(day.savedTerms, day.priceOptions.orEmpty())) return false
    return conditions?.minProceedsCents == null || (day.commitment == "conditional" && day.minHomes == minHomes.takeIf { needsHomes })
}

/** Both the street and the actual request that will receive this offer must still be available. */
internal fun CrewDayListDto.permitsRequest(
    requestId: String?,
    offering: Boolean,
): Boolean {
    if (requestId == null) return !offering
    val request = requests.singleOrNull { it.id == requestId } ?: return false
    val available = services.singleOrNull { it.key == request.service } ?: return false
    return available.key.isNotBlank() && (if (offering) mayOffer(request) else maySetUp(request))
}

internal fun CrewDayEditorUi.sameControls(
    fresh: CrewDayListDto,
    requestId: String?,
): Boolean {
    val before = list.templates?.filter { it.service == form.service }
    val current = fresh.templates?.filter { it.service == form.service }
    val service = list.services.singleOrNull { it.key == form.service } ?: return false
    val live = fresh.services.singleOrNull { it.key == form.service }
    val controls = fresh.tripControls == list.tripControls && current == before && service == live
    val limits = list.limits == fresh.limits && list.pilot == fresh.pilot && list.holdTexts == fresh.holdTexts
    if (!controls || !limits || requestId == null) return controls && limits
    val request = list.requests.singleOrNull { it.id == requestId } ?: return false
    return request.service == form.service && fresh.requests.singleOrNull { it.id == requestId } == request
}

internal fun CrewDayDetailDto.sameTrip(now: CrewDayDetailDto): Boolean {
    // The editor suggests three homes when none was set. An approval must compare the raw server terms first.
    if (minHomes != now.minHomes || commitment != now.commitment || showCount != now.showCount) return false
    val terms = now.hasTripConditions == hasTripConditions && now.worth == worth && now.worthText == worthText
    val permission = now.status == status && now.editableFields == editableFields && now.businessUserId == businessUserId
    val assignment = id == now.id && team == now.team && canEdit == now.canEdit
    return terms && permission && assignment && CrewDayForm.of(now, repeat = false) == CrewDayForm.of(this, repeat = false)
}

internal fun CrewDayEditorUi.matchesInput(now: CrewDayEditorUi?): Boolean {
    if (now == null || now.trip != trip || now.protectedTerms != protectedTerms) return false
    val teamMatches = teams == now.teams && replacingTeam == now.replacingTeam
    val fields = street == now.street && tax == now.tax && otherWork == now.otherWork
    val prices = homes == now.homes && extras == now.extras && packs == now.packs
    return teamMatches && fields && prices && now.typedForm() == typedForm()
}

internal fun CrewDayEditorUi.withMinimum(
    conditional: Boolean,
    proceeds: Boolean,
): CrewDayEditorUi {
    val count = form.minHomes.coerceIn(MIN_HOMES, form.capacity.coerceAtLeast(MIN_HOMES))
    val limits =
        trip?.copy(
            asksProceeds = proceeds,
            chooseMinimum = false,
            proceeds = trip.proceeds.takeIf { proceeds }.orEmpty(),
            needHomes = !proceeds,
            thisOffer = false,
        )
    return copy(form = form.copy(conditional = conditional, minHomes = count, decideBy = null), trip = limits)
}

/** Even an explicit preference lasts only for this exact offer. */
internal fun CrewDayEditorUi.reviewedBy(before: CrewDayEditorUi): CrewDayEditorUi {
    val selected = trip?.takeIf { it.thisOffer && before.trip?.thisOffer == true } ?: return this
    val changed = !before.matchesInput(this)
    return if (changed) copy(trip = selected.copy(thisOffer = false)) else this
}
