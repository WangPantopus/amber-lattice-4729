package app.pantopus.android.data.mailbox

import android.content.Context
import android.webkit.WebStorage
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.mail_compose.MailRecipientDto
import app.pantopus.android.data.api.models.mailbox.CardEmailedAgainResponse
import app.pantopus.android.data.api.models.mailbox.CardFrontBody
import app.pantopus.android.data.api.models.mailbox.CardPassOnBody
import app.pantopus.android.data.api.models.mailbox.CardPassOnPreview
import app.pantopus.android.data.api.models.mailbox.CardPassOnTakenBack
import app.pantopus.android.data.api.models.mailbox.CardPublicRequest
import app.pantopus.android.data.api.models.mailbox.CardPublicResponse
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import app.pantopus.android.data.api.models.mailbox.CardSignature
import app.pantopus.android.data.api.models.mailbox.CardSignatureBody
import app.pantopus.android.data.api.models.mailbox.CardTownBody
import app.pantopus.android.data.api.models.mailbox.CardTownsResponse
import app.pantopus.android.data.api.models.mailbox.CardWantedBody
import app.pantopus.android.data.api.models.mailbox.CardWantedMeta
import app.pantopus.android.data.api.models.mailbox.HolidayCardArrivalsFor
import app.pantopus.android.data.api.models.mailbox.HolidayCardListPreview
import app.pantopus.android.data.api.models.mailbox.HolidayCardNoteHelpBody
import app.pantopus.android.data.api.models.mailbox.HolidayCardNoteIdea
import app.pantopus.android.data.api.models.mailbox.HolidayCardPreview
import app.pantopus.android.data.api.models.mailbox.HolidayCardRecipient
import app.pantopus.android.data.api.models.mailbox.HolidayCardSharedBody
import app.pantopus.android.data.api.models.mailbox.HolidayCardStamps
import app.pantopus.android.data.api.models.mailbox.HolidayCardWaiting
import app.pantopus.android.data.api.models.mailbox.HolidayCardsResponse
import app.pantopus.android.data.api.models.mailbox.SendHolidayCardBody
import app.pantopus.android.data.api.models.mailbox.SendHolidayCardListBody
import app.pantopus.android.data.api.models.mailbox.SendHolidayCardListResponse
import app.pantopus.android.data.api.models.mailbox.SentCard
import app.pantopus.android.data.api.models.mailbox.SentHolidayCard
import app.pantopus.android.data.api.models.mailbox.SentMailResponse
import app.pantopus.android.data.api.models.mailbox.TakeBackHolidayCardResponse
import app.pantopus.android.data.api.models.mailbox.onlyEntry
import app.pantopus.android.data.api.models.mailbox.sendsNow
import app.pantopus.android.data.api.models.mailbox.thankYouNow
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.CardCountApi
import app.pantopus.android.data.api.services.HolidayCardsApi
import app.pantopus.android.data.api.services.MailComposeApi
import app.pantopus.android.data.auth.AuthRepository
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArraySet
import javax.inject.Inject
import javax.inject.Singleton

/** The two fields the side menu and chat need when only thank-you cards (or the year-round photo card) are open. */
data class ThankYouCardEntry(val entry: String, val closesOn: String?)

private fun HolidayCardsResponse?.thankYouEntry(): ThankYouCardEntry? =
    this?.onlyEntry?.let { entry -> ThankYouCardEntry(entry, thankYouNow?.takeIf { it.only }?.closesOn) }

/**
 * Christmas cards (launch keys `holiday_cards` + `mailbox`): the season's pictures and today's card, sending one card a
 * day, taking it back, emailing it again, and the people a card can go to. [latest] is what the Mailbox's "Send a
 * Christmas card" row and the send screens show, so a card sent or taken back shows on both at once.
 */
@Suppress("TooManyFunctions") // Every card route the app calls, with the per-account answers the card doors share.
@Singleton
class HolidayCardsRepository
    @Inject
    constructor(
        private val api: HolidayCardsApi,
        private val composeApi: MailComposeApi,
        private val auth: AuthRepository,
        private val counts: CardCountApi,
        private val moshi: Moshi,
        @ApplicationContext context: Context,
    ) {
        /** The cards as last read; null until read, and while cards are off (the server answers 404). */
        val latest: StateFlow<HolidayCardsResponse?> get() = Companion.latest

        // Per account on this phone: whether cards were open at the last read (so the Mail tab's envelope is right on
        // the first frame of a launch), and whether a new account's waiting card was asked for (TABCARD §3).
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        private fun signedInAccount(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /**
         * Cards are open for the signed-in account (the Mailbox's "Send a Christmas card" row shows): this launch's
         * answer once read, and until then the answer this phone last read for that account. Another account's answer
         * never counts.
         */
        val open: Flow<Boolean> =
            combine(latestFlow, answeredForFlow, auth.state) { cards, answeredFor, session ->
                openFor(cards, answeredFor, (session as? AuthRepository.State.SignedIn)?.user?.id)
            }

        /** [open] now, for a first frame. */
        fun openNow(): Boolean = openFor(latestFlow.value, answeredForFlow.value, signedInAccount())

        private fun openFor(
            cards: HolidayCardsResponse?,
            answeredFor: String?,
            account: String?,
        ): Boolean {
            if (!LaunchFeatures.holidayCards || !LaunchFeatures.mailbox || account == null) return false
            return if (answeredFor == account) cardsOpen(cards) else prefs.getBoolean(OPEN_KEY + account, false)
        }

        val thankYouEntry: Flow<ThankYouCardEntry?> =
            combine(latestFlow, answeredForFlow, auth.state) { cards, answeredFor, session ->
                val account = (session as? AuthRepository.State.SignedIn)?.user?.id
                if (account != null && account == answeredFor) cards.thankYouEntry() else rememberedThankYouEntry(account)
            }

        /** A failed first read keeps the account's last seasonal words along with its open flag. */
        fun rememberedThankYouEntry(account: String? = signedInAccount()): ThankYouCardEntry? {
            if (account == null) return null
            val entry = prefs.getString(THANK_YOU_ENTRY_KEY + account, null) ?: return null
            return ThankYouCardEntry(entry, prefs.getString(THANK_YOU_CLOSE_KEY + account, null))
        }

        /**
         * The sheet for the signed-in account: this launch's answer once read, and until then (or offline) the one this phone
         * last read for it.
         */
        val sheet: Flow<CardSheetList?> =
            combine(latestFlow, answeredForFlow, auth.state) { cards, answeredFor, session ->
                sheetFor(cards, answeredFor, (session as? AuthRepository.State.SignedIn)?.user?.id)
            }.distinctUntilChanged()

        /** [sheet] now. */
        fun sheetNow(): CardSheetList? = sheetFor(latestFlow.value, answeredForFlow.value, signedInAccount())

        private fun sheetFor(
            cards: HolidayCardsResponse?,
            answeredFor: String?,
            account: String?,
        ): CardSheetList? {
            if (!LaunchFeatures.holidayCards || !LaunchFeatures.mailbox || account == null) return null
            if (answeredFor == account) return cards?.sheet
            val kept = prefs.getString(SHEET_KEY + account, null) ?: return null
            return runCatching { moshi.adapter(CardSheetList::class.java).fromJson(kept) }.getOrNull()
        }

        private val madeFlow = MutableStateFlow(0)

        /** How many cards the signed-in account made on this phone by link, as their pages last said: only it has their links. */
        val cardsMade: Flow<Int> =
            combine(madeFlow, auth.state) { _, session ->
                (session as? AuthRepository.State.SignedIn)?.user?.id?.let { prefs.getInt(MADE_KEY + it, 0) } ?: 0
            }.distinctUntilChanged()

        fun noteCardsMade(count: Int) {
            val account = signedInAccount() ?: return
            prefs.edit().putInt(MADE_KEY + account, count).apply()
            madeFlow.update { it + 1 }
        }

        /** Whose cards a card's page keeps on this phone. */
        fun account(): String? = signedInAccount()

        /** The name on their account, for "From" on a card. */
        fun accountName(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.displayName

        /**
         * Someone looked on the sheet for an occasion there is no card of its own for: which of the server's own occasions, or
         * "other". Never the words, and sent signed out, so it says what is missing and not who missed it.
         */
        suspend fun wanted(kind: String) {
            safeApiCall { counts.wanted(CardWantedBody(meta = CardWantedMeta(wanted = kind))) }
        }

        /** The welcome strip was shut (×) on this phone for the signed-in account (cards-next Wave 4.1). */
        fun welcomeShut(): Boolean = signedInAccount()?.let { prefs.getBoolean(WELCOME_SHUT_KEY + it, false) } == true

        /** × on the welcome strip: it stays shut on this phone for this account. */
        fun shutWelcome() {
            val account = signedInAccount() ?: return
            prefs.edit().putBoolean(WELCOME_SHUT_KEY + account, true).apply()
        }

        /**
         * `GET /api/mailbox/cards`. A failure other than 404 keeps what was read before. An answer that comes after a
         * sign-out, or for another account than the one signed in now, is dropped: nothing of it stays for the next one.
         */
        suspend fun load(): NetworkResult<HolidayCardsResponse> {
            val account = signedInAccount()
            val started = generation
            val result = safeApiCall { api.cards() }
            if (account == null || started != generation || signedInAccount() != account) return result
            val answered = result is NetworkResult.Success || (result as? NetworkResult.Failure)?.error is NetworkError.NotFound
            when (result) {
                is NetworkResult.Success -> latestFlow.value = result.data
                is NetworkResult.Failure -> if (result.error is NetworkError.NotFound) latestFlow.value = null
            }
            if (answered) {
                lastReadAt = System.currentTimeMillis()
                // After [latestFlow], so [open] never shows a moment of "closed" between the two.
                answeredForFlow.value = account
                val entry = latestFlow.value.thankYouEntry()
                prefs.edit()
                    .putBoolean(OPEN_KEY + account, cardsOpen(latestFlow.value))
                    .putString(THANK_YOU_ENTRY_KEY + account, entry?.entry)
                    .putString(THANK_YOU_CLOSE_KEY + account, entry?.closesOn)
                    .putString(SHEET_KEY + account, latestFlow.value?.sheet?.let(moshi.adapter(CardSheetList::class.java)::toJson))
                    .apply()
            }
            return result
        }

        /**
         * Reads the cards once when nothing has been read yet for the signed-in account: the ways into a card outside
         * the Mailbox (the Mail tab's red envelope, Today's countdown, a person's page, a chat's menu, the side menu)
         * ask before they show. Two screens asking at once read once. Nothing is read while the keys are off.
         */
        suspend fun loadIfNeeded() {
            if (!LaunchFeatures.holidayCards || !LaunchFeatures.mailbox || answeredHere()) return
            firstRead.withLock { if (!answeredHere()) load() }
        }

        private fun answeredHere(): Boolean = signedInAccount()?.let { it == answeredForFlow.value } == true

        /**
         * `GET /api/mailbox/cards/waiting` (TABCARD §3): the card waiting for a new account, null when there is none. A
         * failure is not an answer.
         */
        suspend fun waiting(): NetworkResult<HolidayCardWaiting?> =
            when (val result = safeApiCall { api.waiting() }) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.card)
                is NetworkResult.Failure -> result
            }

        /** This phone already asked whether a card waits for [account] (and got an answer, or a link opened instead). */
        fun waitingAsked(account: String): Boolean = prefs.getBoolean(WAITING_ASKED_KEY + account, false)

        fun markWaitingAsked(account: String) {
            prefs.edit().putBoolean(WAITING_ASKED_KEY + account, true).apply()
        }

        /** Back in the app: reads the cards again once the last answer is a minute old, so a closed season closes every door. */
        suspend fun refreshIfStale() {
            if (!LaunchFeatures.holidayCards || !LaunchFeatures.mailbox) return
            if (System.currentTimeMillis() - lastReadAt < STALE_AFTER_MS) return
            firstRead.withLock { if (System.currentTimeMillis() - lastReadAt >= STALE_AFTER_MS) load() }
        }

        /** `POST /api/ai/draft/card-note`: up to three notes for the back of the card ("Help me write it"). */
        suspend fun noteHelp(body: HolidayCardNoteHelpBody): NetworkResult<List<HolidayCardNoteIdea>> =
            when (val result = safeApiCall { api.noteHelp(body) }) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.notes)
                is NetworkResult.Failure -> result
            }

        /**
         * `PUT /api/mailbox/cards/signature`: the account keeps this signature for the next cards (founder, 2026-11-16).
         * The cards as read take it too, so the next card on this phone starts signed with it.
         */
        suspend fun saveSignature(signature: CardSignature): NetworkResult<CardSignature> =
            when (val result = safeApiCall { api.saveSignature(CardSignatureBody(signature)) }) {
                is NetworkResult.Success -> {
                    setSavedSignature(result.data.signature)
                    NetworkResult.Success(result.data.signature)
                }
                is NetworkResult.Failure -> result
            }

        /** `DELETE /api/mailbox/cards/signature`: the account forgets its saved signature; cards already sent keep theirs. */
        suspend fun forgetSignature(): NetworkResult<Unit> =
            when (val result = safeApiCall { api.forgetSignature() }) {
                is NetworkResult.Success ->
                    if (result.data.isSuccessful) {
                        setSavedSignature(null)
                        NetworkResult.Success(Unit)
                    } else {
                        NetworkResult.Failure(NetworkError.Server(result.data.code(), null))
                    }
                is NetworkResult.Failure -> result
            }

        private fun setSavedSignature(saved: CardSignature?) {
            latestFlow.update { cards ->
                cards?.signature?.let { box -> cards.copy(signature = box.copy(saved = saved)) } ?: cards
            }
        }

        /** `GET /api/mailbox/cards/arrivals?to=`: when a card to this person can come, by their clock. */
        suspend fun arrivalsFor(userId: String): NetworkResult<HolidayCardArrivalsFor> = safeApiCall { api.arrivals(userId) }

        /**
         * `POST /api/mailbox/cards/preview`: the card as the other person will see it; nothing is sent. [CardLook.Unavailable]
         * when the server can't show it: it has no Look it over yet (a 404 without the server's code, as a server from
         * before it answers), or its answer can't be read. Sending still works there.
         */
        @Suppress("LongParameterList") // The card's choices, its request ID and its signature (plan 8.2), as the body has them.
        suspend fun preview(
            design: String,
            message: String,
            arrival: String,
            toUserId: String?,
            toEmail: String?,
            requestId: String? = null,
            toLink: Boolean = false,
            signature: CardSignature? = null,
            photo: String? = null,
            photoAlt: String? = null,
            voice: String? = null,
            travel: Boolean = false,
            linkName: String? = null,
            front: CardFrontBody? = null,
            photoLive: String? = null,
        ): CardLook {
            val body =
                SendHolidayCardBody(
                    design,
                    message,
                    arrival,
                    recipient(toUserId, toEmail, toLink, linkName),
                    requestId,
                    useStamp =
                        true.takeIf {
                            latest.value?.postageEnabled == true
                        },
                    signature = signature,
                    photo = photo,
                    photoAlt = photoAlt,
                    voice = voice,
                    // "Let it travel" (travelling card plan Part 2): left out for an ordinary card.
                    travel = true.takeIf { travel },
                    front = front,
                    photoLive = photoLive,
                )
            val response =
                when (val result = safeApiCall { api.preview(body) }) {
                    is NetworkResult.Success -> result.data
                    is NetworkResult.Failure ->
                        return if (result.error is NetworkError.Decoding) CardLook.Unavailable else CardLook.Failed(result.error)
                }
            if (response.isSuccessful) return response.body()?.let { CardLook.Shown(it) } ?: CardLook.Unavailable
            val error = runCatching { response.errorBody()?.string() }.getOrNull()
            val code = runCatching { JSONObject(error.orEmpty()).optString("code") }.getOrNull().orEmpty()
            return when (response.code()) {
                HTTP_NOT_FOUND -> if (code.isBlank()) CardLook.Unavailable else CardLook.Failed(NetworkError.NotFound)
                HTTP_UNAUTHORIZED -> CardLook.Failed(NetworkError.Unauthorized)
                HTTP_FORBIDDEN -> CardLook.Failed(NetworkError.Forbidden(error))
                in HTTP_SERVER_ERRORS -> CardLook.Failed(NetworkError.Server(response.code(), error))
                else -> CardLook.Failed(NetworkError.ClientError(response.code(), error))
            }
        }

        /** A person, an email address or a link (with the name on its envelope, if any): one of the three. */
        private fun recipient(
            toUserId: String?,
            toEmail: String?,
            toLink: Boolean,
            linkName: String?,
        ) = HolidayCardRecipient(userId = toUserId, email = toEmail, link = true.takeIf { toLink }, name = linkName?.takeIf { toLink })

        /** `GET /api/mailbox/cards/:id/link`: the link of a card by link that's still waiting for someone. */
        suspend fun cardLink(id: String): NetworkResult<String> =
            when (val result = safeApiCall { api.cardLink(id) }) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.link)
                is NetworkResult.Failure -> result
            }

        /** `POST /api/mailbox/cards/shared`: counts what was shared; whether it worked changes nothing for the person. */
        suspend fun cardShared(
            design: String,
            kind: String,
            format: String,
            withNote: Boolean,
        ) {
            safeApiCall { api.shared(HolidayCardSharedBody(design, kind, format, withNote)) }
        }

        /** The picture's share video in public storage, or null while the server has none (`card_share_video` off). */
        suspend fun shareVideoUrl(design: String): String? =
            (safeApiCall { api.shareVideo(design) } as? NetworkResult.Success)?.data?.url?.takeIf { it.isNotBlank() }

        /** `POST /api/mailbox/cards`: today's card, to a person by their user id or by email. */
        @Suppress("LongParameterList") // The card's choices, its request ID and its signature (plan 8.2), as the body has them.
        suspend fun send(
            design: String,
            message: String,
            arrival: String,
            toUserId: String?,
            toEmail: String?,
            requestId: String? = null,
            toLink: Boolean = false,
            signature: CardSignature? = null,
            photo: String? = null,
            photoAlt: String? = null,
            voice: String? = null,
            travel: Boolean = false,
            linkName: String? = null,
            front: CardFrontBody? = null,
            photoLive: String? = null,
        ): NetworkResult<SentHolidayCard> {
            val body =
                SendHolidayCardBody(
                    design,
                    message,
                    arrival,
                    recipient(toUserId, toEmail, toLink, linkName),
                    requestId,
                    useStamp =
                        true.takeIf {
                            latest.value?.postageEnabled == true
                        },
                    signature = signature,
                    photo = photo,
                    photoAlt = photoAlt,
                    voice = voice,
                    // "Let it travel" (travelling card plan Part 2): left out for an ordinary card.
                    travel = true.takeIf { travel },
                    front = front,
                    photoLive = photoLive,
                )
            return when (val result = safeApiCall { api.send(body) }) {
                is NetworkResult.Success -> {
                    latestFlow.update { if (it?.postageEnabled == true) it else it?.copy(today = result.data.card) }
                    cardSentFlow.tryEmit(result.data.card.id)
                    NetworkResult.Success(result.data.card.copy(link = result.data.link))
                }
                is NetworkResult.Failure -> result
            }
        }

        /** `GET /api/mailbox/cards/towns?q=`: towns for "Your town or ZIP code"; with no [q], the nearest town to offer. */
        suspend fun towns(q: String?): NetworkResult<CardTownsResponse> =
            safeApiCall { api.cardTowns(q?.trim()?.takeIf { it.isNotEmpty() }) }

        /** `PUT /api/mailbox/cards/town`: keeps the sender's town (asked once, D4); "Let it travel" knows it from then on. */
        suspend fun keepTown(id: String): NetworkResult<String?> =
            when (val result = safeApiCall { api.keepCardTown(CardTownBody(id)) }) {
                is NetworkResult.Success -> {
                    val town = result.data.town
                    latestFlow.update { cards -> cards?.copy(travel = cards.travel?.copy(town = town ?: cards.travel.town)) }
                    NetworkResult.Success(town)
                }
                is NetworkResult.Failure -> result
            }

        /** `POST /api/mailbox/cards/:id/pass-on/preview`: a pass-on's checks (travelling card Part 4); nothing is sent. */
        suspend fun passOnPreview(
            cardId: String,
            body: CardPassOnBody,
        ): NetworkResult<CardPassOnPreview> = safeApiCall { api.passOnPreview(cardId, body) }

        /** `POST /api/mailbox/cards/:id/pass-on`: "Send it on". Sent reads again; the link comes with the card by link. */
        suspend fun passOn(
            cardId: String,
            body: CardPassOnBody,
        ): NetworkResult<SentHolidayCard> =
            when (val result = safeApiCall { api.passOn(cardId, body) }) {
                is NetworkResult.Success -> {
                    cardSentFlow.tryEmit(result.data.card.id)
                    NetworkResult.Success(result.data.card.copy(link = result.data.link))
                }
                is NetworkResult.Failure -> result
            }

        /** `POST /api/mailbox/cards/:id/pass-on/take-back`: the card passed on comes back and its place is free. */
        suspend fun takeBackPassOn(passedId: String): NetworkResult<CardPassOnTakenBack> = safeApiCall { api.takeBackPassOn(passedId) }

        /** `POST /api/mailbox/cards/batch/preview`: a list's look; nothing is stored or sent. */
        suspend fun previewList(body: SendHolidayCardListBody): NetworkResult<HolidayCardListPreview> =
            safeApiCall { api.previewList(body) }

        /** `POST /api/mailbox/cards/batch`: the list, card by card. Sent reads again once any card went. */
        suspend fun sendList(body: SendHolidayCardListBody): NetworkResult<SendHolidayCardListResponse> {
            val result = safeApiCall { api.sendList(body) }
            if (result is NetworkResult.Success) {
                val sent = result.data.results.firstOrNull { it.status == "sent" }?.card
                sent?.let { cardSentFlow.tryEmit(it.id) }
                result.data.stamps?.let { noteStamps(it) }
            }
            return result
        }

        /** `PUT /api/mailbox/cards/:id/public`: anyone with the link may read the card, or it is private again. */
        suspend fun setPublic(
            cardId: String,
            isPublic: Boolean,
        ): NetworkResult<CardPublicResponse> = safeApiCall { api.setPublic(cardId, CardPublicRequest(isPublic)) }

        /** `POST /api/mailbox/cards/:id/take-back`: the day's card is free again, and it leaves Sent. */
        suspend fun takeBack(cardId: String): NetworkResult<TakeBackHolidayCardResponse> {
            val result = safeApiCall { api.takeBack(cardId) }
            when (result) {
                is NetworkResult.Success -> {
                    latestFlow.update { cards -> if (cards?.today?.id == cardId) cards.copy(today = null) else cards }
                    takenBackFlow.tryEmit(cardId)
                }
                // Refused: it was picked up or opened meanwhile, or it's gone. Sent and the flag read where it is now.
                is NetworkResult.Failure ->
                    if (result.error is NetworkError.ClientError || result.error is NetworkError.NotFound) movedOnFlow.tryEmit(cardId)
            }
            return result
        }

        /**
         * `POST /api/mailbox/cards/:id/email-again`: one more try at a card's email that didn't go out. Whatever the server
         * answered (it went, it still didn't, or the card moved on meanwhile), Sent reads where the card is now.
         */
        suspend fun emailAgain(cardId: String): NetworkResult<CardEmailedAgainResponse> {
            val result = safeApiCall { api.emailAgain(cardId) }
            if (result.reachedServer()) movedOnFlow.tryEmit(cardId)
            return result
        }

        /** `GET /api/mailbox/sent`: a page of the cards the person sent, newest first, after [before] (the last `next`). */
        suspend fun sent(
            before: String?,
            limit: Int = SENT_PAGE,
        ): NetworkResult<SentMailResponse> = safeApiCall { api.sent(before, limit, notDelivered()) }

        /**
         * Sent asks for the cards a block withdrew (the founder's B, memories contract section 8) only with card memories
         * on: older apps would read their `not_delivered` status as delivered.
         */
        private fun notDelivered(): String? = "not_delivered".takeIf { LaunchFeatures.holidayCardMemories }

        /** `GET /api/mailbox/sent/:id`: one card the person sent, with their note and its trail (Sent's row follows it). */
        suspend fun sentCard(id: String): NetworkResult<SentCard> =
            when (val result = safeApiCall { api.sentCard(id, notDelivered()) }) {
                is NetworkResult.Success -> {
                    sentReadFlow.tryEmit(result.data.item)
                    NetworkResult.Success(result.data.item)
                }
                is NetworkResult.Failure -> result
            }

        /** People a card can go to, by name (two letters or more): no businesses. */
        suspend fun searchPeople(query: String): NetworkResult<List<MailRecipientDto>> =
            when (val result = safeApiCall { composeApi.recipients(query, people = "1") }) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.recipients)
                is NetworkResult.Failure -> result
            }

        companion object {
            /** Sent reads 25 cards at a time. */
            const val SENT_PAGE = 25

            private val latestFlow = MutableStateFlow<HolidayCardsResponse?>(null)

            /** The account [latestFlow] was read for; null before the first answer and after a sign-out. */
            private val answeredForFlow = MutableStateFlow<String?>(null)

            /** Bumped at every sign-out: a read that started before it never writes its answer back. */
            @Volatile
            private var generation = 0L

            private val firstRead = Mutex()

            @Volatile
            private var lastReadAt = 0L

            private const val STALE_AFTER_MS = 60_000L

            private const val PREFS = "pantopus.holiday_cards"
            private const val OPEN_KEY = "open."
            private const val THANK_YOU_ENTRY_KEY = "thank_you_entry."
            private const val THANK_YOU_CLOSE_KEY = "thank_you_closes."
            private const val WAITING_ASKED_KEY = "waiting_asked."
            private const val WELCOME_SHUT_KEY = "welcome_shut."
            private const val SHEET_KEY = "sheet."
            private const val MADE_KEY = "made."

            /**
             * Cards are open: exactly when the Mailbox shows its "Send a Christmas card" row at the top of Me (the keys
             * `holiday_cards` and `mailbox` on, and the server says sending is open). Every other way into a card hides
             * with it (TABCARD §2).
             */
            fun cardsOpen(cards: HolidayCardsResponse?): Boolean =
                LaunchFeatures.holidayCards && LaunchFeatures.mailbox && cards?.sendsNow == true

            val latest: StateFlow<HolidayCardsResponse?> = latestFlow.asStateFlow()

            private val cardSentFlow = MutableSharedFlow<String>(extraBufferCapacity = 8)

            /** A card just sent: Sent reads again, and the Mailbox's flag goes up for a card to a person. */
            val cardSent: SharedFlow<String> = cardSentFlow.asSharedFlow()

            private val takenBackFlow = MutableSharedFlow<String>(extraBufferCapacity = 8)

            /** A card taken back, from the send screens or from Sent: Sent drops it and the flag comes down. */
            val takenBack: SharedFlow<String> = takenBackFlow.asSharedFlow()

            private val movedOnFlow = MutableSharedFlow<String>(extraBufferCapacity = 8)

            /**
             * A sent card moved on (picked up or opened) or is gone: a take-back was refused, its page read it in another
             * state than Sent shows, or Email it again was answered. Sent and the Mailbox's flag read again.
             */
            val movedOn: SharedFlow<String> = movedOnFlow.asSharedFlow()

            fun announceMovedOn(cardId: String) {
                movedOnFlow.tryEmit(cardId)
            }

            /** The digital stamps as a balance read just found them (a card sent, taken back, or a book bought): the row's line. */
            fun noteStamps(stamps: HolidayCardStamps) {
                latestFlow.update { cards -> if (cards?.postageEnabled == true) cards.copy(stamps = stamps) else cards }
            }

            private val sentReadFlow = MutableSharedFlow<SentCard>(extraBufferCapacity = 8)

            /** A sent card as its page just read it (Sent compares it with what it shows). */
            val sentRead: SharedFlow<SentCard> = sentReadFlow.asSharedFlow()

            // Kept until a Mailbox opens Sent: a card notice opens the card's page over a Mailbox that isn't open yet.
            private val showSentFlow = MutableSharedFlow<Unit>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

            /** "See it in Sent", or a card notice: the Mailbox opens Sent. */
            val showSent: SharedFlow<Unit> = showSentFlow.asSharedFlow()

            fun announceShowSent() {
                showSentFlow.tryEmit(Unit)
            }

            /** A Mailbox opened Sent for the last [announceShowSent]. */
            @OptIn(ExperimentalCoroutinesApi::class)
            fun showSentHandled() {
                showSentFlow.resetReplayCache()
            }

            /**
             * What the cards' own pages kept on this phone (`CardPageScreen`): the links of the cards made here, the keys that
             * take them back, and a card half written. The web view is only started for someone who opened one.
             */
            suspend fun forgetCardPages(context: Context) {
                val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val counts = prefs.all.keys.filter { it.startsWith(MADE_KEY) }
                if (counts.isEmpty()) return
                prefs.edit().apply { counts.forEach(::remove) }.apply()
                withContext(Dispatchers.Main) {
                    pagesOpen.forEach { end -> end() }
                    WebStorage.getInstance().deleteAllData()
                }
            }

            /** How to end each of the cards' pages on screen now, on the main thread. */
            val pagesOpen: MutableSet<() -> Unit> = CopyOnWriteArraySet()

            /**
             * Sign-out: nothing of this account's cards stays for the next one, and a read still on its way is dropped.
             * What this phone remembers per account (cards open at the last read, the waiting card asked) stays under
             * that account's id and is never read for another.
             */
            fun forgetAccount() {
                generation++
                showSentHandled()
                answeredForFlow.value = null
                latestFlow.value = null
                lastReadAt = 0L
            }
        }
    }

/** Step 4's "Look it over": the card as they'll see it, a server that can't show it (sending still works), or why not. */
sealed interface CardLook {
    data class Shown(
        val preview: HolidayCardPreview,
    ) : CardLook

    /** No Look it over on this server yet, or an answer that can't be read. */
    data object Unavailable : CardLook

    data class Failed(
        val error: NetworkError,
    ) : CardLook
}

/** The server answered, whatever it said; not offline, a lost connection or an answer that couldn't be read. */
internal fun NetworkResult<*>.reachedServer(): Boolean =
    when (this) {
        is NetworkResult.Success -> true
        is NetworkResult.Failure -> error.code != null
    }

private const val HTTP_UNAUTHORIZED = 401
private const val HTTP_FORBIDDEN = 403
private const val HTTP_NOT_FOUND = 404
private val HTTP_SERVER_ERRORS = 500..599
