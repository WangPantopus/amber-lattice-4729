//
//  VisitAnswerSheets.swift
//  Pantopus
//
//  The helper's two longer answers to a private request: a no, with a reason if they like, and the one change they can suggest.
//  Both close only once the server has the answer.
//

import SwiftUI

/// The frame they have: what is asked, why it didn't go, and the two buttons.
struct VisitAnswerFrame<Content: View>: View {
    let title: String
    let refusal: String?
    let send: DealAct
    var why: String?
    let isTouched: Bool
    let identifier: String
    let onClose: () -> Void
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: title, isBusy: send.isBusy, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    content
                    if let refusal {
                        DealCard(title: refusal, tone: .warning, identifier: "\(identifier).refusal").id(RefusalInSight.place)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(refusal)
            DealBottomBar(
                primary: send,
                quiet: DealAct(title: "Not now", isEnabled: !send.isBusy, identifier: "\(identifier).notNow", run: onClose),
                why: NetworkMonitor.shared.isOnline ? why : DealWords.offline,
                isNextStep: NetworkMonitor.shared.isOnline
            )
        }
        .background(Theme.Color.appBg)
        .keepsTypedWords(isTouched, isBusy: send.isBusy)
        .closesOnEscape(enabled: !isTouched && !send.isBusy, perform: onClose)
        .cardIdealHeight(600)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

/// "Tell Pat why, if you like."
struct VisitDeclineSheet: View {
    private enum Reason: String, CaseIterable {
        case busy
        case rest = "break"
        case unsaid = "private"

        var words: String {
            switch self {
            case .busy: "Busy at that time"
            case .rest: "Taking a break"
            case .unsaid: "I\u{2019}d rather not say"
            }
        }
    }

    let model: VisitRequestModel
    let onClose: () -> Void
    @State private var reason: Reason?
    @State private var note = ""

    private var name: String {
        model.request?.otherName ?? "them"
    }

    var body: some View {
        VisitAnswerFrame(
            title: "Can\u{2019}t make it",
            refusal: model.refusal,
            send: DealAct(
                title: "Tell \(name)",
                isEnabled: model.can(.no) && NetworkMonitor.shared.isOnline,
                isBusy: model.busy == .no,
                identifier: "visitDecline.send"
            ) {
                Keyboard.close()
                Task { if await model.send(.no, reason: reason?.rawValue, note: note) { onClose() } }
            },
            isTouched: !note.isEmpty,
            identifier: "visitDecline",
            onClose: onClose
        ) {
            DealHeading(text: "Tell \(name) why, if you like")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Reason.allCases, id: \.self) { choice in
                    if choice != Reason.allCases.first { PlaceRowDivider() }
                    DealTickRow(title: choice.words, isOn: reason == choice, identifier: "visitDecline.\(choice.rawValue)") {
                        reason = reason == choice ? nil : choice
                    }
                }
            }
            VisitNoteField(prompt: "Add a note (optional)", text: $note, identifier: "visitDecline.note")
            DealNote(text: reason == .unsaid
                ? "\(name) is told only that you can\u{2019}t make it, and your note if you write one."
                : "\(name) reads this. This request ends, and nothing is booked.")
        }
    }
}

/// The one change: the time, the length, or the price where the visit has one.
struct VisitChangeSheet: View {
    let model: VisitRequestModel
    let request: VisitRequest
    let onClose: () -> Void
    @State private var start: Date
    @State private var minutes: Int
    @State private var price: String
    @State private var note = ""
    private let asked: Date

    init(model: VisitRequestModel, request: VisitRequest, onClose: @escaping () -> Void) {
        self.model = model
        self.request = request
        self.onClose = onClose
        asked = DealTimes.date(request.asked.start) ?? Date().addingTimeInterval(86400)
        _start = State(initialValue: asked)
        _minutes = State(initialValue: request.asked.minutes ?? 60)
        _price = State(initialValue: VisitMoneyWords.typed(request.asked.price))
    }

    /// A free visit stays free here.
    private var hasPrice: Bool {
        request.asked.price > 0
    }

    private var isChanged: Bool {
        abs(start.timeIntervalSince(asked)) >= 60 || minutes != (request.asked.minutes ?? 60)
            || (hasPrice && VisitMoneyWords.amount(typed: price) != request.asked.price)
    }

    private var why: String? {
        if !isChanged { return hasPrice ? "Change the time, the length or the price first." : "Change the time or the length first." }
        if hasPrice, VisitMoneyWords.amount(typed: price) == nil { return VisitMoneyWords.enterPrice }
        return start <= Date() ? "Choose a time that is still ahead." : nil
    }

    private var change: VisitTerms {
        let amount = hasPrice ? VisitMoneyWords.amount(typed: price) : nil
        return VisitTerms(start: DealTimes.iso(start), minutes: minutes, price: amount ?? request.asked.price)
    }

    var body: some View {
        VisitAnswerFrame(
            title: "Suggest a change",
            refusal: model.refusal,
            send: DealAct(
                title: "Send to \(request.otherName)",
                isEnabled: why == nil && model.can(.suggest) && NetworkMonitor.shared.isOnline,
                isBusy: model.busy == .suggest,
                identifier: "visitChange.send"
            ) {
                Keyboard.close()
                Task { if await model.send(.suggest, note: note, change: change) { onClose() } }
            },
            why: why,
            isTouched: isChanged || !note.isEmpty,
            identifier: "visitChange",
            onClose: onClose
        ) {
            DealNote(text: "You can do this once. \(request.otherName) says yes or no.")
            VisitTimeRows(title: "\(request.otherName) asked for", time: request.askedTime)
            DealOverline(text: "Your suggestion")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealRow(label: "When", value: VisitTime(change, zone: request.timeZone).when, identifier: "visitChange.when")
                VisitTimeFields(
                    start: $start,
                    minutes: $minutes,
                    range: min(Date(), asked)...max(Date().addingTimeInterval(180 * 86400), asked),
                    zone: request.zone,
                    identifier: "visitChange"
                )
            }
            if hasPrice {
                VisitPriceField(label: "Your price", text: $price, identifier: "visitChange.price")
                DealNote(text: "This is what \(request.otherName) pays. What you get of it stands on your request once it is sent.")
            }
            VisitNoteField(prompt: "A short note", text: $note, identifier: "visitChange.note")
            DealNote(text: "\(request.otherName) reads this.")
        }
    }
}
