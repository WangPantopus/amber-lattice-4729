@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.crewday.CrewDayAskAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskHomeBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskIdBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskReadsDto
import app.pantopus.android.data.api.models.crewday.CrewDayAskedDateAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayCalendarCheckDto
import app.pantopus.android.data.api.models.crewday.CrewDayCardBody
import app.pantopus.android.data.api.models.crewday.CrewDayCardDeviceBody
import app.pantopus.android.data.api.models.crewday.CrewDayCardSetupDto
import app.pantopus.android.data.api.models.crewday.CrewDayCheckBody
import app.pantopus.android.data.api.models.crewday.CrewDayChosenBody
import app.pantopus.android.data.api.models.crewday.CrewDayConfirmBody
import app.pantopus.android.data.api.models.crewday.CrewDayConfirmOfferBody
import app.pantopus.android.data.api.models.crewday.CrewDayConfirmOfferResponse
import app.pantopus.android.data.api.models.crewday.CrewDayDamageBody
import app.pantopus.android.data.api.models.crewday.CrewDayDatesBody
import app.pantopus.android.data.api.models.crewday.CrewDayDebitBody
import app.pantopus.android.data.api.models.crewday.CrewDayDebitSetupDto
import app.pantopus.android.data.api.models.crewday.CrewDayDeclineBody
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayDetailsBody
import app.pantopus.android.data.api.models.crewday.CrewDayDoneBody
import app.pantopus.android.data.api.models.crewday.CrewDayEtaBody
import app.pantopus.android.data.api.models.crewday.CrewDayExtraAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayExtraBody
import app.pantopus.android.data.api.models.crewday.CrewDayExtraNoteBody
import app.pantopus.android.data.api.models.crewday.CrewDayGrowDto
import app.pantopus.android.data.api.models.crewday.CrewDayGuestRatingsDto
import app.pantopus.android.data.api.models.crewday.CrewDayHearAgainBody
import app.pantopus.android.data.api.models.crewday.CrewDayHomeResponse
import app.pantopus.android.data.api.models.crewday.CrewDayHomeSaveBody
import app.pantopus.android.data.api.models.crewday.CrewDayHomeSaveDto
import app.pantopus.android.data.api.models.crewday.CrewDayInsteadBody
import app.pantopus.android.data.api.models.crewday.CrewDayJobsResponse
import app.pantopus.android.data.api.models.crewday.CrewDayLateBody
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyOfferResponse
import app.pantopus.android.data.api.models.crewday.CrewDayMyStopAnswerDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyStopsResponse
import app.pantopus.android.data.api.models.crewday.CrewDayNewDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayNoteBody
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayOpenBody
import app.pantopus.android.data.api.models.crewday.CrewDayOrderBody
import app.pantopus.android.data.api.models.crewday.CrewDayOwnCostsBody
import app.pantopus.android.data.api.models.crewday.CrewDayPackagesDto
import app.pantopus.android.data.api.models.crewday.CrewDayPastCustomersDto
import app.pantopus.android.data.api.models.crewday.CrewDayPayBody
import app.pantopus.android.data.api.models.crewday.CrewDayPhotoOutBody
import app.pantopus.android.data.api.models.crewday.CrewDayPhotosBody
import app.pantopus.android.data.api.models.crewday.CrewDayPriceBody
import app.pantopus.android.data.api.models.crewday.CrewDayProblemAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayProblemDoneBody
import app.pantopus.android.data.api.models.crewday.CrewDayPublicResponse
import app.pantopus.android.data.api.models.crewday.CrewDayQuestionsResponse
import app.pantopus.android.data.api.models.crewday.CrewDayQuoteBody
import app.pantopus.android.data.api.models.crewday.CrewDayQuoteResponse
import app.pantopus.android.data.api.models.crewday.CrewDayReasonBody
import app.pantopus.android.data.api.models.crewday.CrewDayRecommendBody
import app.pantopus.android.data.api.models.crewday.CrewDayRemindBody
import app.pantopus.android.data.api.models.crewday.CrewDayReminderBody
import app.pantopus.android.data.api.models.crewday.CrewDayReportBody
import app.pantopus.android.data.api.models.crewday.CrewDayRequestPageDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservationHomeBody
import app.pantopus.android.data.api.models.crewday.CrewDayReservationResponse
import app.pantopus.android.data.api.models.crewday.CrewDayReserveChoiceBody
import app.pantopus.android.data.api.models.crewday.CrewDayReservePreviewResponse
import app.pantopus.android.data.api.models.crewday.CrewDayResultResponse
import app.pantopus.android.data.api.models.crewday.CrewDayResultsDto
import app.pantopus.android.data.api.models.crewday.CrewDayScopeDto
import app.pantopus.android.data.api.models.crewday.CrewDaySeasonsDto
import app.pantopus.android.data.api.models.crewday.CrewDaySettleBody
import app.pantopus.android.data.api.models.crewday.CrewDayShareAddressBody
import app.pantopus.android.data.api.models.crewday.CrewDayStatementResponse
import app.pantopus.android.data.api.models.crewday.CrewDayStepResponse
import app.pantopus.android.data.api.models.crewday.CrewDayStopBody
import app.pantopus.android.data.api.models.crewday.CrewDayStopReportBody
import app.pantopus.android.data.api.models.crewday.CrewDayStopResponse
import app.pantopus.android.data.api.models.crewday.CrewDayTeamBody
import app.pantopus.android.data.api.models.crewday.CrewDayTextBody
import app.pantopus.android.data.api.models.crewday.CrewDayUploadResponse
import app.pantopus.android.data.api.models.crewday.CrewDayVisitResponse
import app.pantopus.android.data.api.models.crewday.CrewDayWalkUpsBody
import app.pantopus.android.data.api.models.crewday.CrewDayWorksBody
import app.pantopus.android.data.api.models.crewday.CrewDayWorthDto
import app.pantopus.android.data.api.models.crewday.CrewDaysTodayResponse
import app.pantopus.android.data.api.models.crewday.CrewSeasonActionBody
import app.pantopus.android.data.api.models.crewday.CrewSeasonCreditBody
import app.pantopus.android.data.api.models.crewday.CrewSeasonPlanDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonStatementResponse
import app.pantopus.android.data.api.models.crewday.MyCrewDaysResponse
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.Multipart
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Tag

/** The count of openings, for the crew: sent without the account or this phone's id, since it is nothing about who. */
interface CrewDayOpenedApi {
    /** Route backend/routes/crewDays.js:39 */
    @POST("api/crew-days/public/{code}/opened")
    suspend fun opened(
        @Path("code") code: String,
    ): ResponseBody
}

/** Crew Day: the invitation and a household's own visits. Route `backend/routes/crewDays.js`, at `/api/crew-days`. */
interface CrewDaysApi {
    /** Whether Ask Pantopus knows Crew Days here. */
    @GET("api/ai/health")
    suspend fun askReads(): CrewDayAskReadsDto

    /** The invitation, with where the person stands on it. Route backend/routes/crewDays.js:38 */
    @GET("api/crew-days/public/{code}")
    suspend fun invitation(
        @Path("code") code: String,
    ): CrewDayOfferDto

    /** What a home would pay, before anyone asks for anything. Route backend/routes/crewDays.js:40 */
    @POST("api/crew-days/public/{code}/quote")
    suspend fun quote(
        @Path("code") code: String,
        @Body body: CrewDayQuoteBody,
    ): CrewDayQuoteResponse

    /** [quote], with answers to the crew's questions. */
    @POST("api/crew-days/public/{code}/quote")
    suspend fun quoteAnswered(
        @Path("code") code: String,
        @Body body: RequestBody,
    ): CrewDayQuoteResponse

    /** [start], with answers to the crew's questions. */
    @POST("api/crew-days/public/{code}/start")
    suspend fun startAnswered(
        @Path("code") code: String,
        @Body body: RequestBody,
    ): CrewDayVisitResponse

    /** [setDetails], with answers to the crew's questions. */
    @POST("api/crew-days/visits/{id}/details")
    suspend fun setDetailsAnswered(
        @Path("id") bookingId: String,
        @Body body: RequestBody,
    ): CrewDayVisitResponse

    /** The open days a crew chose to be found by, on its page. Route backend/routes/crewDays.js:42 */
    @GET("api/crew-days/public/business/{businessId}")
    suspend fun forBusiness(
        @Path("businessId") businessId: String,
    ): CrewDayPublicResponse

    /** A question, a price or a place in line. Route backend/routes/crewDays.js:51 */
    @POST("api/crew-days/public/{code}/start")
    suspend fun start(
        @Path("code") code: String,
        @Body body: CrewDayDetailsBody,
    ): CrewDayVisitResponse

    /** Your Crew Days. Route backend/routes/crewDays.js:70 */
    @GET("api/crew-days/mine")
    suspend fun mine(): MyCrewDaysResponse

    /** Today's card. Route backend/routes/crewDays.js:71 */
    @GET("api/crew-days/today")
    suspend fun today(): CrewDaysTodayResponse

    /** "Not for me" on Today. Route backend/routes/crewDays.js:129 */
    @POST("api/crew-days/{id}/dismiss")
    suspend fun dismiss(
        @Path("id") dayId: String,
    ): ResponseBody

    /** One visit, and its conversation read. Route backend/routes/crewDays.js:81 */
    @GET("api/crew-days/visits/{id}")
    suspend fun visit(
        @Path("id") bookingId: String,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:86 */
    @POST("api/crew-days/visits/{id}/details")
    suspend fun setDetails(
        @Path("id") bookingId: String,
        @Body body: CrewDayDetailsBody,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:87 */
    @POST("api/crew-days/visits/{id}/messages")
    suspend fun sendMessage(
        @Path("id") bookingId: String,
        @Body body: CrewDayTextBody,
    ): CrewDayVisitResponse

    @POST("api/crew-days/visits/{id}/bank-setup")
    suspend fun debitSetup(
        @Path("id") bookingId: String,
    ): CrewDayDebitSetupDto

    @POST("api/crew-days/visits/{id}/bank")
    suspend fun saveDebit(
        @Path("id") bookingId: String,
        @Body body: CrewDayDebitBody,
    ): CrewDayVisitResponse

    @POST("api/crew-days/visits/{id}/bank-off")
    suspend fun endDebit(
        @Path("id") bookingId: String,
        @Body body: CrewDayDebitBody,
    ): CrewDayVisitResponse

    /** What the card sheet opens with. Route backend/routes/crewDays.js:91 */
    @POST("api/crew-days/visits/{id}/card-setup")
    suspend fun cardSetup(
        @Path("id") bookingId: String,
        @Body body: CrewDayCardDeviceBody,
    ): CrewDayCardSetupDto

    /** Route backend/routes/crewDays.js:92 */
    @POST("api/crew-days/visits/{id}/reserve")
    suspend fun reserve(
        @Path("id") bookingId: String,
        @Body body: CrewDayCardBody,
    ): CrewDayVisitResponse

    /** Another card. Route backend/routes/crewDays.js:93 */
    @POST("api/crew-days/visits/{id}/card")
    suspend fun changeCard(
        @Path("id") bookingId: String,
        @Body body: CrewDayCardBody,
    ): CrewDayVisitResponse

    /** After the household approved a payment with its bank. Route backend/routes/crewDays.js:95 */
    @POST("api/crew-days/visits/{id}/card-check")
    suspend fun checkCard(
        @Path("id") bookingId: String,
        @Body body: CrewDayCheckBody,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:96 */
    @POST("api/crew-days/visits/{id}/leave")
    suspend fun leave(
        @Path("id") bookingId: String,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:97 */
    @PUT("api/crew-days/visits/{id}/access")
    suspend fun setAccess(
        @Path("id") bookingId: String,
        @Body body: CrewDayNoteBody,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:98 */
    @POST("api/crew-days/visits/{id}/gate-ready")
    suspend fun gateReady(
        @Path("id") bookingId: String,
    ): CrewDayVisitResponse

    /** Looks once more for the sales tax of the home's address. It answers the visit, with its total or still without. */
    @POST("api/crew-days/visits/{id}/price-again")
    suspend fun priceAgain(
        @Path("id") bookingId: String,
    ): CrewDayVisitResponse

    /** Moves the visit to another open day of the same crew, or does nothing. */
    @POST("api/crew-days/visits/{id}/instead")
    suspend fun moveVisit(
        @Path("id") bookingId: String,
        @Body body: CrewDayInsteadBody,
    ): CrewDayVisitResponse

    /** Only puts the suggestion away. */
    @POST("api/crew-days/visits/{id}/instead-no")
    suspend fun hideInstead(
        @Path("id") bookingId: String,
        @Body body: CrewDayInsteadBody,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:99 */
    @POST("api/crew-days/visits/{id}/new-date")
    suspend fun pickDate(
        @Path("id") bookingId: String,
        @Body body: CrewDayNewDateBody,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:100 */
    @POST("api/crew-days/visits/{id}/extra-answer")
    suspend fun answerExtra(
        @Path("id") bookingId: String,
        @Body body: CrewDayExtraAnswerBody,
    ): CrewDayVisitResponse

    /** Lets the crew read the address while it works out a price, or stops that. Route backend/routes/crewDays.js, `share-address` */
    @POST("api/crew-days/visits/{id}/share-address")
    suspend fun shareAddress(
        @Path("id") bookingId: String,
        @Body body: CrewDayShareAddressBody,
    ): CrewDayVisitResponse

    /** Answers the crew's offer, or asks Pantopus for help. Route backend/routes/crewDays.js, `problem-answer` */
    @POST("api/crew-days/visits/{id}/problem-answer")
    suspend fun settleProblem(
        @Path("id") bookingId: String,
        @Body body: CrewDaySettleBody,
    ): CrewDayVisitResponse

    /** Answers what the crew asked, or a day it agreed to. Route backend/routes/crewDays.js, `ask-answer` */
    @POST("api/crew-days/visits/{id}/ask-answer")
    suspend fun answerAsk(
        @Path("id") bookingId: String,
        @Body body: CrewDayAskAnswerBody,
    ): CrewDayVisitResponse

    /** Asks for another day; the visit stays until both said yes. Route backend/routes/crewDays.js, `ask-date` */
    @POST("api/crew-days/visits/{id}/ask-date")
    suspend fun askDate(
        @Path("id") bookingId: String,
        @Body body: CrewDayAskDateBody,
    ): CrewDayVisitResponse

    /** Takes that back. Route backend/routes/crewDays.js, `ask-end` */
    @POST("api/crew-days/visits/{id}/ask-end")
    suspend fun endAsk(
        @Path("id") bookingId: String,
        @Body body: CrewDayAskIdBody,
    ): CrewDayVisitResponse

    /** What saving this visit to the home would keep, and who reads it. Route backend/routes/crewDays.js, `home-save` */
    @GET("api/crew-days/visits/{id}/home-save")
    suspend fun homeSave(
        @Path("id") bookingId: String,
    ): CrewDayHomeSaveDto

    @POST("api/crew-days/visits/{id}/home-save")
    suspend fun saveToHome(
        @Path("id") bookingId: String,
        @Body body: CrewDayHomeSaveBody,
    ): CrewDayHomeSaveDto

    /** Takes back a report opened by mistake. Route backend/routes/crewDays.js, `problem-withdraw` */
    @POST("api/crew-days/visits/{id}/problem-withdraw")
    suspend fun withdrawProblem(
        @Path("id") bookingId: String,
    ): CrewDayVisitResponse

    /** Once support has decided. Route backend/routes/crewDays.js, `problem-appeal` */
    @POST("api/crew-days/visits/{id}/problem-appeal")
    suspend fun appealProblem(
        @Path("id") bookingId: String,
        @Body body: CrewDayNoteBody,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:101 */
    @POST("api/crew-days/visits/{id}/looks-good")
    suspend fun looksGood(
        @Path("id") bookingId: String,
        @Body body: CrewDayPayBody,
    ): CrewDayVisitResponse

    /** What became of the tap with this number. One that never arrived is closed in the same step. */
    @POST("api/crew-days/visits/{id}/tries/{tryId}/settle")
    suspend fun settleTry(
        @Path("id") bookingId: String,
        @Path("tryId") tryId: String,
    ): CrewDayVisitResponse

    /** Pays what waits, on the card that is saved. Route backend/routes/crewDays.js, `/visits/:id/pay` */
    @POST("api/crew-days/visits/{id}/pay")
    suspend fun pay(
        @Path("id") bookingId: String,
        @Body body: CrewDayPayBody,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:105 */
    @POST("api/crew-days/visits/{id}/problem")
    suspend fun reportProblem(
        @Path("id") bookingId: String,
        @Body body: CrewDayReportBody,
    ): CrewDayVisitResponse

    /** The photos a price is asked with. Route backend/routes/crewDays.js:106 */
    @PUT("api/crew-days/visits/{id}/photos")
    suspend fun setPhotos(
        @Path("id") bookingId: String,
        @Body body: CrewDayPhotosBody,
    ): CrewDayVisitResponse

    /** Whether, and after how many months, the home is asked about the same work again. */
    @POST("api/crew-days/visits/{id}/reminder")
    suspend fun setReminder(
        @Path("id") bookingId: String,
        @Body body: CrewDayReminderBody,
    ): CrewDayVisitResponse

    /** This crew alone may tell the home about its next days nearby. */
    @POST("api/crew-days/visits/{id}/hear-again")
    suspend fun setHearAgain(
        @Path("id") bookingId: String,
        @Body body: CrewDayHearAgainBody,
    ): CrewDayVisitResponse

    /** Route backend/routes/crewDays.js:107 */
    @PATCH("api/crew-days/visits/{id}")
    suspend fun remind(
        @Path("id") bookingId: String,
        @Body body: CrewDayRemindBody,
    ): CrewDayVisitResponse

    /** One photo, `purpose` `request` or `problem`. Route backend/routes/crewDays.js:116 */
    @Multipart
    @POST("api/crew-days/visits/{id}/uploads")
    suspend fun uploadVisitPhoto(
        @Path("id") bookingId: String,
        @Part("purpose") purpose: RequestBody,
        @Part photo: MultipartBody.Part,
    ): CrewDayUploadResponse

    /** A request, as the home that asked, one that joined or one nearby reads it. Route backend/routes/crewDays.js, `requests/:id` */
    @GET("api/crew-days/requests/{id}")
    suspend fun request(
        @Path("id") requestId: String,
    ): CrewDayRequestPageDto

    @POST("api/crew-days/requests/{id}/change")
    suspend fun changeRequest(
        @Path("id") requestId: String,
        @Body body: RequestBody,
    ): CrewDayRequestPageDto

    /** Joins a request nearby: books, holds and charges nothing. */
    @POST("api/crew-days/requests/{id}/interest")
    suspend fun join(
        @Path("id") requestId: String,
        @Body body: RequestBody,
    ): ResponseBody

    @DELETE("api/crew-days/requests/{id}/interest")
    suspend fun unjoin(
        @Path("id") requestId: String,
        @Query("home_id") homeId: String?,
    ): ResponseBody

    @POST("api/crew-days/requests/{id}/not-interested")
    suspend fun notInterested(
        @Path("id") requestId: String,
    ): ResponseBody

    /** [step] `choose`, `change-mind` or `ask-again`. Choosing opens nothing and books nobody. */
    @POST("api/crew-days/offers/{id}/{step}")
    suspend fun answerOffer(
        @Path("id") offerId: String,
        @Path("step") step: String,
    ): CrewDayRequestPageDto

    @POST("api/crew-days/offers/{id}/recommend")
    suspend fun recommend(
        @Path("id") offerId: String,
        @Body body: CrewDayRecommendBody,
    ): CrewDayRequestPageDto

    /** A home's own yes to one offer, its first choice, or its yes taken back. It books nothing. Route backend/routes/crewDays.js */
    @POST("api/crew-days/offers/{id}/works")
    suspend fun sayWorks(
        @Path("id") offerId: String,
        @Body body: CrewDayWorksBody,
    ): CrewDayRequestPageDto

    // ── Reserving before a crew has said yes ──

    @GET("api/crew-days/requests/{id}/reservation")
    suspend fun reservation(
        @Path("id") requestId: String,
        /** One of the person's homes on that street; null: the first. */
        @Query("home_id") homeId: String? = null,
    ): CrewDayReservationResponse

    /** The exact words and totals of a choice. It writes nothing. */
    @POST("api/crew-days/requests/{id}/reservation/preview")
    suspend fun previewReservation(
        @Path("id") requestId: String,
        @Body body: CrewDayReserveChoiceBody,
    ): CrewDayReservePreviewResponse

    @POST("api/crew-days/requests/{id}/reservation/card-setup")
    suspend fun reservationCardSetup(
        @Path("id") requestId: String,
    ): CrewDayCardSetupDto

    /** The home's yes to exactly the previewed words. The same yes twice is one reservation. */
    @POST("api/crew-days/requests/{id}/reservation")
    suspend fun reserveFirst(
        @Path("id") requestId: String,
        @Body body: CrewDayReserveChoiceBody,
    ): CrewDayReservationResponse

    /** Other days or prices, with a new yes. The card stays unless a new one is sent. */
    @PATCH("api/crew-days/requests/{id}/reservation")
    suspend fun changeReservation(
        @Path("id") requestId: String,
        @Body body: CrewDayReserveChoiceBody,
    ): CrewDayReservationResponse

    @DELETE("api/crew-days/requests/{id}/reservation")
    suspend fun leaveReservation(
        @Path("id") requestId: String,
        @Query("home_id") homeId: String?,
    ): CrewDayReservationResponse

    /** What became of one yes, by its number. One that never arrived is closed by this question, and can't come after it. */
    @POST("api/crew-days/requests/{id}/reservation/tries/{tryId}/settle")
    suspend fun settleReservation(
        @Path("id") requestId: String,
        @Path("tryId") tryId: String,
        @Body body: CrewDayReservationHomeBody,
    ): CrewDayReservationResponse

    /** What a home is asked for each kind of work. An older server has no such page. */
    @GET("api/crew-days/questions")
    suspend fun questions(): CrewDayQuestionsResponse

    /** Asks one crew, or any, for a day. Route backend/routes/crewDays.js:126 */
    @POST("api/crew-days/requests")
    suspend fun askForDay(
        @Body body: RequestBody,
    ): ResponseBody

    /** Route backend/routes/crewDays.js:127 */
    @POST("api/crew-days/requests/{id}/withdraw")
    suspend fun withdrawRequest(
        @Path("id") requestId: String,
    ): ResponseBody
}

/** Crew Day for the crew that runs it. Route `backend/routes/crewDays.js`, at `/api/crew-days`. */
interface CrewDayCrewApi {
    /** This person's own coming stops, without anything of whose homes they are. Route backend/routes/crewDays.js */
    @GET("api/crew-days/business/{businessId}/my-stops")
    suspend fun myStops(
        @Path("businessId") businessId: String,
    ): CrewDayMyStopsResponse

    /** Whether a report of that home would be taken, whatever its date. It leaves no trace. */
    @GET("api/crew-days/my-stops/{id}")
    suspend fun myStop(
        @Path("id") homeId: String,
    ): CrewDayMyStopAnswerDto

    /** Offers to come for a street that asked. Route backend/routes/crewDays.js, `requests/:id/offers` */
    @POST("api/crew-days/requests/{id}/offers")
    suspend fun makeOffer(
        @Path("id") requestId: String,
        @Body body: RequestBody,
    ): CrewDayMyOfferResponse

    @GET("api/crew-days/offers/{id}/calendar")
    suspend fun checkCalendar(
        @Path("id") offerId: String,
    ): CrewDayCalendarCheckDto

    /** Says yes to being chosen: the day opens with nobody booked. */
    @POST("api/crew-days/offers/{id}/confirm")
    suspend fun confirmOffer(
        @Path("id") offerId: String,
        @Body body: CrewDayConfirmOfferBody,
    ): CrewDayConfirmOfferResponse

    @POST("api/crew-days/offers/{id}/decline")
    suspend fun declineOffer(
        @Path("id") offerId: String,
        @Body body: CrewDayNoteBody,
    ): ResponseBody

    @POST("api/crew-days/offers/{id}/withdraw")
    suspend fun withdrawOffer(
        @Path("id") offerId: String,
    ): ResponseBody

    /** Replaces the whole template of one service. */
    @PUT("api/crew-days/business/{businessId}/templates/{service}")
    suspend fun saveTemplate(
        @Path("businessId") businessId: String,
        @Path("service") service: String,
        @Body body: RequestBody,
    ): ResponseBody

    @DELETE("api/crew-days/business/{businessId}/templates/{service}")
    suspend fun deleteTemplate(
        @Path("businessId") businessId: String,
        @Path("service") service: String,
    ): ResponseBody

    /** Route backend/routes/crewDays.js:133 */
    @GET("api/crew-days/business/{businessId}")
    suspend fun list(
        @Path("businessId") businessId: String,
    ): CrewDayListDto

    /** The crew's packages of one kind of work, if it offers any. Route backend/routes/crewDays.js (packages) */
    @GET("api/crew-days/business/{businessId}/packages/{service}")
    suspend fun packages(
        @Path("businessId") businessId: String,
        @Path("service") service: String,
    ): CrewDayPackagesDto

    /** The crew's other work on a date, as hours. Route backend/routes/crewDays.js:134 */
    @GET("api/crew-days/business/{businessId}/jobs")
    suspend fun jobs(
        @Path("businessId") businessId: String,
        @Query("date") date: String,
        /** The day being changed, so that it isn't in its own way. */
        @Query("day") dayId: String? = null,
        /** The day's own date, when [date] is to be its rain date. */
        @Query("rain_for") rainFor: String? = null,
        /** The hours of the form, `10:00`, to be told about daylight and the team. */
        @Query("start") start: String? = null,
        @Query("end") end: String? = null,
        /** The team being planned: `team_id`, `equipment_ids`, `service`, `latitude`, `longitude`, `radius_m`. */
        @retrofit2.http.QueryMap team: Map<String, String> = emptyMap(),
    ): CrewDayJobsResponse

    /** Whether the discounts of a form are worth it to the crew. It keeps nothing. */
    @POST("api/crew-days/business/{businessId}/worth")
    suspend fun worth(
        @Path("businessId") businessId: String,
        @Body body: RequestBody,
    ): CrewDayWorthDto

    /** A new day, as a draft or opened now. Route backend/routes/crewDays.js:135 */
    @POST("api/crew-days")
    suspend fun create(
        @Body body: RequestBody,
    ): CrewDayDetailDto

    /** Route backend/routes/crewDays.js:141 */
    @GET("api/crew-days/{id}/crew")
    suspend fun day(
        @Path("id") dayId: String,
    ): CrewDayDetailDto

    /** Route backend/routes/crewDays.js:142 */
    @PATCH("api/crew-days/{id}")
    suspend fun edit(
        @Path("id") dayId: String,
        @Body body: RequestBody,
    ): CrewDayStepResponse

    /** Who works the route. Route backend/routes/crewDays.js:142 */
    @PATCH("api/crew-days/{id}")
    suspend fun setTeam(
        @Path("id") dayId: String,
        @Body body: CrewDayTeamBody,
    ): CrewDayStepResponse

    /** Route backend/routes/crewDays.js:143 */
    @POST("api/crew-days/{id}/open")
    suspend fun open(
        @Path("id") dayId: String,
        @Body body: CrewDayOpenBody,
    ): CrewDayStepResponse

    /** Goes ahead before the minimum, at the same prices. Route backend/routes/crewDays.js:144 */
    @POST("api/crew-days/{id}/confirm")
    suspend fun confirm(
        @Path("id") dayId: String,
        @Body body: CrewDayConfirmBody,
    ): CrewDayStepResponse

    /** Route backend/routes/crewDays.js:145 */
    @POST("api/crew-days/{id}/cancel")
    suspend fun cancel(
        @Path("id") dayId: String,
        @Body body: CrewDayReasonBody,
    ): CrewDayStepResponse

    /** Moves the whole day: each home answers for itself. Route backend/routes/crewDays.js:146 */
    @POST("api/crew-days/{id}/propose-dates")
    suspend fun move(
        @Path("id") dayId: String,
        @Body body: CrewDayDatesBody,
    ): CrewDayStepResponse

    /** Route backend/routes/crewDays.js:147 */
    @POST("api/crew-days/{id}/message-all")
    suspend fun messageAll(
        @Path("id") dayId: String,
        @Body body: CrewDayTextBody,
    ): CrewDayStepResponse

    /** The coming days that still take homes, and what can be done for each. */
    @GET("api/crew-days/business/{businessId}/grow")
    suspend fun grow(
        @Path("businessId") businessId: String,
    ): CrewDayGrowDto

    /** Finished days, the newest first; [before]: `next_before` of the last answer, for earlier ones. */
    @GET("api/crew-days/business/{businessId}/results")
    suspend fun results(
        @Path("businessId") businessId: String,
        @Query("before") before: String?,
    ): CrewDayResultsDto

    @GET("api/crew-days/business/{businessId}/results/seasons")
    suspend fun seasons(
        @Path("businessId") businessId: String,
    ): CrewDaySeasonsDto

    @Headers("Cache-Control: no-store")
    @GET("api/crew-days/business/{businessId}/season-plan")
    suspend fun seasonPlan(
        @Path("businessId") businessId: String,
        @Query("day_id") dayId: String?,
    ): CrewSeasonPlanDto

    @POST("api/crew-days/business/{businessId}/season-plan/pause")
    suspend fun pauseSeason(
        @Path("businessId") businessId: String,
        @Body body: CrewSeasonActionBody,
    ): CrewSeasonPlanDto

    @POST("api/crew-days/business/{businessId}/season-plan/resume")
    suspend fun resumeSeason(
        @Path("businessId") businessId: String,
        @Body body: CrewSeasonActionBody,
    ): CrewSeasonPlanDto

    @PUT("api/crew-days/business/{businessId}/season-plan/days/{dayId}")
    suspend fun seasonCredits(
        @Path("businessId") businessId: String,
        @Path("dayId") dayId: String,
        @Body body: CrewSeasonCreditBody,
    ): CrewSeasonPlanDto

    @Headers("Cache-Control: no-store")
    @GET("api/crew-days/business/{businessId}/season-plan/cycles/{cycleId}")
    suspend fun seasonStatement(
        @Path("businessId") businessId: String,
        @Path("cycleId") cycleId: String,
    ): CrewSeasonStatementResponse

    @Headers("Cache-Control: no-store")
    @GET("api/crew-days/business/{businessId}/season-plan/cycles/{cycleId}/statement.csv")
    suspend fun seasonCsv(
        @Path("businessId") businessId: String,
        @Path("cycleId") cycleId: String,
    ): ResponseBody

    @GET("api/crew-days/business/{businessId}/guest-ratings")
    suspend fun guestRatings(
        @Path("businessId") businessId: String,
    ): CrewDayGuestRatingsDto

    @GET("api/crew-days/{id}/result")
    suspend fun result(
        @Path("id") dayId: String,
    ): CrewDayResultResponse

    @PUT("api/crew-days/{id}/own-costs")
    suspend fun setOwnCosts(
        @Path("id") dayId: String,
        @Body body: CrewDayOwnCostsBody,
    ): CrewDayResultResponse

    @GET("api/crew-days/{id}/statement")
    suspend fun statement(
        @Path("id") dayId: String,
    ): CrewDayStatementResponse

    /** The same rows as a spreadsheet: a text/csv attachment. */
    @Headers("Cache-Control: no-store")
    @GET("api/crew-days/{id}/statement.csv")
    suspend fun statementCsv(
        @Path("id") dayId: String,
    ): ResponseBody

    /** Whether homes may join on the day itself. */
    @PUT("api/crew-days/{id}/walk-ups")
    suspend fun setWalkUps(
        @Path("id") dayId: String,
        @Body body: CrewDayWalkUpsBody,
    ): CrewDayStepResponse

    /** Past customers with a yes who may still hear about this day. */
    @GET("api/crew-days/{id}/past-customers")
    suspend fun pastCustomers(
        @Path("id") dayId: String,
    ): CrewDayPastCustomersDto

    /** Only the homes named. An address of its own: a server from before the choice would write to everybody at the old one. */
    @POST("api/crew-days/{id}/invite-chosen")
    suspend fun inviteChosen(
        @Path("id") dayId: String,
        @Body body: CrewDayChosenBody,
    ): CrewDayStepResponse

    /** Route backend/routes/crewDays.js:149 */
    @POST("api/crew-days/{id}/route/order")
    suspend fun setOrder(
        @Path("id") dayId: String,
        @Body body: CrewDayOrderBody,
    ): CrewDayStepResponse

    /** Route backend/routes/crewDays.js:150 */
    @POST("api/crew-days/{id}/running-late")
    suspend fun runningLate(
        @Path("id") dayId: String,
        @Body body: CrewDayLateBody,
    ): CrewDayStepResponse

    /** The crew can't take a street's request. Route backend/routes/crewDays.js:128 */
    @POST("api/crew-days/requests/{id}/decline")
    suspend fun declineRequest(
        @Path("id") requestId: String,
        @Body body: CrewDayDeclineBody,
    ): ResponseBody

    /** The package by what the crew finds there: nothing is written. Route backend/routes/crewDays.js (scope) */
    @POST("api/crew-days/homes/{id}/scope")
    suspend fun checkScope(
        @Path("id") homeId: String,
        @Body body: RequestBody,
    ): CrewDayScopeDto

    /** One home, and its conversation read. Route backend/routes/crewDays.js:156 */
    @GET("api/crew-days/homes/{id}")
    suspend fun home(
        @Path("id") homeId: String,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:157 */
    @POST("api/crew-days/homes/{id}/messages")
    suspend fun messageHome(
        @Path("id") homeId: String,
        @Body body: CrewDayTextBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:161 */
    @POST("api/crew-days/homes/{id}/quote")
    suspend fun quoteHome(
        @Path("id") homeId: String,
        @Body body: CrewDayPriceBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:162 */
    @POST("api/crew-days/homes/{id}/decline")
    suspend fun declineHome(
        @Path("id") homeId: String,
        @Body body: CrewDayNoteBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js (`/homes/:id/photos/take-out`): one photo of a sent report is taken out. */
    @POST("api/crew-days/homes/{id}/photos/take-out")
    suspend fun takePhotoOut(
        @Path("id") homeId: String,
        @Body body: CrewDayPhotoOutBody,
        @Tag guard: AuthenticatedDispatchGuard,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:163 */
    @POST("api/crew-days/homes/{id}/release")
    suspend fun releaseHome(
        @Path("id") homeId: String,
        @Body body: CrewDayNoteBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:164 */
    @POST("api/crew-days/homes/{id}/extra")
    suspend fun proposeExtra(
        @Path("id") homeId: String,
        @Body body: CrewDayExtraBody,
    ): CrewDayHomeResponse

    /** How the crew would put a problem right. Route backend/routes/crewDays.js, `problem-answer` */
    @POST("api/crew-days/homes/{id}/problem-answer")
    suspend fun answerProblem(
        @Path("id") homeId: String,
        @Body body: CrewDayProblemAnswerBody,
    ): CrewDayHomeResponse

    /** The agreed return visit is finished. Route backend/routes/crewDays.js, `problem-done` */
    @POST("api/crew-days/homes/{id}/problem-done")
    suspend fun finishProblem(
        @Path("id") homeId: String,
        @Body body: CrewDayProblemDoneBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js, `problem-appeal` */
    @POST("api/crew-days/homes/{id}/problem-appeal")
    suspend fun appealProblem(
        @Path("id") homeId: String,
        @Body body: CrewDayNoteBody,
    ): CrewDayHomeResponse

    /** What someone without the right to price found. Route backend/routes/crewDays.js, `extra-note` */
    @POST("api/crew-days/homes/{id}/extra-note")
    suspend fun noteExtra(
        @Path("id") homeId: String,
        @Body body: CrewDayExtraNoteBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:165 */
    @DELETE("api/crew-days/homes/{id}/extra")
    suspend fun withdrawExtra(
        @Path("id") homeId: String,
    ): CrewDayHomeResponse

    /** Asks a home for a photo or its address while its price is worked out. Route backend/routes/crewDays.js, `ask` */
    @POST("api/crew-days/homes/{id}/ask")
    suspend fun askHome(
        @Path("id") homeId: String,
        @Body body: CrewDayAskHomeBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js, `ask-end` */
    @POST("api/crew-days/homes/{id}/ask-end")
    suspend fun endAsk(
        @Path("id") homeId: String,
        @Body body: CrewDayAskIdBody,
    ): CrewDayHomeResponse

    /** Another day a home asked for: a day and a time, or no. Route backend/routes/crewDays.js, `ask-date-answer` */
    @POST("api/crew-days/homes/{id}/ask-date-answer")
    suspend fun answerAskedDate(
        @Path("id") homeId: String,
        @Body body: CrewDayAskedDateAnswerBody,
    ): CrewDayHomeResponse

    /** Another time for one home. Route backend/routes/crewDays.js:166 */
    @POST("api/crew-days/homes/{id}/propose-dates")
    suspend fun offerTime(
        @Path("id") homeId: String,
        @Body body: CrewDayDatesBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:167 */
    @POST("api/crew-days/homes/{id}/on-the-way")
    suspend fun onTheWay(
        @Path("id") homeId: String,
        @Body body: CrewDayEtaBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:168 */
    @POST("api/crew-days/homes/{id}/start")
    suspend fun startWork(
        @Path("id") homeId: String,
    ): CrewDayHomeResponse

    /** `here`, `skip`, `access-restored` or `resume`: steps without words. Routes backend/routes/crewDays.js, `/homes/:id/…` */
    @POST("api/crew-days/homes/{id}/{step}")
    suspend fun homeStep(
        @Path("id") homeId: String,
        @Path("step") step: String,
    ): CrewDayHomeResponse

    /** The work stops here. Route backend/routes/crewDays.js, `stop` */
    @POST("api/crew-days/homes/{id}/stop")
    suspend fun stopWork(
        @Path("id") homeId: String,
        @Body body: CrewDayStopBody,
    ): CrewDayStopResponse

    /** What was done before it stopped. Route backend/routes/crewDays.js, `stop-report` */
    @POST("api/crew-days/homes/{id}/stop-report")
    suspend fun reportStopped(
        @Path("id") homeId: String,
        @Body body: CrewDayStopReportBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js, `existing-damage` */
    @POST("api/crew-days/homes/{id}/existing-damage")
    suspend fun noteDamage(
        @Path("id") homeId: String,
        @Body body: CrewDayDamageBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:169 */
    @POST("api/crew-days/homes/{id}/cant-get-in")
    suspend fun cantGetIn(
        @Path("id") homeId: String,
        @Body body: CrewDayNoteBody,
    ): CrewDayHomeResponse

    /** Route backend/routes/crewDays.js:170 */
    @POST("api/crew-days/homes/{id}/done")
    suspend fun reportDone(
        @Path("id") homeId: String,
        @Body body: CrewDayDoneBody,
        /** Asked again at every attempt, also after the client renewed the sign-in. */
        @Tag guard: AuthenticatedDispatchGuard? = null,
    ): CrewDayHomeResponse

    /** One photo, `purpose` `done`, `extra` or `answer`. Route backend/routes/crewDays.js:171 */
    @Multipart
    @POST("api/crew-days/homes/{id}/uploads")
    suspend fun uploadWorkPhoto(
        @Path("id") homeId: String,
        @Part("purpose") purpose: RequestBody,
        @Part photo: MultipartBody.Part,
        @Tag guard: AuthenticatedDispatchGuard? = null,
    ): CrewDayUploadResponse
}
