//
//  ChatConversationView+Assistant.swift
//  Pantopus
//
//  The Pantopus AI thread's welcome and starter questions.
//

// swiftlint:disable multiline_arguments

import SwiftUI

extension ChatConversationView {
    /// A15.3 `.empty` — the headline (what the assistant is for), trust pill, then the
    /// 2×2 categorized prompt grid. Tapping a card sends its question.
    var aiWelcomeFrame: some View {
        ScrollView {
            VStack(spacing: Spacing.s0) {
                ChatAIAvatar(size: 88)
                Text(viewModel.aiTopic?.intro?.title ?? "Ask about your home and what\u{2019}s nearby")
                    .multilineTextAlignment(.center)
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .padding(.top, 16)
                // Launch cuts #3 / #4 / #10: it names only what can be looked into and drafted.
                Text(viewModel.aiTopic?.intro?.line ?? Self.aiWelcomeLine)
                    .font(.system(size: 13))
                    .lineSpacing(5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, 6)
                aiPrivacyRow
                    .padding(.top, 10)
                if viewModel.aiTopic != nil {
                    aiStarterPrompts
                        .padding(.top, 18)
                } else {
                    aiPromptGrid
                        .padding(.top, 18)
                }
            }
            .padding(.horizontal, 28)
            .padding(.top, Spacing.s10)
            .padding(.bottom, Spacing.s4)
            .frame(maxWidth: .infinity)
        }
        .accessibilityIdentifier("chatConversationAI")
    }

    /// A15.3 `.prompt-grid` — 2×2 categorized prompt cards; tapping one
    /// sends its question as the thread's first message.
    var aiPromptGrid: some View {
        // Launch cut #3 (Marketplace): a Home prompt takes the Marketplace card's place.
        let cards = Self.launchPromptCards
        // Two to a row, each as tall as the taller one, whatever their questions' lengths.
        return Grid(horizontalSpacing: Spacing.s2, verticalSpacing: Spacing.s2) {
            ForEach(Array(stride(from: 0, to: cards.count, by: 2)), id: \.self) { start in
                GridRow {
                    ForEach(cards[start..<min(start + 2, cards.count)]) { card in
                        aiPromptCardButton(card)
                    }
                }
            }
        }
    }

    func aiPromptCardButton(_ card: AIPromptCard) -> some View {
        Button {
            Task {
                await viewModel.sendCapabilityPrompt(
                    ChatPromptChip(id: card.id, label: card.question, icon: card.icon)
                )
            }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                Icon(card.icon, size: 14, color: Theme.Color.appTextInverse)
                    .frame(width: 26, height: 26)
                    .background(card.tint)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                Text(card.category.uppercased())
                    .font(.system(size: 9.5, weight: .bold))
                    .tracking(0.6)
                    .foregroundStyle(Theme.Color.appTextMuted)
                Text(card.question)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(10)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: 14)
        .accessibilityLabel(card.question)
        .accessibilityIdentifier("chatAIPromptCard_\(card.id)")
    }

    /// Ask on a screen: that screen's starter prompts, in the suggestion
    /// cards' style. One ending in "…" goes into the composer to finish.
    var aiStarterPrompts: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(viewModel.aiPrompts) { chip in
                Button {
                    if chip.label == AIAskTopic.findWork, let form = PantopusLinkOpener.url("pantopus://deals/new?role=helper") {
                        openPantopusLink(form)
                    } else {
                        Task { await viewModel.sendCapabilityPrompt(chip) }
                    }
                } label: {
                    HStack(spacing: Spacing.s2) {
                        Icon(.sparkles, size: 13, color: Theme.Color.magic)
                        Text(chip.label)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: Spacing.s2)
                        Icon(.arrowUpRight, size: 14, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: 14)
                .accessibilityIdentifier("chatAIStarter_\(chip.id)")
            }
        }
    }

    /// A15.3 prompt-grid fixtures. Category tints approximate the design's
    /// `--cat-handyman` / `--color-primary` / `--color-identity-home` /
    /// `--cat-goods` swatches with the closest theme tokens.
    static let aiPromptCards: [AIPromptCard] = [
        AIPromptCard(
            id: "tasks", category: "Tasks", icon: .hammer,
            tint: Theme.Color.warning,
            question: "What's a fair price to mount a 55\" TV?"
        ),
        AIPromptCard(
            id: "pulse", category: "Pulse", icon: .pencil,
            tint: Theme.Color.primary600,
            question: "Draft a post asking for a dog-sitter this weekend."
        ),
        AIPromptCard(
            id: "mailbox", category: "Mail", icon: .mailbox,
            tint: Theme.Color.home,
            // It looks in their Mail (after the app's identity check).
            question: "What\u{2019}s due in my mail?"
        ),
        AIPromptCard(
            id: "marketplace", category: "Marketplace", icon: .shoppingBag,
            tint: Theme.Color.success,
            question: "Price my mid-century sofa for a quick sale."
        )
    ]

    /// What the assistant looks into and drafts, under the empty thread's
    /// headline. Mail is named only while the Mailbox is on (launch cut #10).
    static var aiWelcomeLine: String {
        let looks = LaunchFeatures.mailbox ? "your mail, your wallet and the days ahead" : "your wallet and the days ahead"
        return "I can look in \(looks), and draft \(aiDraftables) for you."
    }

    /// First-launch scope: what the assistant can draft (launch cut #4 hides
    /// open tasks and #3 listings; the backend drops those draft tools too).
    static var aiDraftables: String {
        switch (LaunchFeatures.openGigs, LaunchFeatures.marketplace) {
        case (true, true): "tasks, listings, and posts"
        case (true, false): "tasks and posts"
        case (false, true): "listings and posts"
        case (false, false): "posts"
        }
    }

    /// Launch cuts #3 (Marketplace) and #4 (Open Gigs): those prompts give way to
    /// Home and Nearby ones (the seasonal checklist stays), keeping the 2×2 grid whole.
    static var launchPromptCards: [AIPromptCard] {
        aiPromptCards.map { card in
            if card.id == "marketplace", !LaunchFeatures.marketplace {
                return AIPromptCard(
                    id: "home", category: "Home", icon: .home,
                    tint: Theme.Color.success,
                    question: "What should I check around my home before winter?"
                )
            }
            if card.id == "tasks", !LaunchFeatures.openGigs {
                return AIPromptCard(
                    id: "nearby", category: "Nearby", icon: .mapPin,
                    tint: Theme.Color.warning,
                    question: "What's happening near my home?"
                )
            }
            return card
        }
    }

    /// What "Delete conversation" takes: inside a business, only what was asked there.
    var aiDeleteWords: String {
        viewModel.aiBusinessId != nil
            ? "Pantopus AI won\u{2019}t remember it. All your chats inside this business are deleted, closed ones too. "
            + "Your own chats stay."
            : "Pantopus AI won\u{2019}t remember it. Any earlier chats with Pantopus AI are deleted too.\n\n"
            + "What Pantopus remembers stays until you delete it in Settings."
    }

    /// A15.3 `.ai-welcome` — capability card pinned at the top of a
    /// populated AI thread. The design's info-bg→white gradient is
    /// approximated with a flat `primary50` fill + `primary200` border.
    var aiWelcomeCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                ChatAIAvatar(size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Hi — I'm Pantopus AI")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    // Launch cuts #3 / #4: it names only what can still be drafted.
                    Text(viewModel.aiBusinessId != nil
                        ? viewModel.aiTopic?.intro?.line ?? ""
                        : "I can draft \(Self.aiDraftables), and use your saved places to help.")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s0)
            }
            LazyVGrid(
                columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)],
                spacing: 6
            ) {
                ForEach(viewModel.aiPrompts) { chip in
                    AICapabilityChip(chip: chip) {
                        Task { await viewModel.sendCapabilityPrompt(chip) }
                    }
                }
            }
        }
        .padding(14)
        .background(Theme.Color.primary50)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.primary200, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityIdentifier("chatAIWelcomeCard")
    }

    /// A15.3 `.ai-trust .row` — privacy pill under the empty headline.
    var aiPrivacyRow: some View {
        HStack(spacing: 5) {
            Icon(.shieldCheck, size: 11, strokeWidth: 2.5, color: Theme.Color.success)
            Text("Private to your account · never shown to other people")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .background(Theme.Color.appSurface)
        .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
        .clipShape(Capsule())
    }
}

/// One A15.3 prompt-grid card: a tinted icon square, an uppercase
/// category label, and the question that gets sent on tap.
struct AIPromptCard: Identifiable {
    let id: String
    let category: String
    let icon: PantopusIcon
    let tint: Color
    let question: String
}
