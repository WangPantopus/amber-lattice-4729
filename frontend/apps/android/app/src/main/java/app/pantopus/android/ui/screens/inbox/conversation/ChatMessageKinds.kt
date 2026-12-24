@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.runtime.Composable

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
        is ChatBubbleBody.AiReply ->
            AiReplyBubble(body = body, hasTail = content.hasTail, onUseDraft = onUseAIDraft, actions = aiReplyActions)
    }
}
