//
//  GigTalkQuestionSheets.swift
//  Pantopus
//
//  A question and its answer (`docs/product/deal-agent/06-six-screens.html`, 22): two short sheets made of taps, about what an
//  offer leaves open and nothing else. Neither uses one of the two offers, and both close only once the server has the step.
//

import SwiftUI

/// The parts both have: what is asked, why it didn't go, and the two buttons.
private struct GigQuestionFrame<Content: View>: View {
    let title: String
    let heading: String
    let refusal: String?
    let send: DealAct
    let isTouched: Bool
    let identifier: String
    let onClose: () -> Void
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: title, isBusy: send.isBusy, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    DealHeading(text: heading)
                    content
                    if let refusal {
                        DealCard(title: refusal, tone: .warning, identifier: "\(identifier).refusal").id(RefusalInSight.place)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .bringsRefusalIntoSight(refusal)
            DealBottomBar(
                primary: send,
                quiet: DealAct(title: "Not now", isEnabled: !send.isBusy, identifier: "\(identifier).notNow", run: onClose),
                why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline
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

/// 22A: what is asked is ticked, not typed.
struct GigAskSheet: View {
    let name: String
    /// "Sam’s $70 offer doesn’t say these yet."
    let line: String
    let points: [GigTalkPoint]
    let onSend: ([String]) async -> GigTalkSteps.Went
    let onClose: () -> Void
    @State private var left: Set<String> = []
    @State private var refusal: String?
    @State private var isSending = false

    private var about: [String] {
        points.map(\.id).filter { !left.contains($0) }
    }

    var body: some View {
        GigQuestionFrame(
            title: "Ask what\u{2019}s missing",
            heading: "What should \(name) tell you?",
            refusal: refusal,
            send: DealAct(
                title: "Send question",
                isEnabled: !about.isEmpty && NetworkMonitor.shared.isOnline,
                isBusy: isSending,
                identifier: "ask.send"
            ) { send() },
            isTouched: !left.isEmpty,
            identifier: "ask",
            onClose: onClose
        ) {
            DealNote(text: line)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(points) { point in
                    if point.id != points.first?.id { PlaceRowDivider() }
                    DealTickRow(title: point.label, isOn: !left.contains(point.id), identifier: "ask.\(point.id)") {
                        left.formSymmetricDifference([point.id])
                        refusal = nil
                    }
                }
            }
            DealCard(title: "\(name) gets one short question", line: "It has only what you tick here. You can ask once.", tone: .info)
        }
    }

    private func send() {
        guard !isSending else { return }
        isSending = true
        refusal = nil
        Task {
            let went = await onSend(about)
            isSending = false
            refusal = went.words
        }
    }
}

/// 22B: yes, no or not sure, and a time where one was asked for.
struct GigAnswerSheet: View {
    let question: GigTalkPage.Question
    let title: String
    /// "$70", of the offer it is about.
    let price: String
    let onSend: (GigTalkReply) async -> GigTalkSteps.Went
    let onClose: () -> Void
    @State private var answers: [String: String] = [:]
    @State private var time: DealTimeDraft
    @State private var refusal: String?
    @State private var isSending = false

    init(
        question: GigTalkPage.Question,
        title: String,
        price: String,
        takes: Int?,
        window: GigTalkForm.Window?,
        zone: String?,
        onSend: @escaping (GigTalkReply) async -> GigTalkSteps.Went,
        onClose: @escaping () -> Void
    ) {
        self.question = question
        self.title = title
        self.price = price
        self.onSend = onSend
        self.onClose = onClose
        _time = State(initialValue: DealTimeDraft(takes: takes, window: window, zone: zone))
    }

    private var isTouched: Bool {
        !answers.isEmpty || time.isSaid || time.minutes != nil
    }

    var body: some View {
        GigQuestionFrame(
            title: title,
            heading: question.line,
            refusal: refusal,
            send: DealAct(
                title: "Send answer", isEnabled: NetworkMonitor.shared.isOnline, isBusy: isSending, identifier: "answer.send"
            ) { send() },
            isTouched: isTouched,
            identifier: "answer",
            onClose: onClose
        ) {
            if !question.rows.isEmpty {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(question.rows) { row in
                        if row.key != question.rows.first?.key { PlaceRowDivider() }
                        DealOneOfRow(
                            row: row,
                            chosen: Binding(get: { answers[row.key] ?? "" }, set: {
                                answers[row.key] = $0
                                refusal = nil
                            }),
                            identifier: "answer.\(row.key)"
                        )
                    }
                }
            }
            if question.asksTime || question.asksLength {
                DealOverline(text: question.asksTime ? "When" : "How long")
                DealTimeRows(
                    time: $time,
                    lengthLabel: question.asksLength ? question.asksTime ? "Or how long" : "It takes" : nil,
                    asksTime: question.asksTime,
                    mayLeaveOut: !question.rows.isEmpty || question.asksLength,
                    identifier: "answer"
                )
            }
            DealCard(title: "Your \(price) stays as it is", line: "An answer isn\u{2019}t a new offer.", tone: .info)
        }
        .onChange(of: time) { refusal = nil }
    }

    /// What still has to be said, or can't be right.
    private var problem: String? {
        if !question.rows.allSatisfy({ answers[$0.key] != nil }) {
            return "Answer each one. \u{201C}Not sure\u{201D} is an answer, too."
        }
        if let problem = time.problem { return problem }
        guard question.rows.isEmpty, !time.isSaid, time.minutes == nil else { return nil }
        return question.asksTime ? "Say when, or pass on the offer." : "Say how long it takes, or pass on the offer."
    }

    private func send() {
        guard !isSending else { return }
        refusal = problem
        guard refusal == nil else { return }
        isSending = true
        let reply = GigTalkReply(
            answers: question.rows.compactMap { row in answers[row.key].map { GigTalkTerms.Answer(key: row.key, answer: $0) } },
            startsAt: time.starts.map(DealTimes.iso),
            endsAt: time.ends.map(DealTimes.iso),
            durationMinutes: time.isSaid ? nil : time.minutes
        )
        Task {
            let went = await onSend(reply)
            isSending = false
            refusal = went.words
        }
    }
}
