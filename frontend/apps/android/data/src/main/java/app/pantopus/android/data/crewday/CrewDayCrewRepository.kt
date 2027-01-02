@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.crewday

import app.pantopus.android.data.api.models.crewday.CrewDayAskHomeBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskIdBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskedDateAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayCalendarCheckDto
import app.pantopus.android.data.api.models.crewday.CrewDayChosenBody
import app.pantopus.android.data.api.models.crewday.CrewDayConfirmBody
import app.pantopus.android.data.api.models.crewday.CrewDayConfirmOfferBody
import app.pantopus.android.data.api.models.crewday.CrewDayDamageBody
import app.pantopus.android.data.api.models.crewday.CrewDayDatesBody
import app.pantopus.android.data.api.models.crewday.CrewDayDeclineBody
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayDoneBody
import app.pantopus.android.data.api.models.crewday.CrewDayEtaBody
import app.pantopus.android.data.api.models.crewday.CrewDayExtraBody
import app.pantopus.android.data.api.models.crewday.CrewDayExtraNoteBody
import app.pantopus.android.data.api.models.crewday.CrewDayGrowDto
import app.pantopus.android.data.api.models.crewday.CrewDayGuestRatingsDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeResponse
import app.pantopus.android.data.api.models.crewday.CrewDayJobsResponse
import app.pantopus.android.data.api.models.crewday.CrewDayLateBody
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyStopAnswerDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyStopsDto
import app.pantopus.android.data.api.models.crewday.CrewDayNoteBody
import app.pantopus.android.data.api.models.crewday.CrewDayOpenBody
import app.pantopus.android.data.api.models.crewday.CrewDayOrderBody
import app.pantopus.android.data.api.models.crewday.CrewDayOwnCostsBody
import app.pantopus.android.data.api.models.crewday.CrewDayPackagesDto
import app.pantopus.android.data.api.models.crewday.CrewDayPastCustomersDto
import app.pantopus.android.data.api.models.crewday.CrewDayPhotoOutBody
import app.pantopus.android.data.api.models.crewday.CrewDayPilotDayDto
import app.pantopus.android.data.api.models.crewday.CrewDayPriceBody
import app.pantopus.android.data.api.models.crewday.CrewDayProblemAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayProblemDoneBody
import app.pantopus.android.data.api.models.crewday.CrewDayReachDto
import app.pantopus.android.data.api.models.crewday.CrewDayReasonBody
import app.pantopus.android.data.api.models.crewday.CrewDayResultDto
import app.pantopus.android.data.api.models.crewday.CrewDayResultsDto
import app.pantopus.android.data.api.models.crewday.CrewDayScopeDto
import app.pantopus.android.data.api.models.crewday.CrewDaySeasonsDto
import app.pantopus.android.data.api.models.crewday.CrewDayStatementDto
import app.pantopus.android.data.api.models.crewday.CrewDayStepResponse
import app.pantopus.android.data.api.models.crewday.CrewDayStopBody
import app.pantopus.android.data.api.models.crewday.CrewDayStopReportBody
import app.pantopus.android.data.api.models.crewday.CrewDayStopResponse
import app.pantopus.android.data.api.models.crewday.CrewDayTeamBody
import app.pantopus.android.data.api.models.crewday.CrewDayTextBody
import app.pantopus.android.data.api.models.crewday.CrewDayWalkUpsBody
import app.pantopus.android.data.api.models.crewday.CrewDayWorthDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonActionBody
import app.pantopus.android.data.api.models.crewday.CrewSeasonCreditBody
import app.pantopus.android.data.api.models.crewday.CrewSeasonPlanDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonStatementDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.services.CrewDayCrewApi
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/** A day after a step on it, and how many homes the step reached. */
data class CrewDayStep(
    val day: CrewDayDetailDto,
    val reach: CrewDayReachDto,
)

/** The crew's side of Crew Day: its days, one day, and one home on it. The server says who may do what. */
@Singleton
open class CrewDayCrewRepository
    @Inject
    constructor(
        private val api: CrewDayCrewApi,
    ) {
        private val presses = CrewDayPresses()
        private val lateUnheard = ConcurrentHashMap<String, CrewDayLateUnheard>()

        open suspend fun list(businessId: String): NetworkResult<CrewDayListDto> = crewDayCall { api.list(businessId) }

        /** Null: the server couldn't read them. */
        open suspend fun myStops(businessId: String): NetworkResult<CrewDayMyStopsDto?> = crewDayCall { api.myStops(businessId).myStops }

        open suspend fun myStop(homeId: String): NetworkResult<CrewDayMyStopAnswerDto> = crewDayCall { api.myStop(homeId) }

        /** The crew's packages of one kind of work; `on` false: it names its own prices. */
        open suspend fun packages(
            businessId: String,
            service: String,
        ): NetworkResult<CrewDayPackagesDto> = crewDayCall { api.packages(businessId, service) }

        /** The crew's other work on [date] (`2027-01-14`), and busy times of outside calendars, as hours: never whose job it was. */
        open suspend fun jobs(
            businessId: String,
            date: String,
            team: Map<String, String> = emptyMap(),
        ): NetworkResult<CrewDayJobsResponse> = crewDayCall { api.jobs(businessId, date, team = team) }

        /** What the pilot says about [date], for a day of its own or the rain date of the one on [rainFor]; null: nothing. */
        open suspend fun pilotDay(
            businessId: String,
            date: String,
            dayId: String?,
            rainFor: String?,
        ): NetworkResult<CrewDayPilotDayDto?> = crewDayCall { api.jobs(businessId, date, dayId, rainFor).pilotDay }

        /** What else speaks for or against [date] from [start] to [end]: daylight, and the saved day's people. */
        open suspend fun look(
            businessId: String,
            date: String,
            dayId: String?,
            start: String,
            end: String,
            team: Map<String, String> = emptyMap(),
        ): NetworkResult<CrewDayJobsResponse> = crewDayCall { api.jobs(businessId, date, dayId, start = start, end = end, team = team) }

        /** A new day from [form]; [open]: opened for booking now, else kept as a draft. */
        open suspend fun create(
            businessId: String,
            form: CrewDayForm,
            open: Boolean,
            repeatOf: String?,
            requestId: String?,
        ): NetworkResult<CrewDayDetailDto> =
            crewDayCall {
                val body = form.json().put("business_id", businessId).put("open", open)
                repeatOf?.let { body.put("repeat_of", it) }
                requestId?.let { body.put("request_id", it) }
                api.create(body.body())
            }

        open suspend fun declineRequest(
            requestId: String,
            businessId: String,
            note: String,
        ): NetworkResult<Unit> = crewDayCall { api.declineRequest(requestId, CrewDayDeclineBody(note, businessId)).close() }

        // ── Offers for streets that asked, and templates ──

        open suspend fun makeOffer(
            requestId: String,
            businessId: String,
            form: CrewDayForm,
            note: String,
            hours: Int,
            /** On a street where homes decide one by one, in place of [hours]. */
            days: Int? = null,
        ): NetworkResult<CrewDayMyOfferDto> =
            crewDayCall {
                val offer = form.offer(note, hours).put("business_id", businessId)
                days?.let { offer.put("days", it) }
                val body = offer.body()
                requireNotNull(api.makeOffer(requestId, body).offer) { "no offer in the answer" }
            }

        open suspend fun checkCalendar(offerId: String): NetworkResult<CrewDayCalendarCheckDto> = crewDayCall { api.checkCalendar(offerId) }

        /** Answers the day that opened. */
        open suspend fun confirmOffer(
            offerId: String,
            yes: CrewDayConfirmOfferBody,
        ): NetworkResult<String> =
            crewDayCall {
                requireNotNull(api.confirmOffer(offerId, yes).crewDay) { "no day in the answer" }.id
            }

        open suspend fun declineOffer(
            offerId: String,
            note: String,
        ): NetworkResult<Unit> = crewDayCall { api.declineOffer(offerId, CrewDayNoteBody(note)).close() }

        open suspend fun withdrawOffer(offerId: String): NetworkResult<Unit> = crewDayCall { api.withdrawOffer(offerId).close() }

        open suspend fun saveTemplate(
            businessId: String,
            form: CrewDayForm,
        ): NetworkResult<Unit> = crewDayCall { api.saveTemplate(businessId, form.service, form.template().body()).close() }

        /** What an hour leaves the crew by itself and on this trip, for [form] as it stands. It keeps nothing. */
        open suspend fun worth(
            businessId: String,
            form: CrewDayForm,
            dayId: String?,
        ): NetworkResult<CrewDayWorthDto> =
            crewDayCall { api.worth(businessId, form.worth().apply { dayId?.let { put("crew_day_id", it) } }.body()) }

        open suspend fun deleteTemplate(
            businessId: String,
            service: String,
        ): NetworkResult<Unit> = crewDayCall { api.deleteTemplate(businessId, service).close() }

        /** What can still be done for the coming days. */
        open suspend fun grow(businessId: String): NetworkResult<CrewDayGrowDto> = crewDayCall { api.grow(businessId) }

        // ── What days brought in ──

        open suspend fun results(
            businessId: String,
            before: String?,
        ): NetworkResult<CrewDayResultsDto> = crewDayCall { api.results(businessId, before) }

        open suspend fun seasons(businessId: String): NetworkResult<CrewDaySeasonsDto> = crewDayCall { api.seasons(businessId) }

        open suspend fun guestRatings(businessId: String): NetworkResult<CrewDayGuestRatingsDto> =
            crewDayCall { api.guestRatings(businessId) }

        open suspend fun result(dayId: String): NetworkResult<CrewDayResultDto> =
            crewDayCall { requireNotNull(api.result(dayId).result) { "no result in the answer" } }

        /** An empty [costs] takes them away for good. */
        open suspend fun setOwnCosts(
            dayId: String,
            costs: CrewDayOwnCostsBody,
        ): NetworkResult<CrewDayResultDto> =
            crewDayCall { requireNotNull(api.setOwnCosts(dayId, costs).result) { "no result in the answer" } }

        open suspend fun statement(dayId: String): NetworkResult<CrewDayStatementDto> =
            crewDayCall { requireNotNull(api.statement(dayId).statement) { "no statement in the answer" } }

        /** The spreadsheet's text, read off the main thread. */
        open suspend fun statementCsv(dayId: String): NetworkResult<String> =
            crewDayCall {
                val body = api.statementCsv(dayId)
                withContext(Dispatchers.IO) { body.use { it.string() } }
            }

        open suspend fun seasonPlan(
            businessId: String,
            dayId: String? = null,
        ): NetworkResult<CrewSeasonPlanDto> = crewDayCall { api.seasonPlan(businessId, dayId) }

        open suspend fun changeSeason(
            businessId: String,
            body: CrewSeasonActionBody,
            pause: Boolean,
        ): NetworkResult<CrewSeasonPlanDto> =
            crewDayCall { if (pause) api.pauseSeason(businessId, body) else api.resumeSeason(businessId, body) }

        open suspend fun seasonCredits(
            businessId: String,
            dayId: String,
            body: CrewSeasonCreditBody,
        ): NetworkResult<CrewSeasonPlanDto> = crewDayCall { api.seasonCredits(businessId, dayId, body) }

        open suspend fun seasonStatement(
            businessId: String,
            cycleId: String,
        ): NetworkResult<CrewSeasonStatementDto> =
            crewDayCall {
                requireNotNull(api.seasonStatement(businessId, cycleId).statement?.takeIf { it.id == cycleId })
            }

        open suspend fun seasonCsv(
            businessId: String,
            cycleId: String,
        ): NetworkResult<String> =
            crewDayCall {
                val body = api.seasonCsv(businessId, cycleId)
                withContext(Dispatchers.IO) { body.use { it.string() } }
            }

        // ── One day ──

        open suspend fun day(dayId: String): NetworkResult<CrewDayDetailDto> = crewDayCall { api.day(dayId) }

        /** Changes only the [fields] of the day, as they are in [form], and its team where that says one. [version]: the form that was read. */
        open suspend fun edit(
            dayId: String,
            form: CrewDayForm,
            fields: List<String>?,
            calendarChecked: Boolean? = null,
            version: String? = null,
        ): NetworkResult<CrewDayStep> =
            stepOf {
                val body = form.json(fields).also(form::teamInto).put("calendar_checked", calendarChecked).put("form_version", version)
                api.edit(dayId, body.body())
            }

        open suspend fun setTeam(
            dayId: String,
            userIds: List<String>,
            calendarChecked: Boolean? = null,
        ): NetworkResult<CrewDayStep> = stepOf { api.setTeam(dayId, CrewDayTeamBody(userIds, calendarChecked)) }

        /** [notTaxed]: the crew's word that this work isn't taxed, where it wasn't said before. */
        open suspend fun open(
            dayId: String,
            notTaxed: Boolean = false,
            calendarChecked: Boolean? = null,
        ): NetworkResult<CrewDayStep> = stepOf { api.open(dayId, CrewDayOpenBody(true.takeIf { notTaxed }, calendarChecked)) }

        /** [homes]: how many the page said are sure; null where the server didn't say. */
        open suspend fun confirm(
            dayId: String,
            homes: Int? = null,
        ): NetworkResult<CrewDayStep> = stepOf { api.confirm(dayId, CrewDayConfirmBody(homes)) }

        open suspend fun cancel(
            dayId: String,
            reason: String,
        ): NetworkResult<CrewDayStep> = stepOf { api.cancel(dayId, CrewDayReasonBody(reason)) }

        open suspend fun move(
            dayId: String,
            dates: CrewDayDatesBody,
        ): NetworkResult<CrewDayStep> = stepOf { api.move(dayId, dates) }

        open suspend fun messageAll(
            dayId: String,
            text: String,
        ): NetworkResult<CrewDayStep> =
            presses.once("message $dayId", text, WORDS_AGAIN_MS) { stepOf { api.messageAll(dayId, CrewDayTextBody(text, it)) } }

        /** Whether homes may join on the day itself, and the minutes kept free after each. */
        open suspend fun setWalkUps(
            dayId: String,
            on: Boolean,
            spareMinutes: Int,
        ): NetworkResult<CrewDayStep> = stepOf { api.setWalkUps(dayId, CrewDayWalkUpsBody(on, spareMinutes)) }

        /** Past customers with a yes who may still hear about this day. */
        open suspend fun pastCustomers(dayId: String): NetworkResult<CrewDayPastCustomersDto> = crewDayCall { api.pastCustomers(dayId) }

        open suspend fun inviteChosen(
            dayId: String,
            homeIds: List<String>,
        ): NetworkResult<CrewDayStep> = stepOf { api.inviteChosen(dayId, CrewDayChosenBody(homeIds)) }

        open suspend fun setOrder(
            dayId: String,
            homeIds: List<String>,
        ): NetworkResult<CrewDayStep> = stepOf { api.setOrder(dayId, CrewDayOrderBody(homeIds)) }

        /** The last "Running late" of this day, while nobody knows whether every home was told. */
        open fun lateUnheard(dayId: String): CrewDayLateUnheard? = lateUnheard[dayId]

        private val lateOnItsWay = ConcurrentHashMap.newKeySet<String>()

        /**
         * True once [day] shows that the one without an answer got there. It ends with its number: the same minutes are a new delay then,
         * which every home has to hear of. Never while one is on its way, which may still be the same.
         */
        open fun lateSeen(day: CrewDayDetailDto): Boolean {
            val late = lateUnheard[day.id]?.takeIf { day.id !in lateOnItsWay && it.isSeen(day) } ?: return false
            presses.seen("late ${day.id}")
            return lateUnheard.remove(day.id, late)
        }

        /** [waiting]: what the page says now of each home that waits. */
        open suspend fun runningLate(
            dayId: String,
            minutes: Int,
            date: String,
            waiting: Map<String, CrewDayToldTime> = emptyMap(),
        ): NetworkResult<CrewDayStep> {
            val pressed = System.currentTimeMillis()
            lateOnItsWay += dayId
            val answer =
                try {
                    presses.once("late $dayId", "$minutes $date", LATE_AGAIN_MS, fromFirst = true) {
                        stepOf { api.runningLate(dayId, CrewDayLateBody(minutes, date, it)) }
                    }
                } finally {
                    lateOnItsWay -= dayId
                }
            return answer.also {
                // As it was when this went out: an answer may be long in coming.
                val open = lateUnheard[dayId]?.takeIf { late -> late.isSamePress(pressed) }
                val before = open?.takeIf { late -> late.minutes == minutes && late.date == date }
                val error = (it as? NetworkResult.Failure)?.error
                // After a 409 CHANGED the number stays, and so does what an earlier press with it left open.
                val stays = error?.crewDayCode == CHANGED && before != null
                when {
                    error?.isSilent == true -> lateUnheard[dayId] = before ?: CrewDayLateUnheard(minutes, date, pressed, waiting)
                    !stays -> lateUnheard.remove(dayId)
                }
            }
        }

        // ── One home ──

        open suspend fun home(homeId: String): NetworkResult<CrewDayHomeDto> = homeOf { api.home(homeId) }

        /** What the answers the crew found give; "Not sure" is an explicit null. */
        open suspend fun checkScope(
            homeId: String,
            answers: Map<String, Any?>,
        ): NetworkResult<CrewDayScopeDto> = crewDayCall { api.checkScope(homeId, JSONObject().answers(answers).body()) }

        open suspend fun messageHome(
            homeId: String,
            text: String,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.messageHome(homeId, CrewDayTextBody(text)) }

        open suspend fun quoteHome(
            homeId: String,
            totalCents: Int,
            scope: String,
            minutes: Int? = null,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.quoteHome(homeId, CrewDayPriceBody(totalCents, scope, minutes)) }

        open suspend fun declineHome(
            homeId: String,
            note: String,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.declineHome(homeId, CrewDayNoteBody(note)) }

        open suspend fun releaseHome(
            homeId: String,
            note: String,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.releaseHome(homeId, CrewDayNoteBody(note)) }

        /** Takes one photo out of a sent report; [instead] names the one that takes its place, where it was the only one. */
        open suspend fun takePhotoOut(
            homeId: String,
            path: String,
            instead: List<String>,
            guard: AuthenticatedDispatchGuard,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.takePhotoOut(homeId, CrewDayPhotoOutBody(path, instead), guard) }

        open suspend fun proposeExtra(
            homeId: String,
            body: CrewDayExtraBody,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.proposeExtra(homeId, body) }

        open suspend fun noteExtra(
            homeId: String,
            body: CrewDayExtraNoteBody,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.noteExtra(homeId, body) }

        open suspend fun answerProblem(
            homeId: String,
            body: CrewDayProblemAnswerBody,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.answerProblem(homeId, body) }

        open suspend fun finishProblem(
            homeId: String,
            body: CrewDayProblemDoneBody,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.finishProblem(homeId, body) }

        open suspend fun appealProblem(
            homeId: String,
            note: String,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.appealProblem(homeId, CrewDayNoteBody(note)) }

        open suspend fun withdrawExtra(homeId: String): NetworkResult<CrewDayHomeDto> = homeOf { api.withdrawExtra(homeId) }

        open suspend fun askHome(
            homeId: String,
            kind: String,
            note: String?,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.askHome(homeId, CrewDayAskHomeBody(kind, note)) }

        open suspend fun endAsk(
            homeId: String,
            askId: String,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.endAsk(homeId, CrewDayAskIdBody(askId)) }

        open suspend fun answerAskedDate(
            homeId: String,
            body: CrewDayAskedDateAnswerBody,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.answerAskedDate(homeId, body) }

        open suspend fun offerTime(
            homeId: String,
            dates: CrewDayDatesBody,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.offerTime(homeId, dates) }

        /** Tells the household when to expect the crew; ISO instants. */
        open suspend fun onTheWay(
            homeId: String,
            etaStart: String,
            etaEnd: String,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.onTheWay(homeId, CrewDayEtaBody(etaStart, etaEnd)) }

        open suspend fun startWork(homeId: String): NetworkResult<CrewDayHomeDto> = homeOf { api.startWork(homeId) }

        /** `here`, `skip`, `access-restored` or `resume`. */
        open suspend fun homeStep(
            homeId: String,
            step: String,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.homeStep(homeId, step) }

        open suspend fun stopWork(
            homeId: String,
            body: CrewDayStopBody,
        ): NetworkResult<CrewDayStopResponse> = crewDayCall { api.stopWork(homeId, body) }

        open suspend fun reportStopped(
            homeId: String,
            body: CrewDayStopReportBody,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.reportStopped(homeId, body) }

        open suspend fun noteDamage(
            homeId: String,
            body: CrewDayDamageBody,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.noteDamage(homeId, body) }

        open suspend fun cantGetIn(
            homeId: String,
            note: String,
        ): NetworkResult<CrewDayHomeDto> = homeOf { api.cantGetIn(homeId, CrewDayNoteBody(note)) }

        open suspend fun reportDone(
            homeId: String,
            photoPaths: List<String>,
            summary: String,
            capturedAt: String? = null,
            guard: AuthenticatedDispatchGuard? = null,
            proof: Map<String, List<String>>? = null,
            proofNote: String? = null,
        ): NetworkResult<CrewDayHomeDto> =
            homeOf { api.reportDone(homeId, CrewDayDoneBody(photoPaths, summary, capturedAt, proof, proofNote), guard) }

        open suspend fun uploadWorkPhoto(
            homeId: String,
            jpeg: ByteArray,
            /** `done`, `extra` for something found on the way, or `answer` to a problem. */
            purpose: String = "done",
            guard: AuthenticatedDispatchGuard? = null,
        ): NetworkResult<String> =
            crewDayCall {
                api.uploadWorkPhoto(homeId, purpose.toRequestBody("text/plain".toMediaType()), crewDayPhotoPart(jpeg), guard).path
            }

        private suspend inline fun stepOf(crossinline call: suspend () -> CrewDayStepResponse): NetworkResult<CrewDayStep> =
            crewDayCall {
                val answer = call()
                CrewDayStep(requireNotNull(answer.crewDay) { "no day in the answer" }, answer.result ?: CrewDayReachDto())
            }

        private suspend inline fun homeOf(crossinline call: suspend () -> CrewDayHomeResponse): NetworkResult<CrewDayHomeDto> =
            crewDayCall { requireNotNull(call().home) { "no home in the answer" } }
    }

internal fun JSONObject.body(): RequestBody = toString().toRequestBody("application/json".toMediaType())
