package app.pantopus.android.ui.screens.inbox.conversation

import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCards
import app.pantopus.android.data.api.models.chats.ChatMessageDto
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * The quote cards of one open chat (Wave C). A message read with the history carries its card; one that came or changed
 * by socket carries none, so its card is read once per change and the one already drawn stays until then. A card that
 * can't be read leaves the message's own line. Every quote the app hears about elsewhere (a button, a sheet) arrives
 * through [BusinessQuotesRepository.cards]. [onChange] redraws the chat around a card that changed.
 */
internal class ChatQuoteCards(
    private val quotes: BusinessQuotesRepository?,
    private val scope: CoroutineScope,
    private val onChange: (BusinessQuoteCardDto) -> Unit,
) {
    private val cards = mutableMapOf<String, BusinessQuoteCardDto>()

    /** The card each message last came with, so drawing the chat again never puts an older one back. */
    private val fromHistory = mutableMapOf<String, Any>()

    /** The newest version of each message whose card has been read or asked for. */
    private val versions = mutableMapOf<String, Long>()

    private var listening = false

    /** The live card for a server-written quote message, or null to draw its line. */
    fun cardOf(message: ChatMessageDto): BusinessQuoteCardDto? {
        val quoteId = quoteIdOf(message) ?: return null
        listen()
        val version = message.syncVersion ?: 0
        val carried = message.quote
        if (carried != null) {
            if (fromHistory.put(message.id, carried) != carried) BusinessQuoteCards.parse(carried)?.let { cards[quoteId] = it }
            versions[message.id] = maxOf(version, versions[message.id] ?: 0)
        } else if (version > (versions[message.id] ?: -1)) {
            versions[message.id] = version
            // Answered by every open chat's own listener, this one included.
            scope.launch { quotes?.quote(quoteId) }
        }
        return cards[quoteId]
    }

    /** Reads the quotes that can still change again: back from paying, or after the other side acted meanwhile. */
    fun refresh(messages: List<ChatMessageDto>) {
        val repo = quotes ?: return
        messages
            .mapNotNull(::quoteIdOf)
            .distinct()
            .filter { cards[it]?.state !in CLOSED_STATES }
            .takeLast(MAX_REFRESHED)
            .forEach { id -> scope.launch { repo.quote(id) } }
    }

    private fun quoteIdOf(message: ChatMessageDto): String? {
        if (message.resolvedTypeIsSystem()) {
            val meta = message.metadata
            if (meta?.get("kind") == "quote") return (meta["quote_id"] as? String)?.takeIf { it.isNotBlank() } ?: message.id
            if (message.quote != null) return message.id
        }
        return null
    }

    private fun ChatMessageDto.resolvedTypeIsSystem(): Boolean = (messageType ?: type) == "system"

    private fun listen() {
        val repo = quotes ?: return
        if (listening) return
        listening = true
        scope.launch {
            repo.cards.collect { card ->
                if (cards.put(card.id, card) != card) onChange(card)
            }
        }
    }

    private companion object {
        /** States a quote never leaves. */
        val CLOSED_STATES = setOf("declined", "expired", "withdrawn", "replaced", "done")

        /** A long chat's older open quotes are read with its history; coming back checks only the newest. */
        const val MAX_REFRESHED = 6
    }
}
