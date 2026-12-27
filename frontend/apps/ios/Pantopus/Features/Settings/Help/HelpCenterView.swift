//
//  HelpCenterView.swift
//  Pantopus
//
//  P8 / T6.2c — Settings → Help sub-route. Static FAQ + contact CTA.
//  Per Q7: "Static FAQ + contact CTA. No backend." Content lives in
//  this file so it ships with the binary; future work can lift it
//  into the backend if it grows.
//

import SwiftUI

public struct HelpCenterView: View {
    private let onBack: @MainActor () -> Void

    @State private var showsEmailFallback = false
    /// "Tips for each screen" is open (the guidance cards' list, GUIDE spec §4).
    @State private var showsTips = false

    public init(onBack: @escaping @MainActor () -> Void) {
        self.onBack = onBack
    }

    public var body: some View {
        ZStack {
            if showsTips {
                GuidanceTipsView { withAnimation(.easeOut(duration: 0.25)) { showsTips = false } }
                    .transition(.move(edge: .trailing))
            } else {
                ContentDetailShell(
                    title: "Help",
                    onBack: onBack,
                    header: { headerView },
                    body: { contentBody },
                    // On a big screen "Still stuck?" is a card among the answers instead of a bar over them.
                    cta: { if !WideLayout.isBigScreen { ctaBar } }
                )
                // On an iPad window that holds two columns the answers take the window's whole width.
                .wideColumnsScreen()
                .background(Theme.Color.appBg)
                .accessibilityIdentifier("helpCenter")
                .transition(.move(edge: .leading))
            }
        }
        .emailFallbackAlert(address: "support@pantopus.com", isPresented: $showsEmailFallback)
    }

    /// The first row of "Getting started" while the guidance cards are on: their list, to read again.
    private var tipsRow: some View {
        GuidanceTipRow(title: "Tips for each screen") {
            withAnimation(.easeOut(duration: 0.25)) { showsTips = true }
        }
        .accessibilityIdentifier("helpCenter.tips")
    }

    private var headerView: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("How can we help?")
                .pantopusTextStyle(.h2)
                .foregroundStyle(Theme.Color.appText)
            Text(
                LocalizedStringKey(
                    "What people ask most. There is more, part by part, at [pantopus.com/help](https://pantopus.com/help). " +
                        "If yours isn't there, write to us: we read every message."
                )
            )
            .pantopusTextStyle(.small)
            .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.top, Spacing.s2)
        // On a big screen level with the answers' columns below.
        .modifier(HelpSideMargins())
        .besideFold()
    }

    @ViewBuilder private var contentBody: some View {
        if WideLayout.mayBeBigScreen {
            answerColumns
        } else {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                ForEach(Self.sections, id: \.heading) { section in
                    sectionView(section)
                        .padding(.horizontal, Spacing.s4)
                }
            }
            .padding(.vertical, Spacing.s4)
        }
    }

    /// Where two columns fit (a wide iPad window, the open iPhone Duo held sideways): "Getting started" and "Account &
    /// safety" in one, "Mail & messages" and "Still stuck?" in the other; elsewhere one column, in that order.
    private var answerColumns: some View {
        WideColumns {
            ForEach(Array(Self.sections.enumerated()), id: \.element.heading) { index, section in
                sectionView(section)
                    .padding(.top, index == 0 ? Spacing.s0 : Spacing.s5)
                    .placeColumn(
                        index.isMultiple(of: 2) ? .leading : .trailing,
                        order: index,
                        // The first section has no room above it to leave out.
                        trimsTop: index == 0 ? Spacing.s0 : Spacing.s5
                    )
            }
            // The closed Duo has the phone's bar instead.
            if WideLayout.isBigScreen {
                contactCard
                    .padding(.top, Spacing.s5)
                    .placeColumn(
                        Self.sections.count.isMultiple(of: 2) ? .leading : .trailing,
                        order: Self.sections.count,
                        trimsTop: Spacing.s5
                    )
            }
        }
        .modifier(HelpSideMargins())
        .padding(.vertical, Spacing.s4)
    }

    private func sectionView(_ section: Section) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(section.heading)
                .pantopusTextStyle(.h3)
                .foregroundStyle(Theme.Color.appText)
            if section.heading == Self.gettingStarted, GuidanceCenter.shared.tipsAvailable {
                tipsRow
            }
            ForEach(section.items, id: \.question) { item in
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(item.question)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(item.answer)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            }
        }
    }

    /// "Still stuck?" on a big screen: a card after the answers, where the phone has a bar along the bottom.
    private var contactCard: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Still stuck?")
                .pantopusTextStyle(.h3)
                .foregroundStyle(Theme.Color.appText)
            Text("Email us. We read every message.")
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            PrimaryButton(title: "Email support") {
                if let url = URL(string: "mailto:support@pantopus.com?subject=Help") {
                    await openURL(url)
                }
            }
            .accessibilityIdentifier("helpCenterContactCTA")
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private var ctaBar: some View {
        VStack(spacing: Spacing.s2) {
            Text("Still stuck?")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            PrimaryButton(title: "Email support") {
                if let url = URL(string: "mailto:support@pantopus.com?subject=Help") {
                    await openURL(url)
                }
            }
            .accessibilityIdentifier("helpCenterContactCTA")
        }
        // Half folded like a book, on one side of the iPhone Duo's fold; the bar itself stays full width.
        .besideFold()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurface)
    }

    @MainActor
    private func openURL(_ url: URL) async {
        // No mail app → say where to write instead of doing nothing.
        let opened = await UIApplication.shared.open(url, options: [:])
        if !opened {
            showsEmailFallback = true
        }
    }

    private static let gettingStarted = "Getting started"

    private struct Section {
        let heading: String
        let items: [Item]
    }

    private struct Item {
        let question: String
        let answer: String
    }

    private static let sections: [Section] = [
        Section(heading: gettingStarted, items: [
            Item(
                question: "Why do I confirm my email?",
                answer: "So that nobody signs up with your address, and so that we can send you a link if you forget your password."
            ),
            Item(
                question: "Who can see my address?",
                answer: "Your profile never shows your street address. People who can see your profile see your city and state, " +
                    "and whether your home is verified. A post, a task or a listing shows only the place you put on it."
            )
        ]),
        Section(heading: "Mail & messages", items: [
            Item(
                question: "What's the difference between a letter and a chat?",
                answer: "A letter comes with the mail, once a day in the morning, and waits in your mailbox. " +
                    "A chat message is there at once. Chats open from the speech bubble at the top right."
            ),
            Item(
                question: "Why can't I write to someone?",
                answer: "Some people take messages only from their connections, and anyone can block someone else. " +
                    "The chat then says \u{201C}You can't message this person.\u{201D}"
            )
        ]),
        Section(heading: "Account & safety", items: [
            Item(
                question: "How do I block someone?",
                answer: "Open their profile, tap ••• and choose Block. To undo it, open Settings, then Blocked users."
            ),
            Item(
                question: "How do I delete my account?",
                answer: "Open the menu, tap Settings, then Delete account. We ask first that it's you; then the account and " +
                    "its data go. Finish or cancel tasks that are under way, and let open payments settle, before that. " +
                    "If you have paid or been paid on Pantopus, write to us and we close the account."
            )
        ])
    ]
}

/// The page's side margins: a phone's 16 pt, and on a big screen the two columns' margins where they show.
private struct HelpSideMargins: ViewModifier {
    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content.wideColumnsMargins(Spacing.s4)
        } else {
            content.padding(.horizontal, Spacing.s4)
        }
    }
}

#Preview {
    NavigationStack {
        HelpCenterView {}
    }
}
