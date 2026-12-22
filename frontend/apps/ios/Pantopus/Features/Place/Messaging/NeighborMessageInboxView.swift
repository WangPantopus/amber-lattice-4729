//
//  NeighborMessageInboxView.swift
//  Pantopus
//
//  The verified-neighbor inbox list. Each row is an anonymized heads-up ("a
//  verified neighbor nearby") with an unread dot; tapping opens the D2
//  detail, beside the list on a big screen (`ListBesideDetail`). Empty /
//  error / loading follow the Place state rule.
//

import SwiftUI

struct NeighborMessageInboxView: View {
    @State var viewModel: NeighborMessageInboxViewModel
    var onBack: () -> Void
    var onOpenMessage: (String) -> Void
    /// The message open beside the list on a big screen.
    @State private var opened: String?
    /// The message an iPad's arrow keys are on.
    @State private var highlighted: String?

    var body: some View {
        VStack(spacing: 0) {
            PlaceDetailHeader(
                title: "Messages",
                address: "From verified homes nearby",
                onBack: onBack
            )
            content
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .task { await viewModel.load() }
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        // The loading rows stand where the messages will: in the list's own column where it has one.
        case .loading, .loaded:
            messagesBesideOpened
        case .empty:
            // In a scroll view so a pull checks again for a heads-up that just came.
            ScrollView {
                EmptyState(
                    icon: .inbox,
                    headline: "No messages yet",
                    subcopy: "When a verified home on your block sends you a heads-up, it'll show up here."
                )
                .containerRelativeFrame(.vertical)
            }
            .refreshable { await viewModel.refresh() }
        case let .error(message):
            ErrorState(message: message) { await viewModel.load() }
        }
    }

    /// The list and the open message side by side where both fit (an iPad, the open Duo held sideways); the list alone
    /// elsewhere, a tap pushing the message as before.
    private var messagesBesideOpened: some View {
        ListBesideDetail(opened: $opened) { beside in
            if case let .loaded(messages) = viewModel.state {
                list(messages, beside: beside)
            } else {
                InboxSkeleton()
                    .frame(maxHeight: beside ? .infinity : nil, alignment: .top)
            }
        } detail: { messageId in
            NeighborMessageReceivedView(
                viewModel: NeighborMessageReceivedViewModel(messageId: messageId),
                // One that is gone ("Message not found") leaves the list too.
                onBack: {
                    opened = nil
                    Task { await viewModel.refresh() }
                },
                // Read now: its unread dot goes, as it does on coming back to the list from a pushed message.
                onRead: { Task { await viewModel.refresh() } }
            )
            .readableColumn()
        } placeholder: {
            Text("Pick a message to read it here.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .padding(Spacing.s6)
                .accessibilityIdentifier("neighborInbox.besidePlaceholder")
        }
    }

    private func list(_ messages: [ReceivedNeighborMessage], beside: Bool) -> some View {
        let open: @MainActor (String) -> Void = { id in
            if beside { opened = id } else { onOpenMessage(id) }
        }
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 8) {
                    ForEach(messages) { message in
                        Button { open(message.id) } label: {
                            InboxRow(
                                message: message,
                                isOpen: beside && opened == message.id,
                                isHighlighted: highlighted == message.id
                            )
                            .pointerRowHover(cornerRadius: Radii.xl)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(beside && opened == message.id ? .isSelected : [])
                        .id(message.id)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 40)
            }
            .refreshable { await viewModel.refresh() }
            .arrowKeysMove(selection: $highlighted, through: messages.map(\.id), scrollingWith: proxy, open: open)
        }
    }
}

private struct InboxRow: View {
    let message: ReceivedNeighborMessage
    /// Open beside the list: tinted, as Messages marks the open conversation, and outlined.
    var isOpen = false
    /// The arrow keys are on it.
    var isHighlighted = false

    private var unread: Bool {
        message.readAt == nil
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                Circle()
                    .fill(Theme.Color.appSurfaceSunken)
                    .overlay(Circle().strokeBorder(Theme.Color.appBorder, lineWidth: 1))
                Icon(.shieldCheck, size: 20, strokeWidth: 2, color: Theme.Color.home)
            }
            .frame(width: 40, height: 40)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text("A verified home nearby")
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    if unread {
                        Circle().fill(Theme.Color.primary600).frame(width: 7, height: 7)
                    }
                    Spacer(minLength: 0)
                    Text(neighborRelativeTime(message.createdAt))
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
                Text(message.body)
                    .font(.system(size: 13.5))
                    .lineSpacing(1.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            Icon(.chevronRight, size: 18, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                .padding(.top, 2)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            if isOpen || isHighlighted {
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .fill(isOpen ? Theme.Color.primary100 : Theme.Color.primary600.opacity(0.12))
            }
        }
        .placeCard()
        .overlay {
            if isOpen {
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(Theme.Color.primary600, lineWidth: 1.5)
            }
        }
    }
}

private struct InboxSkeleton: View {
    var body: some View {
        VStack(spacing: 8) {
            ForEach(0..<4, id: \.self) { _ in
                HStack(alignment: .top, spacing: 12) {
                    PlaceSkeleton(width: 40, height: 40, radius: 20)
                    VStack(alignment: .leading, spacing: 8) {
                        PlaceSkeleton(widthFraction: 0.6, height: 13)
                        PlaceSkeleton(widthFraction: 0.9, height: 12)
                    }
                    Spacer(minLength: 0)
                }
                .padding(14)
                .placeCard()
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
    }
}
