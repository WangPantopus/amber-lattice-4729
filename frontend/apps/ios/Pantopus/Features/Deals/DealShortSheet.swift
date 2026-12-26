//
//  DealShortSheet.swift
//  Pantopus
//
//  The one short sheet of all four roles (`docs/product/deal-agent/17-founder-review.md`, 2.1, and `17-review-screens.html`, 77 and 78):
//  the goal in one line, one of the levels, a few rules, one closed row for the rest, what they get, and the whole permission before
//  the button. The button is never pinned over a permission: it stands after it.
//

import SwiftUI

/// "Yard work on Saturday", with the rest of the goal under it. Where it can be changed the row opens in its place.
struct DealGoal<Content: View>: View {
    let title: String
    var line: String?
    var problem: String?
    var isOpen = false
    let identifier: String
    /// Nil: it says what it is about and opens nothing.
    var onToggle: (() -> Void)?
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let onToggle {
                Button(action: onToggle) {
                    head
                        .contentShape(Rectangle())
                        .pointerTextRowHover()
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits([.isButton, .isHeader])
                .accessibilityValue(isOpen ? "Open" : "Closed")
                .accessibilityIdentifier(identifier)
            } else {
                head
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier(identifier)
            }
            if isOpen { content }
        }
    }

    private var head: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title.dotsStay)
                    .scaledFont(22, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                if let line, !line.isEmpty {
                    Text(line.dotsStay)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if let problem {
                    Text(problem)
                        .scaledFont(13, weight: .medium)
                        .foregroundStyle(Theme.Color.error)
                }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            if onToggle != nil {
                Icon(isOpen ? .chevronUp : .chevronRight, size: 18, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
        }
        .frame(minHeight: 44)
    }
}

extension DealGoal where Content == EmptyView {
    init(title: String, line: String?, identifier: String) {
        self.init(title: title, line: line, identifier: identifier) { EmptyView() }
    }
}

/// "Adjust negotiation preferences ›": everything else this level can be told, closed at first, with what is in it on the row.
struct DealAdjust<Content: View>: View {
    /// "Starts at $70 · asks about four things".
    let line: String?
    /// While newer terms are read, the line is about the older ones.
    var isFresh = true
    @Binding var isOpen: Bool
    let identifier: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Button {
                Keyboard.close()
                withAnimation(.easeInOut(duration: 0.2)) { isOpen.toggle() }
            } label: {
                HStack(alignment: .center, spacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Adjust negotiation preferences")
                            .scaledFont(16, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        if let line, !isOpen {
                            Text(line.dotsStay)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .opacity(isFresh ? 1 : 0.45)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(isOpen ? .chevronUp : .chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                        .accessibilityHidden(true)
                }
                .dealBox()
                .contentShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .pointerCardHover(cornerRadius: Radii.xl)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityValue(isOpen ? "Open" : "Closed")
            .accessibilityIdentifier("\(identifier).adjust")
            if isOpen { content }
        }
    }
}

/// "What you get", then "What you allow": the server's list, whole and word for word, until when, and nothing after it but the button.
struct DealAllows: View {
    let words: DealPermission
    /// It is about exactly what stands on the sheet.
    let isFresh: Bool
    let identifier: String

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !words.gets.isEmpty {
                DealOverline(text: "What you get")
                DealMarkedList(lines: words.gets, isNo: false, isPlain: true)
                    .accessibilityIdentifier("\(identifier).gets")
            }
            DealPermissionLists(words: words)
            if let line = words.endsLine { DealNote(text: line).accessibilityIdentifier("\(identifier).ends") }
        }
        .opacity(isFresh ? 1 : 0.45)
    }
}

/// An amount the server could suggest: where it comes from stands beside it, until something else is typed.
struct DealSuggested: View {
    let suggestion: DealSuggestion

    /// "Typical here: $40 to $70 for about 1 hour.", not the word twice.
    private var words: String {
        guard let line = suggestion.line else { return "\(suggestion.label)." }
        return line.hasPrefix("Typical: ") ? "\(suggestion.label): \(line.dropFirst(9))" : "\(suggestion.label). \(line)"
    }

    var body: some View {
        FindItemHint(words: words)
            .accessibilityIdentifier("deal.suggested")
    }
}

extension View {
    /// "Taken care of" over this screen, to stop something there. What is being written under it stays.
    func showsWhatRuns(_ isShown: Binding<Bool>, onClosed: @escaping () async -> Void) -> some View {
        sheet(isPresented: isShown, onDismiss: { Task { await onClosed() } }, content: {
            NavigationStack {
                AssistantRulesScreen { isShown.wrappedValue = false }
                    .readableColumn()
            }
            .presentationSizingPageOnIPad()
        })
    }
}
