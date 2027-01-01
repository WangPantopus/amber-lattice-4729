@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.mailbox.mailbox_root

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.mailbox.SentCard
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.mailbox.HolidayCardsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.mailbox.cards.CardButton
import app.pantopus.android.ui.screens.mailbox.cards.CardButtonKind
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardTimes
import app.pantopus.android.ui.screens.mailbox.cards.TiltedThumb
import app.pantopus.android.ui.screens.mailbox.cards.saidName
import app.pantopus.android.ui.screens.mailbox.cards.table.CardFrontThumbnail
import app.pantopus.android.ui.screens.mailbox.cards.table.PhotoStyles
import app.pantopus.android.ui.screens.mailbox.components.MailKind
import app.pantopus.android.ui.screens.mailbox.components.MailPiece
import app.pantopus.android.ui.screens.mailbox.components.MailPieceCard
import app.pantopus.android.ui.screens.mailbox.components.MailPieceModel
import app.pantopus.android.ui.screens.mailbox.components.MailSender
import app.pantopus.android.ui.screens.mailbox.components.MailStamp
import app.pantopus.android.ui.screens.mailbox.components.mailMessage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import javax.inject.Inject

/** A card the person sent, as Sent draws it: the envelope as they got it, who it went to, and where it is. */
data class MailSentRow(
    val card: SentCard,
    val envelope: MailPieceModel,
    /** "To Maya O. · Christmas card", "To d***@example.com · by email". */
    val title: String,
    /** "Arrives with their 7 a.m. mail on Fri, Dec 11", "In their mailbox since Thu, Dec 10" … */
    val line: String,
    /** The day it was sent, by the sender's clock. */
    val day: LocalDate?,
)

/** The cards sent on one day, under its heading: Today, Yesterday, a weekday this week, else the date. */
data class MailSentDay(
    val id: String,
    val title: String,
    val rows: List<MailSentRow>,
)

/** What Sent shows. */
sealed interface MailSentState {
    data object Loading : MailSentState

    data class Loaded(
        /** Cards to a person still waiting for the carrier's 7 a.m. pickup (the flag's cards), at the top. */
        val waiting: List<MailSentRow>,
        val days: List<MailSentDay>,
        val hasMore: Boolean,
        /** Why the next page failed; the cards stay and the end of the list offers Try again. */
        val loadMoreError: String? = null,
    ) : MailSentState

    data object Empty : MailSentState

    data class Error(
        val message: String,
    ) : MailSentState
}

/**
 * Sent, in the Mailbox (launch key `mailbox`; drawing `M2-Sent`): what the person sent, newest first, 25 at a time.
 * Cards still waiting for the 7 a.m. pickup sit at the top; the rest go by the day they were sent. Shows only how each
 * one is doing, never what the other person did with it. Take it back works from here until the pickup (by email: until
 * they open it). Reads `GET /api/mailbox/sent`; takes back `POST /api/mailbox/cards/:id/take-back`.
 */
@HiltViewModel
class MailSentViewModel
    @Inject
    constructor(
        private val cards: HolidayCardsRepository,
        private val network: NetworkMonitor,
    ) : ViewModel() {
        private val _state = MutableStateFlow<MailSentState>(MailSentState.Loading)
        val state: StateFlow<MailSentState> = _state.asStateFlow()

        private val _takingBack = MutableStateFlow<String?>(null)

        /** The card being taken back, while it is. */
        val takingBack: StateFlow<String?> = _takingBack.asStateFlow()

        private val _takeBackError = MutableStateFlow<Pair<String, String>?>(null)

        /** A card that couldn't be taken back, and why (the server's sentence). */
        val takeBackError: StateFlow<Pair<String, String>?> = _takeBackError.asStateFlow()

        private val loaded = mutableListOf<SentCard>()
        private var next: String? = null
        private var zone: ZoneId = ZoneId.systemDefault()
        private var lastReadAt: Instant? = null
        private var loadMoreError: String? = null
        private var loadingMore = false

        /** Bumped on every read from the top, so a late page from an earlier read is dropped. */
        private var generation = 0

        init {
            // Taken back here, on its own page or from the card screens: it leaves Sent.
            viewModelScope.launch { HolidayCardsRepository.takenBack.collect { drop(it) } }
            // Sent from the card screens: once Sent has been read, it reads again with the new card.
            viewModelScope.launch { HolidayCardsRepository.cardSent.collect { if (lastReadAt != null) refresh() } }
            // A card moved on (picked up or opened meanwhile; too late to take back, or its page found it so): read where
            // everything is now. The Mailbox reads its flag again on the same news.
            viewModelScope.launch { HolidayCardsRepository.movedOn.collect { if (lastReadAt != null) refresh() } }
            viewModelScope.launch {
                HolidayCardsRepository.sentRead.collect { if (movedOn(it)) HolidayCardsRepository.announceMovedOn(it.id) }
            }
        }

        /** Sent opened: read it the first time, after a while, or on a new day ([zone]: the sender's own clock). */
        fun show(zone: ZoneId) {
            this.zone = zone
            val read = lastReadAt
            val now = Instant.now()
            val stale =
                read == null ||
                    _state.value is MailSentState.Error ||
                    read.atZone(zone).toLocalDate() != now.atZone(zone).toLocalDate() ||
                    Duration.between(read, now) > STALE_AFTER
            if (stale) refresh() else publish()
        }

        /** Pull to refresh and Try again: read from the top; what's shown stays until the answer comes. */
        fun refresh() {
            val gen = ++generation
            lastReadAt = Instant.now()
            if (loaded.isEmpty()) _state.value = MailSentState.Loading
            viewModelScope.launch {
                val result = cards.sent(before = null)
                if (gen != generation) return@launch
                when (result) {
                    is NetworkResult.Success -> {
                        loaded.clear()
                        loaded.addAll(result.data.items)
                        next = result.data.next
                        loadMoreError = null
                        publish()
                    }
                    is NetworkResult.Failure -> {
                        loaded.clear()
                        next = null
                        val message = result.error.mailMessage(online = network.isOnline.value, doing = "load what you sent")
                        _state.value = MailSentState.Error(message)
                    }
                }
            }
        }

        /** Near the end of the list: the next 25, unless the last page failed (then only [retryLoadMore] asks). */
        fun loadMore() {
            val before = next ?: return
            if (loadingMore || loadMoreError != null) return
            loadingMore = true
            val gen = generation
            viewModelScope.launch {
                val result = cards.sent(before = before)
                loadingMore = false
                if (gen != generation) return@launch
                when (result) {
                    is NetworkResult.Success -> {
                        val known = loaded.map { it.id }.toSet()
                        loaded.addAll(result.data.items.filterNot { it.id in known })
                        next = result.data.next
                    }
                    is NetworkResult.Failure ->
                        loadMoreError = result.error.mailMessage(online = network.isOnline.value, doing = "load more of your mail")
                }
                publish()
            }
        }

        fun retryLoadMore() {
            if (loadMoreError == null) return
            loadMoreError = null
            publish()
            loadMore()
        }

        /** Take it back (confirmed by the screen): until the pickup, or by email until they open it. */
        fun takeBack(id: String) {
            if (_takingBack.value != null) return
            _takingBack.value = id
            _takeBackError.value = null
            viewModelScope.launch {
                when (val result = cards.takeBack(id)) {
                    // The repository says it was taken back; [drop] takes it out of the list. Too late, it says so
                    // too, and the list reads again ([HolidayCardsRepository.movedOn]): the row shows where it is now.
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure -> _takeBackError.value = id to takeBackMessage(result.error)
                }
                _takingBack.value = null
            }
        }

        private fun drop(id: String) {
            if (loaded.removeAll { it.id == id }) publish()
        }

        /** The list shows [card] in another state than its page just read (the pickup, an arrival or its email came since). */
        private fun movedOn(card: SentCard): Boolean {
            val shown = loaded.firstOrNull { it.id == card.id } ?: return false
            return shown.status != card.status ||
                shown.canTakeBack != card.canTakeBack ||
                shown.emailSendAt != card.emailSendAt ||
                shown.emailStatus != card.emailStatus
        }

        private fun publish() {
            if (loaded.isEmpty()) {
                _state.value = MailSentState.Empty
                return
            }
            val today = Instant.now().atZone(zone).toLocalDate()
            val rows = loaded.map { MailSentWords.row(it, zone) }
            val days =
                rows
                    .filterNot { it.card.status == "waiting" }
                    .groupBy { it.day }
                    .map { (day, dayRows) ->
                        MailSentDay(id = day?.toString() ?: "earlier", title = MailSentWords.dayTitle(day, today), rows = dayRows)
                    }
            _state.value =
                MailSentState.Loaded(
                    waiting = rows.filter { it.card.status == "waiting" },
                    days = days,
                    hasMore = next != null,
                    loadMoreError = loadMoreError,
                )
        }

        private fun takeBackMessage(error: NetworkError): String =
            when (error) {
                is NetworkError.NotFound -> "This card isn’t here any more."
                else -> error.mailMessage(online = network.isOnline.value, doing = "take your card back")
            }

        private companion object {
            /** Sent reads again when it shows after this long: a card's pickup or arrival may have come. */
            val STALE_AFTER: Duration = Duration.ofMinutes(5)
        }
    }

/** A card by email's email that hasn't gone out: the server keeps trying for about an hour, then gives up. */
enum class SentEmailTrouble { Retrying, Failed }

/** How Sent says where a card is (the list and the card's own page say it the same way). */
object MailSentWords {
    private val weekday = DateTimeFormatter.ofPattern("EEEE", Locale.US)
    private val longDay = DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.US)
    private val postmark = DateTimeFormatter.ofPattern("MMM d", Locale.US)

    fun row(
        card: SentCard,
        zone: ZoneId,
    ): MailSentRow =
        MailSentRow(
            card = card,
            envelope = envelope(card).takenOutOnceTheyHaveIt(card),
            title = title(card),
            line = line(card, zone),
            day = HolidayCardTimes.parse(card.sentAt)?.atZone(zone)?.toLocalDate(),
        )

    /**
     * Sent today by the sender's clock: taking it back frees today's card. Never a card passed on (travelling card plan
     * Part 4) or one by link that took no stamp (`link_free`), which are free and never the day's card.
     */
    fun sentToday(
        card: SentCard,
        zone: ZoneId,
    ): Boolean =
        card.travel?.passedOn != true &&
            !card.noStamp &&
            HolidayCardTimes.parse(card.sentAt)?.atZone(zone)?.toLocalDate() == Instant.now().atZone(zone).toLocalDate()

    /** Taking it back gives its stamp back: with stamp books on, and never for a card passed on or by link, which took none. */
    fun stampComesBack(
        card: SentCard,
        postageEnabled: Boolean,
    ): Boolean = postageEnabled && card.travel?.passedOn != true && !card.noStamp

    /** A waiting link without a name can come back from the server addressed to "them". */
    fun nameOnEnvelope(card: SentCard): String? =
        card.toName?.takeUnless { it.isBlank() || (card.byLink && card.status != "claimed" && it == "them") }

    /** "To Maya O. · Christmas card"; by email "To d***@example.com · by email". */
    fun title(card: SentCard): String {
        val name = nameOnEnvelope(card)
        val to = name ?: "them"
        if (card.byLink) return if (name != null || card.status == "claimed") "To $to · by link" else "To whoever opens your link"
        val kind = if (card.kind == "letter") "Letter" else card.name?.replaceFirstChar { it.uppercase() } ?: "Christmas card"
        return if (card.byEmail && card.kind != "letter") "To $to · by email" else "To $to · $kind"
    }

    /** Where it is, in a line: their 7 a.m. mail by their day, never turned into the sender's hours. */
    fun line(
        card: SentCard,
        zone: ZoneId,
    ): String {
        val day = HolidayCardTimes.shortDay(card.arrivesOn ?: card.arrivesAt, zone)
        if (card.byLink) linkLine(card)?.let { return it }
        return when (card.status) {
            "waiting" ->
                when {
                    card.arrival == "christmas_morning" -> "Arrives on Christmas morning"
                    card.sealed -> "Arrives with their 7 a.m. mail on $day, sealed until Christmas"
                    else -> "Arrives with their 7 a.m. mail on $day"
                }
            "picked_up" -> "Arrives on Christmas morning"
            "delivered" -> if (card.sealed) "In their mailbox, sealed until Christmas" else "In their mailbox since $day"
            "email_waiting" -> emailWaitingLine(card, zone)
            "claimed" -> if (card.kind == "letter") "They claimed your letter" else "They joined Pantopus and have it"
            "expired" -> if (card.kind == "letter") "The claim link expired" else "They didn’t save it to a mailbox in 90 days"
            // A block withdrew it before it came (memories contract section 8): never why or when.
            "not_delivered" -> "Couldn’t be delivered"
            else -> ""
        }
    }

    /**
     * Nothing has been emailed to them yet: its email is set for later (`email_send_at`), or it didn't go out and is still
     * being tried or was given up (`email_status`). Taking it back then means nothing will go out.
     */
    fun notEmailedYet(card: SentCard): Boolean = card.emailSendAt != null || card.emailStatus == "retrying" || card.emailStatus == "failed"

    /**
     * A card by email whose email hasn't gone out while it waits (the server's `email_status`): still being tried, or
     * given up. Null once it went, for a link, and for a word this app doesn't know.
     */
    fun emailTrouble(card: SentCard): SentEmailTrouble? {
        if (card.status != "email_waiting" || card.byLink) return null
        return when (card.emailStatus) {
            "retrying" -> SentEmailTrouble.Retrying
            "failed" -> SentEmailTrouble.Failed
            else -> null
        }
    }

    /**
     * By email, still waiting: that its email hasn't gone out, else when it goes while it's set for the sender's 7 a.m.
     * or Christmas morning (nothing is emailed before then), else that it waits for them to open or claim it.
     */
    private fun emailWaitingLine(
        card: SentCard,
        zone: ZoneId,
    ): String =
        when (emailTrouble(card)) {
            SentEmailTrouble.Retrying -> "The email didn’t go out yet. Trying again"
            SentEmailTrouble.Failed -> "The email didn’t go out"
            null ->
                when {
                    card.emailSendAt != null -> "Email goes ${HolidayCardTimes.emailGoesAt(card.emailSendAt, zone)}"
                    card.kind == "letter" -> "Waiting for them to claim it"
                    else -> "Waiting for them to save it to a mailbox"
                }
        }

    /** A card by link, in a line; null for a state the words below already say. */
    private fun linkLine(card: SentCard): String? =
        when (card.status) {
            "email_waiting" -> "Waiting for someone to save it to a mailbox"
            "claimed" -> "${card.toName?.takeIf { it.isNotBlank() } ?: "Someone"} opened your link and has your card"
            "expired" -> "Nobody saved it to a mailbox in 90 days"
            else -> null
        }

    /** A day's heading, by the sender's clock: Today, Yesterday, a weekday within the week, else "Wednesday, December 2". */
    fun dayTitle(
        day: LocalDate?,
        today: LocalDate,
    ): String =
        when {
            day == null -> "Earlier"
            day == today -> "Today"
            day == today.minusDays(1) -> "Yesterday"
            ChronoUnit.DAYS.between(day, today) in 2..6 -> day.format(weekday)
            else -> day.format(longDay)
        }

    /**
     * In the list, a card the other person has (delivered, or a link or email they claimed, not sealed) is drawn taken
     * out of its envelope, "To {first name}", as their Mailbox shows it opened (plan Part 4, launch key `card_table`).
     */
    private fun MailPieceModel.takenOutOnceTheyHaveIt(card: SentCard): MailPieceModel {
        val face = this.card ?: return this
        val theyHaveIt = !card.sealed && (card.status == "delivered" || card.status == "claimed")
        if (!LaunchFeatures.cardTable || !theyHaveIt) return this
        val first = saidName(card.toName).ifEmpty { "them" }
        val sentFace = card.card
        return copy(
            opened = true,
            card =
                face.copy(
                    caption = sentFace?.frontThumb?.rowCaption ?: sentFace?.caption,
                    paper = sentFace?.paper,
                    sentTo = first,
                    year = sentFace?.year,
                    frontThumb = sentFace?.frontThumb,
                    strip = sentFace?.ownStrip,
                    mailedOn = card.envelope?.postmarkedOn,
                ),
        )
    }

    /**
     * The envelope as they got it: their name only (never an address), whole (never torn or opened), postmarked by
     * their clock once the carrier has it (none while it waits for the pickup), and sealed while it's sealed.
     */
    fun envelope(card: SentCard): MailPieceModel {
        val design = card.card?.design.orEmpty()
        val posted = card.envelope?.postmarkedOn?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
        val from = card.envelope?.from?.takeIf { it.isNotBlank() } ?: "You"
        val to = nameOnEnvelope(card) ?: if (card.byLink && card.status != "claimed") "Their name" else "them"
        val state = if (card.sealed) "sealed until Christmas morning" else "in its envelope"
        return MailPieceModel(
            id = card.id,
            kind = MailKind.Letter,
            from = from,
            fromLine = null,
            to = to,
            toLine = null,
            sender = MailSender.Neighbor,
            opened = false,
            special = false,
            fade = 1f,
            postmarkTown = null,
            postmarkDay = posted?.format(postmark)?.uppercase(Locale.US).orEmpty(),
            postmarkYear = posted?.year?.toString().orEmpty(),
            stamp = card.card?.let { MailStamp.forCard(it.number, it.design.orEmpty()) } ?: MailStamp.forPiece(card.id),
            note = null,
            meta = "",
            accessibilityLabel = "${if (card.kind == "letter") "Letter" else kindTitle(card)} from $from to $to, $state.",
            // A reply this person wrote (plan Part 3): the card it answers, with "You wrote back" across it.
            card =
                card.cardReply?.let { MailPieceCard(it.design, sealed = false, caption = it.caption, paper = it.paper, replyFrom = "You") }
                    ?: if (card.kind == "letter") null else MailPieceCard(design = design, sealed = card.sealed, name = card.name),
        )
    }

    /** "Christmas card", or a thank-you card's name as a title ("Thank-you card"; cards-next Wave 5). */
    private fun kindTitle(card: SentCard): String = card.name?.replaceFirstChar { it.uppercase() } ?: "Christmas card"
}

/**
 * Sent's rows in the Mailbox's list: "What you've sent, newest first.", the cards waiting for the pickup in their well,
 * then the rest by the day they were sent; empty, error (Try again) and the next page's footer as the Mailbox has them.
 */
internal fun LazyListScope.sentItems(
    state: MailSentState,
    takingBack: String?,
    takeBackError: Pair<String, String>?,
    onOpen: (SentCard) -> Unit,
    onTakeBack: (SentCard) -> Unit,
    onRetry: () -> Unit,
    onRetryMore: () -> Unit,
) {
    item(key = "sentIntro") {
        Text(
            "What you’ve sent, newest first.",
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s2).testTag("mailSent"),
        )
    }
    when (state) {
        MailSentState.Loading -> items(SENT_SKELETONS, key = { "sentSkeleton-$it" }) { MailPieceSkeleton() }
        is MailSentState.Error -> item(key = "sentError") { MailboxErrorCard(state.message, onRetry) }
        MailSentState.Empty ->
            item(
                key = "sentEmpty",
            ) { MailboxEmptyCard("Nothing sent yet.", "Letters and cards you send show up here, with when they arrive.") }
        is MailSentState.Loaded -> {
            if (state.waiting.isNotEmpty()) {
                item(key = "sentWaitingTitle") { MailSectionHeader("Waiting for pickup") }
                item(key = "sentWaiting") {
                    SentWaitingWell(state.waiting, takingBack, takeBackError, onOpen, onTakeBack)
                }
            }
            state.days.forEach { day ->
                item(key = "sentDay-${day.id}", contentType = "heading") { MailSectionHeader(day.title) }
                items(day.rows, key = { "sent-${it.card.id}" }, contentType = { "sent" }) { row ->
                    SentRow(
                        row = row,
                        takingBack = takingBack == row.card.id,
                        error = takeBackError?.takeIf { it.first == row.card.id }?.second,
                        onOpen = { onOpen(row.card) },
                        onTakeBack = { onTakeBack(row.card) },
                        modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s2),
                    )
                }
            }
            if (state.hasMore || state.loadMoreError != null) {
                item(key = "sentFooter") { MailboxListFooter(state.loadMoreError, onRetryMore) }
            }
        }
    }
}

/** The cards waiting for the 7 a.m. pickup, in a sunken well like the outgoing slot: envelopes not postmarked yet. */
@Composable
private fun SentWaitingWell(
    rows: List<MailSentRow>,
    takingBack: String?,
    takeBackError: Pair<String, String>?,
    onOpen: (SentCard) -> Unit,
    onTakeBack: (SentCard) -> Unit,
) {
    Column(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s4, vertical = Spacing.s1)
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(PantopusColors.mailCounter)
                .padding(Spacing.s3)
                .testTag("mailSentWaiting"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        rows.forEach { row ->
            SentRow(
                row = row,
                takingBack = takingBack == row.card.id,
                error = takeBackError?.takeIf { it.first == row.card.id }?.second,
                onOpen = { onOpen(row.card) },
                onTakeBack = { onTakeBack(row.card) },
            )
        }
    }
}

/** One sent card: its envelope, its picture small beside who it went to and where it is, and Take it back while it can. */
@Composable
private fun SentRow(
    row: MailSentRow,
    takingBack: Boolean,
    error: String?,
    onOpen: () -> Unit,
    onTakeBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    // A line can end on "a.m." ("Email goes Mon, Nov 16 at 7 a.m."): one period, not two.
    val spoken = "${row.title.replace(" · ", ", ")}. ${row.line.removeSuffix(".")}."
    Column(modifier = modifier.fillMaxWidth().testTag("mailSentRow.${row.card.id}")) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(onClickLabel = "Open the mail", onClick = onOpen)
                    .clearAndSetSemantics {
                        contentDescription =
                            row.card.card?.frontThumb?.let { "$spoken ${PhotoStyles.spoken(it) ?: it.rowCaption}" } ?: spoken
                        role = Role.Button
                    },
        ) {
            MailPiece(row.envelope)
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                row.card.card?.let { face ->
                    face.design?.let { design ->
                        CardFrontThumbnail(
                            face.frontThumb,
                            face.paper,
                            face.year,
                            row.card.envelope?.postmarkedOn,
                            Modifier.width(30.dp).rotate(-3f).shadow(4.dp, RoundedCornerShape(2.dp)),
                            strip = face.ownStrip,
                        ) {
                            TiltedThumb(design, width = 30.dp, tilt = -3f, pictureHeight = face.height, paper = face.paper)
                        }
                    }
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(row.title, fontSize = 13.sp, lineHeight = 18.sp, color = PantopusColors.appTextStrong)
                    if (row.line.isNotEmpty()) {
                        Text(row.line, fontSize = 13.sp, lineHeight = 18.sp, color = PantopusColors.appTextSecondary)
                    }
                }
            }
        }
        if (row.card.canTakeBack) {
            CardButton(
                "Take it back",
                onClick = onTakeBack,
                kind = CardButtonKind.Paper,
                fill = false,
                busy = takingBack,
                modifier = Modifier.align(Alignment.End).padding(top = Spacing.s2).testTag("mailSentTakeBack.${row.card.id}"),
            )
        }
        error?.let {
            Text(
                it,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.error,
                modifier = Modifier.padding(top = Spacing.s2).semantics { liveRegion = LiveRegionMode.Assertive },
            )
        }
    }
}

/** Card-shaped placeholders while Sent is read. */
private const val SENT_SKELETONS = 3
