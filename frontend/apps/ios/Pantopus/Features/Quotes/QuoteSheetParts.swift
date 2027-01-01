//
//  QuoteSheetParts.swift
//  Pantopus
//
//  The pieces the quote sheet and the final bill are made of (business Wave
//  C): a line's fields, the "+" chips that open what is hidden, a part that
//  can be put away again, and the sending bar that stays above the keyboard.
//

import SwiftUI

/// One line: what it's for, and its price.
struct QuoteLineFields: View {
    @Binding var line: QuoteDraftLine
    /// Shown while there is more than one line.
    var onRemove: (@MainActor () -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .bottom, spacing: Spacing.s2) {
                PantopusTextField(
                    "What's it for?",
                    text: $line.what,
                    placeholder: "Deep clean",
                    identifier: "quoteSheet.line.what"
                )
                if let onRemove {
                    Button { onRemove() } label: {
                        Icon(.trash2, size: 18, color: Theme.Color.appTextSecondary)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove this line")
                    .accessibilityIdentifier("quoteSheet.line.remove")
                }
            }
            PantopusTextField(
                line.quantity > 1 ? "Price each" : "Price",
                text: $line.price,
                placeholder: "0.00",
                keyboardType: .decimalPad,
                identifier: "quoteSheet.line.price",
                leadingText: "$"
            )
            // Only a quote that came with several of something.
            if line.quantity > 1 {
                Stepper("How many: \(line.quantity)", value: $line.quantity, in: 1...10000)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityIdentifier("quoteSheet.line.quantity")
            }
        }
        .quotePanel()
    }
}

/// A "+ Deposit" chip: opens what is hidden.
struct QuoteAddChip: View {
    let label: String
    /// What VoiceOver says: "Add a deposit".
    let spoken: String
    let identifier: String
    let action: @MainActor () -> Void

    var body: some View {
        Button { action() } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.plus, size: 14, strokeWidth: 2.4, color: Theme.Color.business)
                Text(label)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 40)
            .background(Theme.Color.businessBg, in: Capsule())
            .pointerLift(cornerRadius: Radii.pill)
            .hitArea(vertical: 2)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spoken)
        .accessibilityIdentifier(identifier)
    }
}

/// Something added to the quote, with a way to take it off again.
struct QuoteExtraSection<Content: View>: View {
    let title: String
    let identifier: String
    let onRemove: @MainActor () -> Void
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack {
                Text(title)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s2)
                Button { onRemove() } label: {
                    Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                        .frame(width: 28, height: 28)
                        .hitArea(horizontal: 8, vertical: 8)
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Remove \(title.prefix(1).lowercased() + title.dropFirst())")
                .accessibilityIdentifier("\(identifier).remove")
            }
            content
        }
        .quotePanel()
    }
}

/// A date or a choice beside its name; large text puts it underneath.
struct QuotePickerRow<Control: View>: View {
    let title: String
    @ViewBuilder let control: Control

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let isLarge = dynamicTypeSize.isAccessibilitySize
        let layout = isLarge
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(spacing: Spacing.s2))
        layout {
            Text(title)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityHidden(true)
            if !isLarge { Spacer(minLength: Spacing.s2) }
            control
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// When the job starts and how long it takes, on the business's clock: the quote's time, and a job's new visit.
struct QuoteWhenPickers: View {
    @Binding var startAt: Date
    /// Minutes; nil for no set length.
    @Binding var duration: Int?
    let durations: [Int]
    /// Where the business is: its 9:00 AM is what the times mean.
    let timeZone: TimeZone
    let identifier: String

    var body: some View {
        QuotePickerRow(title: "Starts") {
            DatePicker("Starts", selection: $startAt, in: Date()..., displayedComponents: [.date, .hourAndMinute])
                .labelsHidden()
                .tint(Theme.Color.business)
                .environment(\.timeZone, timeZone)
                .accessibilityIdentifier("\(identifier).when.start")
        }
        QuotePickerRow(title: "Takes") {
            Menu {
                Picker("Takes", selection: $duration) {
                    Text("Not sure yet").tag(Int?.none)
                    ForEach(durations, id: \.self) { minutes in
                        Text(QuoteTime.length(minutes)).tag(Int?.some(minutes))
                    }
                }
            } label: {
                HStack(spacing: Spacing.s1) {
                    Text(duration.map(QuoteTime.length) ?? "Not sure yet")
                        .scaledFont(16)
                    Icon(.chevronDown, size: 14, color: Theme.Color.business)
                }
                .foregroundStyle(Theme.Color.business)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
            }
            .accessibilityLabel("Takes, \(duration.map(QuoteTime.length) ?? "Not sure yet")")
            .accessibilityIdentifier("\(identifier).when.duration")
        }
    }
}

/// The sending button, always in reach, with what stopped it just above.
struct QuoteSendBar: View {
    let title: String
    let error: String?
    let isSending: Bool
    let isEnabled: Bool
    let identifier: String
    let action: () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let error {
                Text(error)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("\(identifier).error")
            }
            PrimaryButton(title: title, isLoading: isSending, isEnabled: isEnabled, action: action)
                .accessibilityIdentifier("\(identifier).send")
        }
        .padBottomActionWidth()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(alignment: .top) {
            Theme.Color.appSurface
                .overlay(alignment: .top) { Divider() }
                .ignoresSafeArea(edges: .bottom)
        }
        .onChange(of: error) { _, error in
            if let error { AccessibilityNotification.Announcement(error).post() }
        }
        .sendsOnCommandReturn(title, enabled: isEnabled, isSending: isSending) { Task { await action() } }
    }
}

/// "Set up payouts first": money is only ever paid into the business's own payout account.
struct QuotePayoutsBanner: View {
    let text: String?
    let identifier: String
    let onOpenPayouts: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Set up payouts first")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(text ?? "Money is paid only into your business's own payout account, so connect it before you send.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Button { onOpenPayouts() } label: {
                Text("Set up payouts")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .pointerHighlight(outset: Spacing.s1)
                    .hitArea(horizontal: 4, vertical: 12)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("\(identifier).setUpPayouts")
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("\(identifier).payoutsNotReady")
    }
}

struct QuoteVisitFields: View {
    @Binding var terms: QuoteVisitTerms

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Price the first visit above, including any setup or deep clean. Leave out addresses and entry instructions.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
            field("What’s included each visit", $terms.included, "Rooms and work you can offer", "included")
            field("What’s excluded", $terms.excluded, "Other rooms or tasks", "excluded")
            field("First visit setup", $terms.setup, "Describe it or enter “None”", "setup")
            Picker("Visits you offer", selection: $terms.cadence) {
                ForEach(QuoteVisitTerms.Cadence.allCases, id: \.self) { option in
                    Text(option.rawValue).tag(option)
                }
            }
            .pickerStyle(.menu)
            .accessibilityIdentifier("quoteSheet.visits.cadence")
            if terms.cadence != .once {
                PantopusTextField(
                    "Total per repeat visit, including tax",
                    text: $terms.repeatTotal,
                    placeholder: "Leave blank for a separate quote",
                    keyboardType: .decimalPad,
                    identifier: "quoteSheet.visits.repeatTotal",
                    leadingText: "$"
                )
            }
            field("Who will come, if known", $terms.team, "Same team or subject to availability", "team")
            field("Moving, skipping or cancelling", $terms.changes, "Notice and any fees", "changes")
        }
    }

    private func field(_ label: String, _ value: Binding<String>, _ hint: String, _ key: String) -> some View {
        PantopusTextField(label, text: value, placeholder: hint, identifier: "quoteSheet.visits.\(key)", axis: .vertical)
    }
}

struct QuoteVisitPreview: View {
    let words: String
    let showText: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if showText {
                Text("What the customer will see").scaledFont(14, weight: .semibold)
                Text(words).scaledFont(14).textSelection(.enabled)
            }
            Text("\(words.utf16.count) of 1,000 characters")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .foregroundStyle(Theme.Color.appText)
        .accessibilityIdentifier("quoteSheet.visits.preview")
    }
}

extension View {
    /// The white box a part of the sheet sits in.
    func quotePanel() -> some View {
        padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
    }
}
