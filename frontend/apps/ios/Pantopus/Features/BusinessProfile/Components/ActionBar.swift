//
//  ActionBar.swift
//  Pantopus
//
//  A10.6 — the sticky bottom dock: a business-violet primary button, "Ask
//  for a quote" (business Wave C) with a ghost "Contact" beside it, or
//  "Contact" alone where no quote can be asked for; an optional ghost
//  secondary ("Call" when the business has a phone; "Book" once the payload
//  carries a booking page); an optional closed note above.
//
//  Design reference: `docs/designs/A10/business-frames.jsx` (ActionBar).
//

import SwiftUI

@MainActor
struct ActionBar: View {
    let dock: BusinessActionDock
    let onContact: @MainActor () -> Void
    let onBook: @MainActor () -> Void
    var onAskQuote: @MainActor () -> Void = {}
    let onCall: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if let note = dock.note {
                HStack(spacing: Spacing.s1) {
                    Icon(.clock, size: 11, color: Theme.Color.warning)
                    Text(note)
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.bottom, 7)
                .accessibilityElement(children: .combine)
                .accessibilityLabel(note)
            }

            if dock.asksQuote {
                quoteButtons
            } else {
                HStack(spacing: Spacing.s2) {
                    if let secondary = dock.secondary {
                        secondaryButton(secondary)
                    }
                    primaryButton
                }
            }
        }
        // On an iPad, buttons rather than a banner across the window; the dock's background still runs its width.
        .padBottomActionWidth()
        .padding(.horizontal, 14)
        .padding(.top, dock.note == nil ? 10 : 8)
        .padding(.bottom, Spacing.s2)
        .background(
            Theme.Color.appSurface
                .opacity(0.97)
                .overlay(alignment: .top) {
                    Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                }
                .ignoresSafeArea(edges: .bottom)
        )
    }

    // MARK: - Ask for a quote

    /// The one main button, with the quiet ones beside it; large text puts them under it.
    private var quoteButtons: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) {
                if let secondary = dock.secondary { quietButton(secondary) }
                contactButton
                askQuoteButton
            }
            VStack(spacing: Spacing.s2) {
                askQuoteButton
                HStack(spacing: Spacing.s2) {
                    if let secondary = dock.secondary { quietButton(secondary) }
                    contactButton.frame(maxWidth: .infinity)
                }
            }
        }
    }

    private var askQuoteButton: some View {
        Button { onAskQuote() } label: {
            Text("Ask for a quote")
                .scaledFont(14, weight: .bold)
                .tracking(-0.1)
                .fixedSize()
                .foregroundStyle(Theme.Color.appTextInverse)
                .padding(.horizontal, Spacing.s3)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Theme.Color.businessSolid)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessProfile.askQuote")
    }

    private var contactButton: some View {
        Button { onContact() } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.messageCircle, size: 16, color: Theme.Color.appText)
                Text("Contact")
                    .scaledFont(14, weight: .semibold)
                    .tracking(-0.1)
                    .fixedSize()
                    .foregroundStyle(Theme.Color.appText)
            }
            .quietDockButton()
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Contact")
        .accessibilityIdentifier("businessProfile.contact")
    }

    /// Its picture alone, so "Ask for a quote" keeps its room; VoiceOver says the word.
    private func quietButton(_ secondary: BusinessActionDock.Secondary) -> some View {
        Button {
            if secondary == .book { onBook() } else { onCall() }
        } label: {
            Icon(secondary == .book ? .calendarPlus : .phone, size: 16, color: Theme.Color.appText)
                .quietDockButton()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Self.label(secondary))
        .accessibilityIdentifier("businessProfile.\(secondary == .book ? "book" : "call")")
    }

    // MARK: - Contact

    private var primaryButton: some View {
        Button { onContact() } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.messageCircle, size: 16, color: Theme.Color.appTextInverse)
                Text("Contact")
                    .font(.system(size: 14, weight: .bold))
                    .tracking(-0.1)
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.businessSolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Contact")
        .accessibilityIdentifier("businessProfile.contact")
    }

    private func secondaryButton(_ secondary: BusinessActionDock.Secondary) -> some View {
        Button {
            if secondary == .book { onBook() } else { onCall() }
        } label: {
            HStack(spacing: Spacing.s1) {
                Icon(secondary == .book ? .calendarPlus : .phone, size: 16, color: Theme.Color.appText)
                Text(Self.label(secondary))
                    .font(.system(size: 14, weight: .semibold))
                    .tracking(-0.1)
                    .foregroundStyle(Theme.Color.appText)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Self.label(secondary))
        .accessibilityIdentifier("businessProfile.\(secondary == .book ? "book" : "call")")
    }

    private static func label(_ secondary: BusinessActionDock.Secondary) -> String {
        secondary == .book ? "Book" : "Call"
    }
}

private extension View {
    /// The outlined button beside the dock's main one.
    func quietDockButton() -> some View {
        padding(.horizontal, Spacing.s3)
            .frame(minWidth: 44, minHeight: 44)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(Rectangle())
    }
}

#Preview("ActionBar") {
    VStack {
        Spacer()
        ActionBar(
            dock: BusinessActionDock(secondary: .book, note: nil),
            onContact: {},
            onBook: {},
            onCall: {}
        )
        ActionBar(
            dock: BusinessActionDock(secondary: .call, note: "Closed now — messages answered at 8 AM"),
            onContact: {},
            onBook: {},
            onCall: {}
        )
    }
    .background(Theme.Color.appBg)
}
