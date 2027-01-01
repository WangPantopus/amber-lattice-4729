//
//  ActionBar.swift
//  Pantopus
//
//  A10.6 — the sticky bottom dock: a business-violet primary button, "Book"
//  where a service books online, else "Ask for a quote" (business Wave C),
//  with a ghost "Contact" beside it, or "Contact" alone where neither is
//  offered; an optional ghost secondary ("Call" when the business has a
//  phone); an optional closed note above.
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
    /// The dock's "Book": the business's booking page, by its slug.
    var onBookPage: @MainActor (String) -> Void = { _ in }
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

            if let main {
                mainButtons(main)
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
        // Half folded like a book, on one side of the Duo's fold.
        .besideFold()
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

    // MARK: - Book, or Ask for a quote

    /// The one filled button of a business that does work for people: Book where its times are online, else Ask for a
    /// quote (as on Android).
    private enum Main {
        case book(pageSlug: String)
        case askQuote

        var isBook: Bool {
            if case .book = self { return true }
            return false
        }
    }

    private var main: Main? {
        if let slug = dock.bookingPageSlug { return .book(pageSlug: slug) }
        return dock.asksQuote ? .askQuote : nil
    }

    /// The one main button, with the quiet ones beside it; large text puts them under it.
    private func mainButtons(_ main: Main) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) {
                if let secondary = dock.secondary { quietButton(secondary) }
                contactButton
                mainButton(main)
            }
            VStack(spacing: Spacing.s2) {
                mainButton(main)
                HStack(spacing: Spacing.s2) {
                    if let secondary = dock.secondary { quietButton(secondary) }
                    contactButton.frame(maxWidth: .infinity)
                }
            }
        }
    }

    private func mainButton(_ main: Main) -> some View {
        Button {
            switch main {
            case let .book(slug): onBookPage(slug)
            case .askQuote: onAskQuote()
            }
        } label: {
            HStack(spacing: Spacing.s1) {
                if main.isBook {
                    Icon(.calendarPlus, size: 16, color: Theme.Color.appTextInverse)
                }
                Text(main.isBook ? "Book" : "Ask for a quote")
                    .scaledFont(14, weight: .bold)
                    .tracking(-0.1)
                    .fixedSize()
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.businessSolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerLift()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(main.isBook ? "businessProfile.book" : "businessProfile.askQuote")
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

    /// Its picture alone, so the main button keeps its room; VoiceOver says the word.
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
            .pointerLift()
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
            .pointerLift()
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
            .pointerLift()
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
