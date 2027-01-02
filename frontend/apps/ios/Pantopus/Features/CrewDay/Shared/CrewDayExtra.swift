//
//  CrewDayExtra.swift
//  Pantopus
//
//  Extra work at the door: what the crew found, what it adds and how long there is to answer. The household says yes or no;
//  silence is a no, and the original agreement goes on either way.
//

import SwiftUI

/// "Answer by 10:42 AM, 8:15 left". Counted from the server's clock as it answered, so a phone that runs early or late says
/// the same. VoiceOver reads the time it ends, not every second.
struct CrewDayCountdown: View {
    let extra: CrewDayExtraDTO
    /// The time is up: the page reads what the server made of it.
    let onEnd: @MainActor () async -> Void
    @State private var ends: Date?

    var body: some View {
        Group {
            if let text = extra.expiresText, !text.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Icon(.clock, size: 14, strokeWidth: 2.2, color: Theme.Color.appText).accessibilityHidden(true)
                    TimelineView(.periodic(from: .now, by: 1)) { now in
                        Text([text, ends.flatMap { Self.left(until: $0, at: now.date) }].compactMap { $0 }.joined(separator: ", "))
                            .scaledFont(14, weight: .semibold)
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityHidden(true)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(text)
                .accessibilityIdentifier("crewDay.extra.countdown")
            }
        }
        .task(id: extra.serverNow) {
            guard let left = extra.secondsLeft else { return }
            ends = Date().addingTimeInterval(left)
            try? await Task.sleep(for: .seconds(max(left, 0) + 1))
            guard !Task.isCancelled else { return }
            await onEnd()
        }
    }

    private static func left(until ends: Date, at now: Date) -> String? {
        let seconds = Int(ends.timeIntervalSince(now).rounded(.up))
        guard seconds > 0 else { return nil }
        return "\(seconds / 60):\(String(format: "%02d", seconds % 60)) left"
    }
}

/// What the household decides on: what they saw, what changes, and what happens to the card.
struct CrewDayExtraPanel: View {
    let visit: CrewDayVisitDTO
    let extra: CrewDayExtraDTO
    let onEnd: @MainActor () async -> Void

    private var rows: [CrewDayRows.Row] {
        var rows: [CrewDayRows.Row] = [.init(label: "Agreed total", value: CrewDayMoney.text(visit.agreement?.totalCents ?? 0))]
        if let more = extra.additionalCents, let tax = extra.additionalTaxCents, tax > 0 {
            rows.append(.init(label: "Extra work", value: CrewDayMoney.text(more - tax)))
            rows.append(.init(label: "Sales tax", value: CrewDayMoney.text(tax)))
        } else {
            rows.append(.init(label: "Extra work", value: CrewDayMoney.text(extra.amountCents)))
        }
        rows.append(.init(label: "New total", value: CrewDayMoney.text(extra.totalCents), isStrong: true))
        if let minutes = extra.minutes { rows.append(.init(label: "Extra time", value: "About \(minutes) minutes")) }
        return rows
    }

    var body: some View {
        CrewDayPanel(title: "What they found", identifier: "crewDay.extra") {
            CrewDayPhotoGrid(photos: extra.photos, label: "Photo of what they found", leads: true)
            CrewDayWords(text: "\u{201C}\(extra.description)\u{201D}")
            CrewDayRows(rows: rows)
            CrewDayCountdown(extra: extra, onEnd: onEnd)
            if let hold = extra.holdText, !hold.isEmpty { CrewDayQuietLine(icon: .shieldCheck, text: hold) }
            CrewDayQuietLine(icon: .info, text: "Without an answer the crew finishes the work you agreed to, at the price you agreed to.")
        }
    }
}

/// How the last proposal ended, for either side.
struct CrewDayExtraLast: View {
    let last: CrewDayExtraLastDTO

    var body: some View {
        CrewDayPanel(identifier: "crewDay.extra.last") {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Icon(
                    last.status == "approved" ? .checkCircle : .info,
                    size: 16,
                    color: CrewDayTone.ink(last.status == "approved" ? "good" : "neutral")
                )
                .accessibilityHidden(true)
                CrewDayWords(text: last.text)
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// The crew's side of a proposal that waits: go on with the agreed work, and don't start the extra.
struct CrewDayExtraWaiting: View {
    let extra: CrewDayExtraDTO
    let onEnd: @MainActor () async -> Void

    var body: some View {
        CrewDayStateCard(
            tone: "info",
            title: "Waiting for the home",
            words: "\(extra.description). Go on with the original work, and don't start this before they say yes."
        ) {
            CrewDayCountdown(extra: extra, onEnd: onEnd)
        }
    }
}

/// What a worker found, for whoever may price it.
struct CrewDayExtraNotePanel: View {
    let note: CrewDayExtraNoteDTO
    /// Prices it; nil for somebody who may not.
    let onPrice: (@MainActor () -> Void)?

    var body: some View {
        CrewDayPanel(title: note.byName.map { "What \($0) found" } ?? "What your team found", identifier: "crewDay.extra.note") {
            CrewDayPhotoGrid(photos: note.photos, label: "Photo of what they found")
            CrewDayWords(text: "\u{201C}\(note.description)\u{201D}" + (note.minutes.map { " About \($0) more minutes." } ?? ""))
            if let onPrice {
                GhostButton(title: "Send the home a price") { onPrice() }.accessibilityIdentifier("crewDay.extra.price")
            }
            CrewDayWords(text: "The household hasn't seen this.", isQuiet: true)
        }
    }
}

/// Proposes extra work with its price, or tells somebody who may set one.
struct CrewDayExtraSheet: View {
    let page: CrewDayHomePageDTO
    /// The reader may set a price, so the household gets it; else it goes to a manager.
    let prices: Bool
    let model: CrewDayHomeModel
    @State private var text: String
    @State private var cents: Int?
    @State private var minutes: Int
    @State private var tray: CrewDayPhotoTray
    @State private var pressed = false
    private let startText: String
    private let startCents: Int?

    init(page: CrewDayHomePageDTO, prices: Bool, model: CrewDayHomeModel, suggestion: CrewDayPackageFit? = nil) {
        self.page = page
        self.prices = prices
        self.model = model
        // A worker's note starts the proposal: nothing is typed twice.
        let note = prices && suggestion == nil ? page.home.extraNote : nil
        startText = suggestion?.label ?? note?.description ?? ""
        startCents = suggestion?.moreCents
        _cents = State(initialValue: startCents)
        _text = State(initialValue: startText)
        _minutes = State(initialValue: suggestion?.moreMinutes.flatMap { $0 > 0 ? $0 : nil } ?? note?.minutes ?? 15)
        _tray = State(initialValue: CrewDayPhotoTray(place: .extra(homeId: page.id), most: 4, kept: note?.photos ?? []) {
            await model.heardNo($0)
        })
    }

    private var words: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var key: String {
        prices ? "extra" : "extra_note"
    }

    /// Why no price can go out just now, in the server's words.
    private var notNow: String? {
        guard prices, let text = page.extraNotNowText, !text.isEmpty else { return nil }
        return text
    }

    private var hasTyped: Bool {
        text != startText || cents != startCents || !tray.isEmpty
    }

    private var missing: String? {
        if words.isEmpty { return "Say what it is." }
        return prices && cents == nil ? "Enter the added price." : nil
    }

    var body: some View {
        CrewDaySheet(
            title: prices ? "Propose extra work" : "Something extra?",
            line: page.home.shownName,
            holdsWork: text != startText || cents != nil || !tray.isEmpty,
            isBusy: model.busy != nil || tray.isMoving,
            detents: [.large],
            onClose: model.close
        ) {
            if let notNow {
                CrewDayStateCard(tone: "info", title: notNow, words: nil) { EmptyView() }
                    .accessibilityIdentifier("crewDay.extra.notNow")
            }
            // In place of the form. What was typed before it came stays to be read.
            if notNow == nil || hasTyped { form }
        } dock: {
            CrewDayProblemNote(text: model.problem ?? (pressed ? missing : nil))
            if notNow == nil { send }
        }
        .environment(\.mainButtonKind, .business)
    }

    @ViewBuilder private var form: some View {
        CrewDayField(label: "Photo", hint: "Take it from the ground.", isGroup: true) { CrewDayPhotoPicker(tray: tray) }
        CrewDayTextBox(
            label: "What is it?",
            text: $text,
            placeholder: "The shed gutter is packed too",
            problem: pressed && words.isEmpty ? "Say what it is." : nil,
            limit: 200,
            lines: 2...6,
            identifier: "crewDay.step.text"
        )
        CrewDayField(label: "How much longer?", isGroup: true) {
            CrewDayPills(
                choices: Array(Set([5, 10, 15, 20, 30, 45, 60, minutes])).sorted().map { ($0, "\($0) min") },
                isOn: { minutes == $0 },
                pick: { minutes = $0 }
            )
        }
        if prices { price }
    }

    @ViewBuilder private var send: some View {
        PrimaryButton(
            title: prices ? "Send for approval" : "Send to my manager",
            isLoading: model.busy == key,
            isEnabled: !tray.isBusy
        ) {
            await propose()
        }
        .accessibilityIdentifier("crewDay.step.send")
        Text(prices ? "They have 10 minutes at most. No answer means no." : "Don't start it until the home says yes.")
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var price: some View {
        CrewDayDollarBox(label: "Added price, tax included", cents: $cents, identifier: "crewDay.extra.amount")
        if let cents, let agreed = page.home.priceCents {
            CrewDayPanel(title: "What the home will see") {
                CrewDayRows(rows: [
                    .init(label: "Agreed total", value: CrewDayMoney.text(agreed)),
                    .init(label: "Extra work", value: CrewDayMoney.text(cents)),
                    .init(label: "New total", value: CrewDayMoney.text(agreed + cents), isStrong: true)
                ])
                CrewDayWords(text: "Their first hold stays. We hold only \(CrewDayMoney.text(cents)) more.", isQuiet: true)
            }
        }
    }

    private func propose() async {
        pressed = true
        guard missing == nil else { return }
        let body = CrewDayExtraBody(description: words, amountCents: prices ? cents : nil, minutes: minutes, photoPaths: tray.paths)
        await model.run(
            key,
            prices ? CrewDayCrewEndpoints.extra(home: page.id, body) : CrewDayCrewEndpoints.extraNote(home: page.id, body),
            done: prices ? "Sent. Go on with the original work." : "Sent to your manager. Go on with the original work."
        )
    }
}
