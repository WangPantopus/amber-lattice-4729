//
//  HandoverTimeViews.swift
//  Pantopus
//
//  "Suggest another time" on the page of a handover (`docs/product/deal-agent/09-commitment-contract.md`, section 11.1): the one that waits
//  stands above everything else, and the form offers nothing later than the bank's hold allows.
//

import SwiftUI

extension HandoverModel {
    /// Sent again after a lost answer it is the same suggestion: the server tells nobody twice.
    func suggest(from starts: Date, to ends: Date) async -> Bool {
        let body = HandoverTimeBody(what: .suggest, startsAt: DealTimes.iso(starts), endsAt: DealTimes.iso(ends))
        guard await sendTime(body) else { return false }
        if let open = now?.time?.open, !open.mine {
            said = Said(step: .time, words: "\(partnerName ?? "They") suggested another time first. Yours wasn\u{2019}t sent.")
        }
        return true
    }

    /// The suggestion is gone after either answer, whoever was first: only the agreed hour says which time counts now.
    func answerTime(_ what: HandoverTimeBody.What, _ open: HandoverTime.Open) async {
        let before = offer?.view?.terms?.window
        guard await sendTime(HandoverTimeBody(what: what, id: open.id)), let now, now.time?.open?.id != open.id else { return }
        // One that was canceled or paid meanwhile says so itself.
        guard now.state == "held" else { return }
        let isMoved = offer?.view?.terms?.window != before
        if what == .yes, !isMoved {
            said = Said(step: .time, words: "That suggestion isn\u{2019}t open any more. The time you had stands.")
        } else if what != .yes, isMoved {
            said = Said(step: .time, words: "\(partnerName ?? "They") said yes first. \(open.when) counts now.")
        }
    }

    private func sendTime(_ body: HandoverTimeBody) async -> Bool {
        guard let id = offer?.id else { return false }
        return await send(.time, ListingOffersEndpoints.time(listingId: listingId, offerId: id, body: body))
    }
}

/// The suggestion that waits: to be answered, or one's own.
struct HandoverTimeOpen: View {
    static let place = "handover.time"

    let model: HandoverModel
    let open: HandoverTime.Open

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(open.title)
                    .scaledFont(16, weight: .semibold)
                    .accessibilityAddTraits(.isHeader)
                Text(open.when.dotsStay).scaledFont(19, weight: .bold)
                Text(open.line.dotsStay)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("handover.time.open")
            if let yes = open.yes {
                DecisionButton(act: Decision.Act(
                    id: "time.yes", title: yes, style: .filled, isBusy: model.busy == .time, isEnabled: !model.rests
                )) { answer(.yes) }
                    .disabled(model.rests)
                    .accessibilityIdentifier("handover.time.yes")
            }
            if let no = open.no { quiet(no, "no") { answer(.no) } }
            if let takeBack = open.takeBack { quiet(takeBack, "takeBack") { answer(.takeBack) } }
        }
        .dealBox(tone: open.mine ? .plain : .info)
        .accessibilityElement(children: .contain)
    }

    private func quiet(_ title: String, _ name: String, _ run: @escaping @MainActor () -> Void) -> some View {
        DealQuietButton(
            act: DealAct(title: title, isBusy: open.yes == nil && model.busy == .time, identifier: "handover.time.\(name)", run: run),
            rests: model.rests
        )
    }

    private func answer(_ what: HandoverTimeBody.What) {
        Task { await model.answerTime(what, open) }
    }
}

/// The way to the form. It goes with its sheet when the other one suggested a time first.
struct HandoverTimeRow: View {
    let model: HandoverModel
    let suggest: HandoverTime.Suggest
    let zone: TimeZone
    @State private var isOpen = false

    var body: some View {
        HandoverRow(title: suggest.label, rests: model.rests && !isOpen, identifier: "handover.time") { isOpen = true }
            .sheet(isPresented: $isOpen) {
                HandoverTimeSheet(model: model, suggest: suggest, zone: zone) { isOpen = false }
            }
    }
}

private struct HandoverTimeSheet: View {
    let model: HandoverModel
    let suggest: HandoverTime.Suggest
    let zone: TimeZone
    let onClose: () -> Void
    /// Nothing is chosen at first. "" is another day or time.
    @State private var chosen: String?
    @State private var starts: Date
    @State private var ends: Date
    @State private var refusal: String?

    private let from: Date
    private let until: Date

    init(model: HandoverModel, suggest: HandoverTime.Suggest, zone: TimeZone, onClose: @escaping () -> Void) {
        self.model = model
        self.suggest = suggest
        self.zone = zone
        self.onClose = onClose
        let first = DealTimes.date(suggest.from) ?? Date()
        let last = max(DealTimes.date(suggest.until) ?? first, first)
        (from, until) = (first, last)
        // The next full hour, for as long as there is room.
        let hour = DealTimes.calendar(zone).nextDate(after: first, matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? first
        _starts = State(initialValue: min(hour, last))
        _ends = State(initialValue: min(hour.addingTimeInterval(3600), last))
    }

    private var time: (starts: Date, ends: Date)? {
        guard let chosen else { return nil }
        if chosen.isEmpty { return starts < ends ? (starts, ends) : nil }
        guard let choice = suggest.choices.first(where: { $0.id == chosen }),
              let starts = DealTimes.date(choice.startsAt), let ends = DealTimes.date(choice.endsAt) else { return nil }
        return (starts, ends)
    }

    private var why: String? {
        if !NetworkMonitor.shared.isOnline { return DealWords.offline }
        if chosen == nil { return "Choose a time first." }
        return time == nil ? "It has to end after it starts." : nil
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: suggest.title, isBusy: model.busy == .time, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    DealNote(text: suggest.line.dotsStay).accessibilityIdentifier("handover.time.line")
                    choices
                    if chosen?.isEmpty == true { another }
                    if let words = DealTimes.note(zone: zone.identifier, place: "the item") { DealNote(text: words) }
                    if let refusal {
                        DealCard(title: refusal, tone: .warning, identifier: "handover.time.refusal").id(RefusalInSight.place)
                    }
                    DealBottomBar(
                        primary: DealAct(
                            title: suggest.send,
                            isEnabled: time != nil && !model.rests,
                            isBusy: model.busy == .time,
                            identifier: "handover.time.send"
                        ) { send() },
                        quiet: DealAct(title: "Not now", identifier: "handover.time.notNow", run: onClose),
                        why: why,
                        isNextStep: NetworkMonitor.shared.isOnline,
                        isInline: true
                    )
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s2)
            }
            .scrollBounceBehavior(.basedOnSize)
            .bringsRefusalIntoSight(refusal)
        }
        .background(Theme.Color.appBg)
        .keepsTypedWords(false, isBusy: model.busy == .time)
        .closesOnEscape(enabled: model.busy == nil, perform: onClose)
        .cardIdealHeight(chosen?.isEmpty == true ? 680 : 560)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("handover.time.sheet")
    }

    private var choices: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(suggest.choices) { choice in
                DealRadioRow(title: choice.label.dotsStay, isOn: chosen == choice.id, identifier: "handover.time.choice") {
                    choose(choice.id)
                }
                PlaceRowDivider()
            }
            DealRadioRow(
                title: suggest.choices.isEmpty ? "A day and a time" : "Another day or time",
                isOn: chosen?.isEmpty == true,
                identifier: "handover.time.other"
            ) { choose("") }
        }
    }

    private func choose(_ id: String) {
        refusal = nil
        withAnimation(.easeInOut(duration: 0.2)) { chosen = id }
    }

    /// Nothing later than the hold allows can be picked.
    private var another: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            DatePicker("Day", selection: start, in: from...until, displayedComponents: .date)
                .padding(.vertical, Spacing.s2)
                .accessibilityIdentifier("handover.time.day")
            PlaceRowDivider()
            DatePicker("From", selection: start, in: from...until, displayedComponents: .hourAndMinute)
                .padding(.vertical, Spacing.s2)
                .accessibilityIdentifier("handover.time.from")
            PlaceRowDivider()
            DatePicker("To", selection: $ends, in: starts...until, displayedComponents: .hourAndMinute)
                .padding(.vertical, Spacing.s2)
                .accessibilityIdentifier("handover.time.to")
        }
        .environment(\.timeZone, zone)
        .environment(\.calendar, DealTimes.calendar(zone))
        .scaledFont(15)
        .tint(Theme.Color.primary600)
    }

    /// The end moves with the start, and stays as long as it was where there is room.
    private var start: Binding<Date> {
        Binding(get: { starts }, set: { now in
            let length = max(ends.timeIntervalSince(starts), 15 * 60)
            starts = min(max(now, from), until)
            ends = min(starts.addingTimeInterval(length), until)
            refusal = nil
        })
    }

    private func send() {
        guard let time else { return }
        refusal = nil
        Task {
            if await model.suggest(from: time.starts, to: time.ends) { return onClose() }
            // Said here, where it was chosen.
            refusal = model.said?.step == .time ? model.said?.words : nil
        }
    }
}
