package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.profile.ProfileCoverAnswerDto
import app.pantopus.android.data.api.models.profile.ProfileCoverMoveBody
import app.pantopus.android.data.api.models.profile.ProfileMarksResponse
import app.pantopus.android.data.api.models.profile.ProfilePageDto
import app.pantopus.android.data.api.models.profile.ProfilePageMonthDto
import app.pantopus.android.data.api.models.profile.ProfilePieceDto
import app.pantopus.android.data.api.models.profile.ProfileShareDto
import app.pantopus.android.data.api.models.profile.ProfileShareLinkCreateBody
import app.pantopus.android.data.api.models.profile.ProfileShareLinkDto
import app.pantopus.android.data.api.models.profile.ProfileShareUpdateBody
import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * The profile with sources (`~/pantopus-profile-sources/CONTRACT.md`, frozen v1; `backend/routes/profilePage.js`, owned
 * by the server session). Every route answers 404 `PROFILE_SOURCES_OFF` while the backend's `PROFILE_SOURCES` switch is
 * off, and the app then keeps today's profile. `as` is the owner's Preview as: `link`, `member` or `connection`.
 */
@Suppress("TooManyFunctions")
interface ProfilePageApi {
    /** `GET /api/profile-page/:username`: the page as this viewer gets it (signed in or not). */
    @GET("api/profile-page/{username}")
    suspend fun page(
        @Path("username") username: String,
        @Query("as") audience: String? = null,
    ): ProfilePageDto

    /** `GET /api/profile-page/id/:id`: the same page, opened by user id (most of the app opens people by id). */
    @GET("api/profile-page/id/{id}")
    suspend fun pageById(
        @Path("id") id: String,
        @Query("as") audience: String? = null,
    ): ProfilePageDto

    /** `GET /api/profile-page/id/:id/month/:month` (`YYYY-MM`): one month of the rings, opened (board 13). */
    @GET("api/profile-page/id/{id}/month/{month}")
    suspend fun month(
        @Path("id") id: String,
        @Path("month") month: String,
        @Query("as") audience: String? = null,
    ): ProfilePageMonthDto

    /** `GET /api/profile-page/id/:id/piece/:pieceId` (§5, P2.2): one piece opened (board 8). */
    @GET("api/profile-page/id/{id}/piece/{pieceId}")
    suspend fun piece(
        @Path("id") id: String,
        @Path("pieceId") pieceId: String,
        @Query("as") audience: String? = null,
    ): ProfilePieceDto

    /** `GET /api/profile-page/me/pieces` (P2.3): the owner's pieces (drafts and hidden included), offers and counts. */
    @GET("api/profile-page/me/pieces")
    suspend fun myPieces(): Map<String, Any?>

    /** `POST /api/profile-page/me/pieces` (P2.3): make a piece. Raw JSON, so an explicit null reaches the server. */
    @POST("api/profile-page/me/pieces")
    suspend fun createPiece(
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `POST /api/profile-page/me/pieces/preview` (P2.3): "How this piece will show", nothing saved. */
    @POST("api/profile-page/me/pieces/preview")
    suspend fun previewPiece(
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `PATCH /api/profile-page/me/pieces/:id` (P2.3): change any of a piece's fields. */
    @PATCH("api/profile-page/me/pieces/{id}")
    suspend fun updatePiece(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `DELETE /api/profile-page/me/pieces/:id` (P2.3): remove a piece; its credits end. */
    @DELETE("api/profile-page/me/pieces/{id}")
    suspend fun deletePiece(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `POST …/me/pieces/:id/links/:linkId/proof` (P2.4): the line to put on the page. */
    @POST("api/profile-page/me/pieces/{id}/links/{linkId}/proof")
    suspend fun linkProof(
        @Path("id") id: String,
        @Path("linkId") linkId: String,
    ): Map<String, Any?>

    /** `POST …/me/pieces/:id/links/:linkId/check` (P2.4): the card, Seen, when the line is on the page. */
    @POST("api/profile-page/me/pieces/{id}/links/{linkId}/check")
    suspend fun checkLink(
        @Path("id") id: String,
        @Path("linkId") linkId: String,
    ): Map<String, Any?>

    /** `POST …/links/:linkId/sign-in`: the address of the link's site to sign in to, and come back from. */
    @POST("api/profile-page/me/pieces/{id}/links/{linkId}/sign-in")
    suspend fun startLinkSignIn(
        @Path("id") id: String,
        @Path("linkId") linkId: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `POST …/sign-in/finish`: hands in the one-time ticket; the card, Seen, or a 409 that says why not. */
    @POST("api/profile-page/me/pieces/{id}/links/{linkId}/sign-in/finish")
    suspend fun finishLinkSignIn(
        @Path("id") id: String,
        @Path("linkId") linkId: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `POST …/me/pieces/:id/credits` (P2.5): ask a person (`user_id`) or name someone (`name`), with a role and relation. */
    @POST("api/profile-page/me/pieces/{id}/credits")
    suspend fun addCredit(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `DELETE …/me/pieces/:id/credits/:creditId` (P2.5): the owner takes a credit off their piece. */
    @DELETE("api/profile-page/me/pieces/{id}/credits/{creditId}")
    suspend fun removeCredit(
        @Path("id") id: String,
        @Path("creditId") creditId: String,
    ): Map<String, Any?>

    /** `GET /me/asks` (P2.5): what others asked this person to sign. */
    @GET("api/profile-page/me/asks")
    suspend fun asks(): Map<String, Any?>

    /** `POST /me/asks/:id/sign` (P2.5) with the two choices. */
    @POST("api/profile-page/me/asks/{id}/sign")
    suspend fun signAsk(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `POST /me/asks/:id/decline` (P2.5): "Not me". */
    @POST("api/profile-page/me/asks/{id}/decline")
    suspend fun declineAsk(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `PATCH /me/ties/:id` (p2.6): the signer changes their two choices. */
    @PATCH("api/profile-page/me/ties/{id}")
    suspend fun updateTie(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `DELETE /me/ties/:id` (P2.5): the signer takes their name off. */
    @DELETE("api/profile-page/me/ties/{id}")
    suspend fun removeTie(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `POST /me/roles` (P2.6, p2.6): a role or school; a business on Pantopus is asked to confirm it. */
    @POST("api/profile-page/me/roles")
    suspend fun addRole(
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `PATCH /me/roles/:id` (p2.6): title, relation, from, to; the place can't change. */
    @PATCH("api/profile-page/me/roles/{id}")
    suspend fun updateRole(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `DELETE /me/roles/:id` (p2.6). */
    @DELETE("api/profile-page/me/roles/{id}")
    suspend fun removeRole(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `GET /api/profile-page/id/:id/circle` (P2.6, p2.6): the whole work circle (board 9), for this viewer. */
    @GET("api/profile-page/id/{id}/circle")
    suspend fun circle(
        @Path("id") id: String,
        @Query("as") audience: String? = null,
    ): Map<String, Any?>

    /** `GET /api/profile-page/id/:id/circle/:userId` (p2.6): the pieces the two share that this viewer may open. */
    @GET("api/profile-page/id/{id}/circle/{userId}")
    suspend fun circlePieces(
        @Path("id") id: String,
        @Path("userId") userId: String,
        @Query("as") audience: String? = null,
    ): Map<String, Any?>

    /** `GET …/id/:id/known-for` (P3.2): every Known-for line this viewer may read, the "on top" ones first. */
    @GET("api/profile-page/id/{id}/known-for")
    suspend fun knownFor(
        @Path("id") id: String,
        @Query("as") audience: String? = null,
    ): Map<String, Any?>

    /** `GET …/:username/known-for/write` (P3.2): the writer's sheet (reasons, lines left); 404 for anyone who may not. */
    @GET("api/profile-page/{username}/known-for/write")
    suspend fun knownForWrite(
        @Path("username") username: String,
    ): Map<String, Any?>

    /** `POST …/:username/known-for` (P3.2): write a line `{ text, reason, show_name_on_links }`. */
    @POST("api/profile-page/{username}/known-for")
    suspend fun writeKnownFor(
        @Path("username") username: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `DELETE /me/lines-written/:id` (P3.2): the writer takes their line back; it leaves everywhere at once. */
    @DELETE("api/profile-page/me/lines-written/{id}")
    suspend fun takeBackLine(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `GET /me/known-for` (P3.2): every line about the person, with its status, and the "on top" ids. */
    @GET("api/profile-page/me/known-for")
    suspend fun myKnownFor(): Map<String, Any?>

    /** `POST /me/known-for/:id/show` · `/hide` (P3.2). */
    @POST("api/profile-page/me/known-for/{id}/{choice}")
    suspend fun setKnownForShown(
        @Path("id") id: String,
        @Path("choice") choice: String,
    ): Map<String, Any?>

    /** `PUT /me/known-for/on-top` (P3.2): up to two shown lines first. */
    @PUT("api/profile-page/me/known-for/on-top")
    suspend fun setKnownForOnTop(
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `GET /me/shelf` (P3.1): the owner's shelf, up to five `{ id, picture_url, caption }` in their order. */
    @GET("api/profile-page/me/shelf")
    suspend fun myShelf(): Map<String, Any?>

    /** `PUT /me/shelf` (P3.1): the whole shelf `{ objects: [{ file_id, caption }] }`; a picture left out is deleted. */
    @PUT("api/profile-page/me/shelf")
    suspend fun saveShelf(
        @Body body: RequestBody,
    ): Map<String, Any?>

    /**
     * The picture at the top of the signed-in person's profile: the whole picture (part `file`, an image) and the part
     * of it that shows there (part `frame`, JSON). It takes the place of the one before it. Route
     * `backend/routes/upload.js` `POST /profile-cover`.
     */
    @Multipart
    @POST("api/upload/profile-cover")
    suspend fun uploadProfileCover(
        @Part file: MultipartBody.Part,
        @Part("frame") frame: RequestBody,
    ): ProfileCoverAnswerDto

    /**
     * `PUT /me/cover`: another part of the picture at the top of your page (a new one is
     * [uploadProfileCover]). 404 `COVER_NOT_FOUND` when there is none. The rules are in
     * `backend/services/profilePage/cover.js`.
     */
    @PUT("api/profile-page/me/cover")
    suspend fun moveCover(
        @Body body: ProfileCoverMoveBody,
    ): ProfileCoverAnswerDto

    /** `DELETE /me/cover`: no picture at the top, the sky again. */
    @DELETE("api/profile-page/me/cover")
    suspend fun removeCover(): ProfileCoverAnswerDto

    /** `GET /me/doors` (P3.3): the person's doors `{ key, end, text, open_to, note }`, in their order. */
    @GET("api/profile-page/me/doors")
    suspend fun myDoors(): Map<String, Any?>

    /** `PUT /me/doors` (P3.3): the whole list `{ doors: [{ key, end, open_to }] }`. */
    @PUT("api/profile-page/me/doors")
    suspend fun saveDoors(
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `GET /me/cards` (P3.3): the cards left for the person, each with the visitor's line as their page shows them. */
    @GET("api/profile-page/me/cards")
    suspend fun myCards(): Map<String, Any?>

    /** `POST /me/cards/:id/write-back` (P3.3): the person's one reply; the answer's `link` names who to message. */
    @POST("api/profile-page/me/cards/{id}/write-back")
    suspend fun writeBack(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `DELETE /me/cards/:id` (P3.3). */
    @DELETE("api/profile-page/me/cards/{id}")
    suspend fun removeCard(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `GET …/:username/card` (P3.3): the Leave your card sheet; 404 `CARD_CANNOT_LEAVE` for anyone who may not. */
    @GET("api/profile-page/{username}/card")
    suspend fun cardSheet(
        @Path("username") username: String,
    ): Map<String, Any?>

    /** `POST …/:username/card` (P3.3) `{ text }`: one card a visitor a person every 30 days. */
    @POST("api/profile-page/{username}/card")
    suspend fun leaveCard(
        @Path("username") username: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `GET /me/handshakes` (P4.2): the caller's handshakes by name, newest first, and their unfinished one. */
    @GET("api/profile-page/me/handshakes")
    suspend fun myHandshakes(): Map<String, Any?>

    /** `POST /me/handshakes` (P4.2) `{ with_user_id? }`: show a code; it ends the caller's earlier unfinished ones. */
    @POST("api/profile-page/me/handshakes")
    suspend fun startHandshake(
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `POST /me/handshakes/read` (P4.2) `{ code }`: the code read off the other phone. */
    @POST("api/profile-page/me/handshakes/read")
    suspend fun readHandshake(
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `GET /me/handshakes/:id` (P4.2): the caller's side of one handshake; an ended one answers once, then 404. */
    @GET("api/profile-page/me/handshakes/{id}")
    suspend fun handshake(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `POST /me/handshakes/:id/yes` (P4.2): the reader's "We met", then the shower's "Yes". */
    @POST("api/profile-page/me/handshakes/{id}/yes")
    suspend fun sayYesToHandshake(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `DELETE /me/handshakes/:id` (P4.2): stop, undo (24 hours) or remove; `unfinished=1` never undoes a made one. */
    @DELETE("api/profile-page/me/handshakes/{id}")
    suspend fun stopHandshake(
        @Path("id") id: String,
        @Query("unfinished") unfinished: String? = null,
    ): Map<String, Any?>

    /** `GET …/id/:id/ask` (P5.3): the Ask the record box; 404 `ASK_CANNOT` for anyone who may not ask. */
    @GET("api/profile-page/id/{id}/ask")
    suspend fun askBox(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `POST …/id/:id/ask` (P5.3) `{ question, include_said }`: the answer, from the lines this viewer may see. */
    @POST("api/profile-page/id/{id}/ask")
    suspend fun ask(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): Map<String, Any?>

    /** `GET /api/profile-page/me/share`: the main link's parts, the link, and the page a visitor would see. */
    @GET("api/profile-page/me/share")
    suspend fun share(): ProfileShareDto

    /** `PUT /api/profile-page/me/share`: save the main link's parts. */
    @PUT("api/profile-page/me/share")
    suspend fun saveShare(
        @Body body: ProfileShareUpdateBody,
    ): ProfileShareDto

    /** `GET /api/profile-page/:username/v/:key` (v1.3): the page a link for one purpose opens, as a visitor gets it. */
    @GET("api/profile-page/{username}/v/{key}")
    suspend fun pageByKey(
        @Path("username") username: String,
        @Path("key") key: String,
    ): ProfilePageDto

    /** `POST /api/profile-page/me/links` (v1.3): make a link for one purpose. */
    @POST("api/profile-page/me/links")
    suspend fun createLink(
        @Body body: ProfileShareLinkCreateBody,
    ): ProfileShareLinkDto

    /**
     * `PATCH /api/profile-page/me/links/:id` (v1.3): any of name, parts (merged), ends_on (null clears), switched_off.
     * The body is raw JSON so an explicit `"ends_on": null` reaches the server.
     */
    @PATCH("api/profile-page/me/links/{id}")
    suspend fun updateLink(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): ProfileShareLinkDto

    /** `DELETE /api/profile-page/me/links/:id` (v1.3). */
    @DELETE("api/profile-page/me/links/{id}")
    suspend fun deleteLink(
        @Path("id") id: String,
    ): Map<String, Any?>

    /** `GET /api/profile-page/marks?ids=…`: the outer ring for up to 100 avatars at once (board 6). */
    @GET("api/profile-page/marks")
    suspend fun marks(
        @Query("ids") ids: String,
    ): ProfileMarksResponse
}
