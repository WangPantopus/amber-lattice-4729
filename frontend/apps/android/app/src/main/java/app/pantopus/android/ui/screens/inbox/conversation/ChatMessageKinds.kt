@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.runtime.Composable
import app.pantopus.android.data.api.models.chats.ChatMessageDto
import app.pantopus.android.data.api.models.chats.resolvedText
import app.pantopus.android.ui.screens.calls.ChatCallLineRow
import app.pantopus.android.ui.screens.inbox.items.ChatItemMessage

/**
 * Every row a conversation can show. A new kind of row: its case in [ChatTimelineRow], where the view model reads it
 * from the message, a view of its own, and its line here.
 */
@Composable
internal fun ChatTimelineRowView(
    row: ChatTimelineRow,
    moneyCardActions: ChatMoneyCardActions,
    quoteCardActions: ChatQuoteCardActions,
    reviewPrompt: ChatReviewPrompt?,
    bubble: @Composable (ChatBubbleContent) -> Unit,
) {
    when (row) {
        is ChatTimelineRow.DayDivider -> DayDividerRow(label = row.divider.label)
        is ChatTimelineRow.TopicDivider -> TopicDividerRow(label = row.label)
        is ChatTimelineRow.BroadcastReference -> BroadcastReferenceCard(reference = row.reference)
        is ChatTimelineRow.SystemNote -> SystemNoteRow(text = row.text)
        is ChatTimelineRow.VoiceCall -> ChatCallLineRow(row.messageId, row.line, row.isMine, row.time)
        is ChatTimelineRow.MoneyCard ->
            ChatMoneyCardRow(row.model, moneyCardActions, footer = reviewPrompt.footerFor(row.model.card.invoiceId))
        is ChatTimelineRow.QuoteCard ->
            ChatQuoteCardRow(row.card, quoteCardActions, footer = reviewPrompt.footerFor(row.card.id))
        is ChatTimelineRow.Bubble -> bubble(row.content)
    }
}

/**
 * Every kind of thing a bubble can hold. A new kind: its case in [ChatBubbleBody], its reading in the view model, a view
 * of its own, and its line here.
 */
@Composable
internal fun ChatBubbleScope.BubbleBody(body: ChatBubbleBody) {
    when (body) {
        is ChatBubbleBody.Text -> TextBody(body)
        is ChatBubbleBody.TextWithImages -> TextWithImagesBody(body)
        is ChatBubbleBody.Image -> PhotoBody(body)
        is ChatBubbleBody.Attachment -> FileBody(body)
        is ChatBubbleBody.SystemLink -> SystemLinkPill(body)
        is ChatBubbleBody.LocationCard ->
            ChatLocationCardView(
                card = body.card,
                isOutgoing = isOut,
                onOpen = { onOpenLocation(body.card.latitude, body.card.longitude) },
            )
        is ChatBubbleBody.GigOfferCard ->
            ChatGigOfferCardView(
                card = body.card,
                isOutgoing = isOut,
                onOpen = { body.card.gigId.takeIf { it.isNotBlank() }?.let(onOpenGig) },
            )
        is ChatBubbleBody.ListingOfferCard ->
            ChatListingOfferCardView(
                card = body.card,
                isOutgoing = isOut,
                onOpen = { body.card.listingId.takeIf { it.isNotBlank() }?.let(onOpenListing) },
            )
        is ChatBubbleBody.Item -> ChatItemMessage(body.item, isOut)
        is ChatBubbleBody.AiReply ->
            AiReplyBubble(body = body, hasTail = content.hasTail, onUseDraft = onUseAIDraft, actions = aiReplyActions)
    }
}

/** A thing someone sent (`metadata.item`) or asked for (`metadata.ask`), or a message that is only a Pantopus link. */
internal fun itemIn(message: ChatMessageDto): ChatItemBubble? {
    val sent = message.metadata?.get("item") as? Map<*, *>
    val ref = sent?.let { item -> (item["kind"] as? String)?.let { kind -> (item["id"] as? String)?.let { "$kind:$it" } } }
    val linked = linkedItemIn(message)?.takeIf { ONLY_A_LINK.matches(message.resolvedText.trim()) }
    if (ref == null && message.metadata?.get("ask") !is Map<*, *>) return linked
    return ChatItemBubble(message.id, ref, message.item, message.resolvedText, message.syncVersion)
}

/** The card of a Pantopus link among a message's words. */
internal fun linkedItemIn(message: ChatMessageDto): ChatItemBubble? {
    val isLinked = message.item != null || message.hasItem
    val isSent = message.metadata?.let { "item" in it || "ask" in it } == true
    return if (isLinked && !isSent) {
        ChatItemBubble(message.id, null, message.item, message.resolvedText, message.syncVersion)
    } else {
        null
    }
}

private val ONLY_A_LINK = Regex("""https?://\S+""")
