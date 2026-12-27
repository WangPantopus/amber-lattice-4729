//
//  ChatConversationDetailsSheet.swift
//  Pantopus
//
//  Conversation-details drawer (Phase 3) opened from the person-thread
//  header's info button. Shows the pair's topics and a Safety section
//  with a confirm-to-block action (`POST /api/users/:userId/block`) and
//  a "Report" row that submits to `POST /api/users/:userId/report`
//  (route `backend/routes/users.js:4153`) via a reason picker sheet.
//  While Christmas cards are open and a card can go to this person, its first
//  row is "Send a Christmas card" (TABCARD): the card flow with them chosen.
//

import SwiftUI

struct ChatConversationDetailsSheet: View {
    let viewModel: ChatConversationViewModel
    /// Called after a successful block — the host dismisses the drawer
    /// and pops the thread.
    let onBlocked: @MainActor () -> Void
    /// Called once the chat is hidden: the host closes the details and goes back to the list, which says so.
    let onHidden: @MainActor () -> Void
    /// "Send a Christmas card" with this person chosen; nil leaves the row out.
    var onSendCard: (@MainActor () -> Void)?

    @State private var blockConfirmPresented = false
    @State private var taskPresented = false
    @State private var blockFailedPresented = false
    @State private var hideFailedPresented = false
    @State private var muteFailedPresented = false
    @Environment(\.isInPanel) private var isInPanel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s5) {
                    if let onSendCard { sendCardRow(onSendCard) }
                    topicsSection
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        muteRow
                        hideRow
                    }
                    safetySection
                }
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s4)
        .background(Theme.Color.appSurface)
        .alert("Block \(firstName)?", isPresented: $blockConfirmPresented) {
            Button("Cancel", role: .cancel) {}
            Button("Block", role: .destructive) {
                Task {
                    if await viewModel.blockCounterparty() {
                        if viewModel.taskAfterBlock == nil { onBlocked() } else { taskPresented = true }
                    } else {
                        blockFailedPresented = true
                    }
                }
            }
        } message: {
            Text("You won't be able to message each other or see each other's posts.")
        }
        .modifier(ChatTaskAfterBlock(isPresented: $taskPresented, task: viewModel.taskAfterBlock, onDone: onBlocked))
        .alert("Couldn't block \(firstName)", isPresented: $blockFailedPresented) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Please try again.")
        }
        .alert("Couldn't hide this chat", isPresented: $hideFailedPresented) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Please try again.")
        }
        .alert("Couldn't change notifications", isPresented: $muteFailedPresented) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Please try again.")
        }
        // The thread keeps the form open, with its reason and details, while a fold rebuilds the screens.
        .sheet(isPresented: Binding(
            get: { viewModel.isShowingReportForm },
            set: { viewModel.isShowingReportForm = $0 }
        )) {
            ChatReportUserSheet(viewModel: viewModel, firstName: firstName)
                .presentationDetentsFittingContentOnIPad([.medium, .large])
        }
        // A block on its way keeps the details: only they say when that failed.
        .closesOnEscape(enabled: !isInPanel && !viewModel.isBlocking, perform: close)
        .interactiveDismissDisabled(viewModel.isBlocking)
        .accessibilityIdentifier("chatConversationDetails")
    }

    private var header: some View {
        HStack {
            Text("Conversation details")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .titlesPanel()
            Spacer(minLength: Spacing.s0)
            Button { close() } label: {
                Icon(.x, size: 16, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlight(cornerRadius: Radii.pill)
            .disabled(viewModel.isBlocking)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("chatDetailsClose")
        }
    }

    /// Closes the details: the sheet on a phone, the panel beside the conversation on an iPad (its Esc is the
    /// conversation's, `ChatEscape`).
    private func close() {
        viewModel.isShowingDetails = false
    }

    // MARK: - Christmas card

    /// The card flow, in the Mail tab, with this person already chosen.
    private func sendCardRow(_ action: @escaping @MainActor () -> Void) -> some View {
        Button {
            close()
            action()
        } label: {
            HStack(spacing: Spacing.s3) {
                ChristmasMailIcon(size: 15)
                    .frame(width: 30, height: 30)
                    .background(MailPaper.cardNote)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                Text(HolidayCardDoors.shared.entryTitle)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 14, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges()
        // It closes the details, which a block on its way still needs.
        .disabled(viewModel.isBlocking)
        .accessibilityIdentifier("chat.menu.sendCard")
    }

    // MARK: - Topics

    private var topicsSection: some View {
        // Launch cut #3 (Marketplace): listing topics are hidden.
        let topics = viewModel.topics.filter { LaunchFeatures.marketplace || !["listing", "marketplace"].contains($0.topicType) }
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            sectionLabel("Topics")
            if topics.isEmpty {
                // Launch cuts #4 / #3: task and listing shares are hidden.
                Text(
                    LaunchFeatures.openGigs && LaunchFeatures.marketplace
                        ? "No topics yet — share a task or listing to start one."
                        : "No topics yet."
                )
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
            } else {
                ForEach(topics) { topic in
                    topicRow(topic)
                }
            }
        }
    }

    private func topicRow(_ topic: ChatConversationTopic) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(icon(for: topic.topicType), size: 14, strokeWidth: 2.2, color: Theme.Color.primary600)
                .frame(width: 30, height: 30)
                .background(Theme.Color.primary50)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            Text(topic.title)
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
            Spacer(minLength: Spacing.s0)
            if let status = topic.status, !status.isEmpty {
                Text(status.capitalized)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s2)
                    .padding(.vertical, 2)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(Capsule())
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chatDetailsTopic_\(topic.id)")
    }

    // MARK: - Mute

    private var muteRow: some View {
        Button {
            Task {
                if await !viewModel.toggleMute() { muteFailedPresented = true }
            }
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(viewModel.isMuted ? .bell : .bellOff, size: 14, strokeWidth: 2.4, color: Theme.Color.appTextSecondary)
                    .frame(width: 30, height: 30)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(viewModel.isMuted ? "Unmute this chat" : "Mute this chat")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(
                        viewModel.isMuted ? "It is muted: new messages arrive without a notification."
                            : "New messages arrive without a notification. \(firstName) isn't told."
                    )
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s0)
                if viewModel.isChangingMute { ProgressView() }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges()
        .disabled(viewModel.isBlocking || viewModel.isChangingMute)
        .accessibilityIdentifier("chatDetailsMute")
    }

    // MARK: - Hide

    private var hideRow: some View {
        Button {
            Task {
                if await viewModel.hideChat() { onHidden() } else { hideFailedPresented = true }
            }
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.archive, size: 14, strokeWidth: 2.4, color: Theme.Color.appTextSecondary)
                    .frame(width: 30, height: 30)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Hide this chat")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("Nothing is deleted. It comes back with a new message, and search still finds it.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s0)
                if viewModel.isHidingChat { ProgressView() }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges()
        .disabled(viewModel.isBlocking || viewModel.isHidingChat)
        .accessibilityIdentifier("chatDetailsHide")
    }

    // MARK: - Safety

    private var safetySection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            sectionLabel("Safety")
            Button {
                viewModel.isShowingReportForm = true
            } label: {
                HStack(spacing: Spacing.s3) {
                    Icon(.flag, size: 14, strokeWidth: 2.4, color: Theme.Color.appTextSecondary)
                        .frame(width: 30, height: 30)
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    Text("Report \(firstName)")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Spacer(minLength: Spacing.s0)
                }
                .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
            .pointerRowHoverPastEdges()
            // The report's form would lie over the words that say a block failed.
            .disabled(viewModel.isBlocking)
            .accessibilityIdentifier("chatDetailsReport")
            if !viewModel.hasBlockedCounterparty {
                Button {
                    blockConfirmPresented = true
                } label: {
                    HStack(spacing: Spacing.s3) {
                        Icon(.ban, size: 14, strokeWidth: 2.4, color: Theme.Color.error)
                            .frame(width: 30, height: 30)
                            .background(Theme.Color.errorBg)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        Text("Block \(firstName)")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.error)
                        Spacer(minLength: Spacing.s0)
                        if viewModel.isBlocking {
                            ProgressView().tint(Theme.Color.error)
                        }
                    }
                    .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
                .pointerRowHoverPastEdges()
                .disabled(viewModel.isBlocking)
                .accessibilityIdentifier("chatDetailsBlock")
            }
        }
    }

    // MARK: - Helpers

    private func sectionLabel(_ text: String) -> some View {
        Text(text.uppercased())
            .font(.system(size: 10.5, weight: .bold))
            .tracking(0.5)
            .foregroundStyle(Theme.Color.appTextMuted)
    }

    private var firstName: String {
        let name = viewModel.counterparty.displayName
        return name.split(separator: " ").first.map(String.init) ?? name
    }

    /// Same topicType → icon mapping as the topic strip.
    private func icon(for type: String) -> PantopusIcon {
        switch type {
        case "task": .briefcase
        case "listing": .tag
        case "home": .home
        case "business": .building2
        default: .messageCircle
        }
    }
}
