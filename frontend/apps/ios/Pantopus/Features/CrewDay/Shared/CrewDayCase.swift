//
//  CrewDayCase.swift
//  Pantopus
//
//  A report from both sides: what the crew offers, the household's answer, what happened so far and where the money stands.
//  The household says yes or no; Pantopus support decides what stays open, and either side can appeal that once.
//

import SwiftUI

/// What happened so far, oldest first, and the money. Nothing here decides anything.
struct CrewDayCaseHistory: View {
    let problem: CrewDayProblemDTO

    var body: some View {
        if !problem.history.isEmpty || problem.moneyText != nil || problem.caseNo != nil {
            CrewDayPanel(title: "What happened", identifier: "crewDay.case.history") {
                ForEach(Array(problem.history.enumerated()), id: \.offset) { _, entry in
                    VStack(alignment: .leading, spacing: 2) {
                        CrewDayWords(text: entry.text)
                        Text(entry.atText).scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .accessibilityElement(children: .combine)
                }
                if let money = problem.moneyText, !money.isEmpty { CrewDayQuietLine(icon: .creditCard, text: money) }
                if !facts.isEmpty { CrewDayRows(rows: facts) }
                if let number = problem.caseNo, !number.isEmpty { CrewDayCaseNumber(number: number) }
            }
        }
    }

    private var facts: [CrewDayRows.Row] {
        var rows: [CrewDayRows.Row] = []
        if let next = problem.next, !next.text.isEmpty { rows.append(.init(label: "Next", value: next.text, under: next.byText)) }
        if let owner = problem.ownerText, !owner.isEmpty { rows.append(.init(label: "Who has it", value: owner)) }
        return rows
    }
}

/// The number to name when somebody calls or writes.
private struct CrewDayCaseNumber: View {
    let number: String
    @State private var isCopied = false

    var body: some View {
        HStack(spacing: Spacing.s2) {
            CrewDayRows(rows: [.init(label: "Case", value: number)])
            Button {
                UIPasteboard.general.string = number
                isCopied = true
            } label: {
                Icon(isCopied ? .check : .copy, size: 17, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(isCopied ? "Copied" : "Copy case number")
            .accessibilityIdentifier("crewDay.case.copy")
        }
        .task(id: isCopied) {
            guard isCopied else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { isCopied = false }
        }
    }
}

/// Damage the crew noted before it touched anything, as both sides read it.
struct CrewDayDamageNoted: View {
    let damage: CrewDayDamageDTO?

    var body: some View {
        if let damage, !damage.note.isEmpty {
            CrewDayPanel(title: "Damage that was already here", identifier: "crewDay.damage.card") {
                CrewDayWords(text: damage.note)
                CrewDayPhotoGrid(photos: damage.photos, label: "Photo of the damage")
            }
        }
    }
}

/// What the crew offers, as either side reads it.
struct CrewDayCaseOffer: View {
    let problem: CrewDayProblemDTO
    let offer: CrewDayProblemDTO.Offer
    /// The household's side: "they" is the crew.
    let isHousehold: Bool
    /// The visit is paid, so what an open offer takes off would come back.
    let isPaid: Bool
    /// The crew's side only: photos of its return visit that can be taken out.
    var takeOut: CrewDayPhotoTakeOut?

    private var isOpen: Bool {
        offer.status == "open"
    }

    /// Another time than the usual one goes to Pantopus first: the household hears of it once somebody is on duty then.
    private var isAsked: Bool {
        !["checking", "no_cover"].contains(offer.status)
    }

    private var title: String {
        let they = isOpen ? "They offer" : "They offered"
        return switch offer.kind {
        case "finish": isHousehold ? "\(they) to come back" : isAsked ? "You offered to come back" : "You want to come back"
        case "lower_price": isHousehold ? "\(they) a lower price" : "You offered a lower price"
        default: isHousehold ? "What the crew says" : "What you told them"
        }
    }

    private var rows: [CrewDayRows.Row] {
        var rows: [CrewDayRows.Row] = []
        if offer.kind == "finish", let visit = offer.visitText { rows.append(.init(label: "Return visit", value: visit)) }
        if offer.kind == "lower_price", let total = offer.totalCents {
            let tax = offer.taxCents ?? 0
            if let agreed = problem.originalTotalCents {
                rows.append(.init(label: "Agreed total", value: CrewDayMoney.text(agreed)))
                // What went back before this offer: without it the sums don't add up.
                let before = agreed - total - (offer.backCents ?? agreed - total)
                if before > 0 { rows.append(.init(label: "Already given back", value: CrewDayMoney.text(-before))) }
            }
            rows.append(.init(
                label: isHousehold ? "You pay in all" : "They pay in all",
                value: CrewDayMoney.text(total),
                isStrong: true,
                under: tax > 0 ? "Includes \(CrewDayMoney.text(tax)) sales tax" : nil
            ))
            if let back = offer.backCents, back > 0 {
                // Once answered it may never have been charged: "taken off" is true either way.
                rows.append(.init(label: isPaid && isOpen ? "Comes back" : "Taken off", value: CrewDayMoney.text(back)))
            }
            if let keep = offer.youKeepCents { rows.append(.init(label: "You keep", value: CrewDayMoney.text(keep))) }
        }
        return rows
    }

    private var stands: String? {
        switch offer.status {
        case "accepted": isHousehold ? "You agreed." : "They agreed."
        case "declined": isHousehold ? "You said no." : "They said no."
        case "open": offer.answerByText
        case "checking": "Pantopus says whether somebody is on duty that day. The household isn't asked yet."
        case "no_cover": "Nobody at Pantopus is on duty then, so the household wasn't asked. Offer another day."
        default: nil
        }
    }

    var body: some View {
        CrewDayPanel(title: title, identifier: "crewDay.case.offer") {
            if let note = offer.note, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}") }
            CrewDayPhotoGrid(photos: offer.photos, label: "Photo from the crew")
            if !rows.isEmpty { CrewDayRows(rows: rows) }
            if let stands { CrewDayQuietLine(icon: .clock, text: stands) }
            if let unsure = problem.returning?.unsureText, !unsure.isEmpty { CrewDayQuietLine(icon: .info, text: unsure) }
            if let returning = problem.returning, returning.status == "reported" {
                CrewDayHeading(text: isHousehold ? "They came back" : "You went back")
                CrewDayPhotoGrid(photos: returning.photos, label: "Photo of the return visit", leads: true, takeOut: takeOut)
                if let note = returning.note, !note.isEmpty { CrewDayWords(text: note) }
            }
        }
    }
}

/// What the home may answer while its bank is silent about a payment. The server says it. Without its word a no stays beside that
/// payment, since it asks no card, and only the yes waits. A no never stands beside this phone's own yes to the same thing, as long
/// as nobody knows whether that yes arrived.
extension CrewDayVisitModel {
    /// The server's word is about an open offer. After a return visit the answer is about the work, and the offer was taken before.
    private func isAboutOffer(_ offer: CrewDayProblemDTO.Offer) -> Bool {
        offer.status == "open" || visit?.problem?.returning?.status != "reported"
    }

    /// "It's right now" after a return visit lets the charge go on, whatever stands beside it.
    func costsNothing(_ offer: CrewDayProblemDTO.Offer?, _ shown: CrewDayPayDTO?) -> Bool {
        shown == nil && visit?.problem?.returning?.status != "reported" && (offer?.kind != "lower_price" || offer?.totalCents == 0)
    }

    func mayAccept(_ offer: CrewDayProblemDTO.Offer) -> Bool {
        guard isAboutOffer(offer), let word = offer.canAccept else { return unsure == nil }
        // The bank has said that the tap before took nothing: a lower price may be agreed to, under its own sum.
        if word, unsure?.bankAnswered == true, offer.kind == "lower_price" { return true }
        // No yes that asks the card goes out beside a payment whose end this phone doesn't know.
        return word && (unsure == nil || (unsure?.key != "case_accept" && costsNothing(offer, offer.pay)))
    }

    func mayDecline(_ offer: CrewDayProblemDTO.Offer) -> Bool {
        unsure?.key != "case_accept" && (!isAboutOffer(offer) || offer.canDecline != false)
    }

    func mayDecline(_ extra: CrewDayExtraDTO) -> Bool {
        unsure?.key != "approve_extra" && extra.canDecline != false
    }
}

/// The household's answer. Every button says what it does; saying nothing is never a yes.
struct CrewDayCaseAnswer: View {
    let problem: CrewDayProblemDTO
    let model: CrewDayVisitModel

    private var isBack: Bool {
        problem.returning?.status == "reported"
    }

    /// What a yes asks of the card: after a return visit the visit's own sentence, for a lower price the offer's.
    private var pay: CrewDayPayDTO? {
        isBack ? model.visit?.payBeside("answer") : problem.offer?.pay
    }

    private func yes(_ offer: CrewDayProblemDTO.Offer) -> String {
        if isBack { return "It's right now" }
        if let pay { return pay.button }
        guard offer.kind == "lower_price", let total = offer.totalCents else { return "Yes, come back" }
        return "Agree to \(CrewDayMoney.text(total)) in all"
    }

    var body: some View {
        let can = problem.can
        if can?.answer == true || can?.help == true || can?.appeal == true || can?.withdraw == true || model.caseProblem != nil {
            VStack(spacing: Spacing.s3) {
                CrewDayProblemNote(text: model.caseProblem)
                if can?.answer == true, let offer = problem.offer, model.mayAccept(offer) {
                    let shown = pay
                    if let shown { CrewDayPayWords(pay: shown) }
                    PrimaryButton(title: yes(offer), isLoading: model.busy == "case_accept", isEnabled: model.busy == nil) {
                        await model.answer(offer, "accept", shown: shown)
                    }
                    .accessibilityIdentifier("crewDay.case.accept")
                }
                if can?.answer == true, let offer = problem.offer, model.mayDecline(offer) {
                    GhostButton(
                        title: isBack ? "Still not right" : "I don't agree",
                        isLoading: model.busy == "case_decline",
                        isEnabled: model.busy == nil
                    ) { await model.answer(offer, "decline") }
                        .accessibilityIdentifier("crewDay.case.decline")
                }
                if can?.withdraw == true {
                    CrewDayQuietButton(title: "It was a mistake. Unpause.", isBusy: model.busy == "case_withdraw") {
                        Task { await model.takeBackReport() }
                    }
                    .disabled(model.busy != nil)
                    .accessibilityIdentifier("crewDay.case.withdraw")
                }
                if can?.help == true {
                    CrewDayIconButton(title: "Ask Pantopus to help", icon: .lifeBuoy, isBusy: model.busy == "case_help") {
                        Task { await model.answer(problem.offer, "help") }
                    }
                    .disabled(model.busy != nil)
                    .accessibilityIdentifier("crewDay.case.help")
                }
                if can?.appeal == true {
                    CrewDayQuietButton(title: "I don't agree with this decision") { model.open(.appeal) }
                        .accessibilityIdentifier("crewDay.case.appeal")
                }
                CrewDayWords(
                    text: (can?.answer == true ? "Saying nothing is never a yes. " : "") + "Your rights with your bank stay the same.",
                    isQuiet: true
                )
            }
        }
    }
}

/// Why a decision should be looked at again, by somebody who didn't make it.
struct CrewDayAppealSheet: View {
    let isBusy: Bool
    let problem: String?
    let onClose: @MainActor () -> Void
    let send: @MainActor (String) async -> Void
    @State private var text = ""
    @State private var pressed = false

    var body: some View {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        CrewDaySheet(
            title: "Ask for a second look",
            line: "Pantopus support looks at it again. You can ask once.",
            holdsWork: !words.isEmpty,
            isBusy: isBusy,
            onClose: onClose
        ) {
            CrewDayTextBox(
                label: "What did we get wrong?",
                text: $text,
                problem: pressed && words.isEmpty ? "Say what should be looked at again." : nil,
                limit: 1000,
                lines: 3...8,
                identifier: "crewDay.case.appealNote"
            )
            CrewDayProblemNote(text: problem)
            PrimaryButton(title: "Send", isLoading: isBusy) {
                pressed = true
                if !words.isEmpty { await send(words) }
            }
            .accessibilityIdentifier("crewDay.case.appealSend")
        }
    }
}
