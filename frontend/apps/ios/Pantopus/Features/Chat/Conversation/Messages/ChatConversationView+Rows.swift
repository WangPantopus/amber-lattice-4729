//
//  ChatConversationView+Rows.swift
//  Pantopus
//
//  How each row of a conversation is drawn. A new kind of row: its case in
//  `ChatTimelineRow`, a view of its own beside this file, and its line in
//  `timelineRowView`.
//

// swiftlint:disable multiple_closures_with_trailing_closure

import SwiftUI

extension ChatConversationView {
    @ViewBuilder
    func timelineRowView(_ row: ChatTimelineRow, rowWidth: CGFloat) -> some View {
        switch row {
        case let .dayDivider(divider):
            ChatDayDividerRow(label: divider.label)
        case let .topicDivider(divider):
            ChatTopicDividerRow(label: divider.label)
        case let .broadcastReference(reference):
            ChatBroadcastReferenceCard(reference: reference)
        case let .bubble(bubble):
            bubbleRowView(bubble, rowWidth: rowWidth)
                .onAppear { viewModel.noteRowAppeared(bubble.id) }
        case let .systemLine(line):
            ChatSystemLineRow(text: line.label)
        case let .voiceCall(call):
            ChatCallLineView(id: call.id, line: call.line, isMine: call.side == .outgoing, time: call.stamp)
        case let .moneyCard(card):
            ChatMoneyCardView(
                row: card,
                onOpen: { openMoneyCard($0) },
                onAction: { action, invoiceId in
                    Task { await viewModel.moneyCardAction(action, invoiceId: invoiceId) }
                },
                onListBusiness: {
                    leaveWithoutKeyboard()
                    DeepLinkRouter.shared.handle(path: "/businesses/new")
                }
            )
            if let ask = reviewing.ask(aboutBill: card.card.invoiceId) {
                ChatReviewStars(ask: ask) { reviewing.write(ask, stars: $0) }
            }
        case let .quoteCard(quote):
            ChatQuoteCardView(
                row: quote,
                onOpen: { quoting.open(quote.card) },
                termsAreRead: { await quoting.termsAreRead(quote.card, in: viewModel.quotes) },
                onAction: { quoting.act($0, on: quote.card, chat: viewModel, openInvoice: openMoneyCard) }
            )
            // A quote can be reviewable on the business's page without its card asking.
            if quote.card.actions.review { reviewStars(about: quote.card.id) }
        }
    }

    @ViewBuilder
    func reviewStars(about id: String) -> some View {
        if let ask = reviewing.ask(about: id) {
            ChatReviewStars(ask: ask) { reviewing.write(ask, stars: $0) }
        }
    }

    /// Wraps the bubble in selection chrome while bulk-select is
    /// active: a leading check toggle on the user's own persisted
    /// messages, with row taps toggling membership.
    @ViewBuilder
    func bubbleRowView(_ bubble: ChatBubbleContent, rowWidth: CGFloat) -> some View {
        // Excludes in-flight (`client_`) rows and AI-thread local rows
        // (`ai_user_` / `ai_assistant_`) — neither is persisted, so the
        // bulk-delete loop could never delete them server-side.
        let selectable = viewModel.canManageMessage(bubble.id)
            && !bubble.id.hasPrefix("client_") && !bubble.id.hasPrefix("ai_")
        if isSelecting {
            let isSelected = selectedMessageIds.contains(bubble.id)
            HStack(alignment: .center, spacing: Spacing.s2) {
                Icon(
                    isSelected ? .checkCircle : .circle,
                    size: 20,
                    strokeWidth: 2,
                    color: isSelected ? Theme.Color.primaryInk : Theme.Color.appTextMuted
                )
                .frame(width: 28, height: 28)
                .opacity(selectable ? 1 : 0)
                // 36 = the 28pt check column + the 8pt HStack spacing.
                chatBubbleRow(bubble, rowWidth: max(0, rowWidth - 36))
                    .allowsHitTesting(false)
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.md, when: selectable)
            .onTapGesture {
                guard selectable else { return }
                if isSelected {
                    selectedMessageIds.remove(bubble.id)
                } else {
                    selectedMessageIds.insert(bubble.id)
                }
            }
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("chatSelectableRow_\(bubble.id)")
        } else {
            chatBubbleRow(bubble, rowWidth: rowWidth)
        }
    }

    func chatBubbleRow(_ bubble: ChatBubbleContent, rowWidth: CGFloat) -> some View {
        ChatBubbleRow(
            content: bubble,
            rowWidth: rowWidth,
            incomingInitials: incomingInitials,
            aiStatus: viewModel.aiStatus,
            // While messages are being picked, a tap picks the message instead.
            onOpenSender: isSelecting ? nil : bubble.senderUserId.map { userId in { @MainActor in onOpenProfile(userId) } },
            onVerifyIdentity: { Task { await viewModel.verifyIdentityAndAskAgain(messageId: bubble.id) } },
            canManage: viewModel.canManageMessage(bubble.id),
            canDiscard: viewModel.canDiscardMessage(bubble.id),
            onLockedAction: { upgradePromptPresented = true },
            onReply: { viewModel.beginReply(to: bubble.id) },
            onEdit: { viewModel.beginEdit(messageId: bubble.id) },
            // Deleting removes the message for everyone, so confirm it as
            // bulk delete does.
            onDelete: { pendingDeleteId = bubble.id },
            onBeginSelect: {
                isSelecting = true
                selectedMessageIds = [bubble.id]
            },
            onReact: { reaction in Task { await viewModel.react(messageId: bubble.id, reaction: reaction) } },
            onUseAIDraft: { draft in
                // A pickup-days card saves here; once saved it opens Today, where the days show.
                if let pickup = draft.pickup {
                    if pickup.save == .saved, let today = URL(string: "pantopus://today") {
                        openPantopusLink(today)
                    } else {
                        Task { await viewModel.savePickupSchedule(draft) }
                    }
                    return
                }
                leaveWithoutKeyboard()
                onUseAIDraft(draft)
            },
            onOpenGig: openGigDetail,
            onOpenListing: openListingDetail,
            onOpenLocation: { if $0.hasPoint { shownLocation = $0 } },
            onOpenMedia: { items, index in viewerPhotos = ChatPhotoViewerItem(items: items, startIndex: index) },
            onOpenAttachment: { fileURL, filename, mimeType in
                Task { await viewModel.openAttachment(fileURL: fileURL, filename: filename, mimeType: mimeType) }
            }
        ) {
            if bubble.id.hasPrefix("client_") {
                Task { await viewModel.retry(clientId: bubble.id) }
            }
        }
        .equatable()
    }
}
