//
//  PlanNavBar.swift
//  Pantopus
//
//  The plain top bar of the Plans screens that aren't over a map: back or
//  close, the title, and a step label or one round button. Moved out of
//  PlanScreen.swift; "Who's coming" (Plans for the holidays) adds the button.
//

import SwiftUI

/// Board-style top bar: a 44 pt round button, a centered title, a trailing slot.
struct PlanNavBar: View {
    enum Leading { case back, close, none }

    /// A round button at the end of the bar ("Who's coming"'s plus).
    struct TrailingButton {
        let icon: PantopusIcon
        let label: String
        let action: () -> Void
    }

    let title: String
    /// The plan this page is about, said under the title while the plan isn't beside the page (`PlansPagesBeside`).
    var plan: String?
    var leading: Leading = .back
    var trailing: String?
    /// False while Close would drop something typed, or while it is being sent: Esc does nothing then; the ✕ still closes.
    var escapeCloses = true
    /// Something only this page can tell the end of is on its way: Back or Close waits for it.
    var leadingWaits = false
    var onLeading: () -> Void = {}
    var trailingButton: TrailingButton?
    @Environment(\.planPageNextTo) private var nextTo
    @Environment(PlansPagesBeside.self) private var pages: PlansPagesBeside?

    /// The page stands beside the list, or a person open beside its own list has the plan's room.
    private var namesPlan: Bool {
        nextTo == .theList || nextTo == .itsPlan && pages?.isPlanAside == true
    }

    var body: some View {
        HStack(spacing: Spacing.s2) {
            switch leading {
            case .back:
                navButton(.chevronLeft, label: "Back")
            case .close:
                navButton(.x, label: "Close")
            case .none:
                Color.clear.frame(width: 44, height: 44)
            }
            VStack(spacing: 0) {
                Text(title)
                    .planFont(.h4)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                if namesPlan, let plan {
                    Text(plan).planFont(.caption).foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .frame(maxWidth: .infinity)
            .lineLimit(1)
            // In the middle of one page, not across the fold, while the iPhone Duo is half folded like a book.
            .besideFold()
            if let trailingButton {
                Button(action: trailingButton.action) {
                    Icon(trailingButton.icon, size: 20, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel(trailingButton.label)
            } else {
                Text(trailing ?? "")
                    .planFont(.label)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(minWidth: 44, alignment: .trailing)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s1)
        .frame(minHeight: 52)
        // Back or Close in the window's corner on a big screen, as the system's bar puts it; the form stays in the
        // column (the composer's cover, pushed Plans pages).
        .topBarSpansWindow()
    }

    private func navButton(_ icon: PantopusIcon, label: String) -> some View {
        Button(action: onLeading) {
            Icon(icon, size: 20, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .background(Circle().fill(Theme.Color.appSurfaceSunken))
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .disabled(leadingWaits)
        .accessibilityLabel(label)
        .accessibilityIdentifier("planNav.\(label.lowercased())")
        // Esc is Close; Back has no key.
        .closesOnEscape(enabled: leading == .close && escapeCloses, perform: onLeading)
    }
}

/// The post report reasons (`reportPostSchema`, backend/routes/posts.js:339).
enum PlanReportReason {
    static let all: [(token: String, label: String)] = [
        ("safety", "Something unsafe"),
        ("harassment", "Harassment"),
        ("inappropriate", "Inappropriate"),
        ("spam", "Spam or a scam"),
        ("misinformation", "Not a real plan"),
        ("other", "Something else")
    ]
}

/// A sheet's body that has no scroll view of its own (its button kept at the bottom by a spacer on a phone): in a card
/// sized to its content on an iPad (`presentationDetentsFittingContentOnIPad`) it scrolls, so fields that appear after
/// it opened (a price, a part to refund) never push its button out of the card. Elsewhere it is the body as it was.
struct PlanFittedCardScroll<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.sheetIsFittedCard) private var isFittedCard

    var body: some View {
        if isFittedCard {
            ScrollView { content() }
        } else {
            content()
        }
    }
}
