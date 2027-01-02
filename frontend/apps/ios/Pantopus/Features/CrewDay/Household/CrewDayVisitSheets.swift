//
//  CrewDayVisitSheets.swift
//  Pantopus
//
//  The steps of a visit that need more than a press: reserving, a card, the home's details, how to get in, a new date, a
//  report, leaving and the calendar.
//

import EventKit
import EventKitUI
import SwiftUI

extension CrewDayVisitModel.Sheet {
    /// What it asks about is gone from the visit.
    func isAnswered(in visit: CrewDayVisitDTO) -> Bool {
        switch self {
        case .reserve: !visit.canReserve
        case .dates, .dropDates: visit.proposal == nil
        case .leave: !visit.actions.contains { $0.key == "leave" }
        default: false
        }
    }
}

struct CrewDayVisitSheet: View {
    let sheet: CrewDayVisitModel.Sheet
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel

    var body: some View {
        switch sheet {
        case .reserve:
            if let quote = visit.quote {
                CrewDayReserveSheet(visit: visit, quote: quote, model: model)
                    // A tick is for the price and the words it was given to: either one changed asks again.
                    .id(visit.reservationTerms)
            }
        case .card: CrewDayCardSheet(visit: visit, model: model)
        case .details: CrewDayDetailsSheet(visit: visit, model: model)
        case .access: CrewDayAccessSheet(visit: visit, model: model)
        case .dates:
            if let proposal = visit.proposal { CrewDayPickDateSheet(visit: visit, proposal: proposal, model: model) }
        case .report: CrewDayReportSheet(visit: visit, model: model)
        case .appeal:
            CrewDayAppealSheet(isBusy: model.busy != nil, problem: model.problem, onClose: model.close) { note in
                await model.run("appeal", CrewDayEndpoints.appeal(visit: visit.id, note: note), done: "Sent. Support looks at it again.")
            }
        case .leave: CrewDayLeaveSheet(visit: visit, model: model, leaves: CrewDayEndpoints.leave(visit: visit.id))
        case .dropDates:
            if let proposal = visit.proposal {
                CrewDayLeaveSheet(
                    visit: visit,
                    model: model,
                    leaves: CrewDayEndpoints.newDate(visit: visit.id, .init(proposalId: proposal.id, choice: "cancel"))
                )
            }
        case .anotherDay:
            // What the page says now, or said when this was opened.
            if let may = visit.canAskDate ?? model.mayAskDate { CrewDayAnotherDaySheet(visit: visit, may: may, model: model) }
        case .calendar:
            CrewDayCalendarEditor(visit: visit) { model.sheet = nil }
                .ignoresSafeArea()
                .sheetLeavesScreenColumn()
        }
    }
}

/// Everything a household needs to decide, together, then its card with one consent.
private struct CrewDayReserveSheet: View {
    let visit: CrewDayVisitDTO
    let quote: CrewDayVisitDTO.Quote
    @Bindable var model: CrewDayVisitModel
    @State private var agrees = false
    /// Reserve was pressed before the tick: what is missing is said, never hidden behind a button that can't be pressed.
    @State private var pressed = false
    @State private var mayArrange = false
    /// The page before this one is done, or the server doesn't ask for it.
    @State private var isReviewing = false
    private static let consent = "crewDay.consent"

    var body: some View {
        if let permission = quote.permissionText, !permission.isEmpty, !isReviewing {
            CrewDayBeforeReserve(
                permission: permission,
                whoSees: quote.whoSees,
                problem: model.card.problem,
                mayArrange: $mayArrange,
                onClose: model.close
            ) {
                // It was read on this page; the next one starts without it.
                model.card.problem = nil
                isReviewing = true
            }
        } else {
            review
        }
    }

    /// Joining today: the card is held at once, and its own words say so.
    private var walk: CrewDayWalkUpDTO? {
        visit.walkUp.flatMap { $0.state == "price" ? $0 : nil }
    }

    private var review: some View {
        CrewDaySheet(
            title: walk == nil ? "Review and reserve" : "Hold today's visit",
            closes: isReviewing ? "Back" : "Cancel",
            isBusy: model.card.isWorking,
            detents: [.large],
            onClose: stepBack
        ) { terms } dock: { payment }
    }

    private func stepBack() {
        if isReviewing { isReviewing = false } else { model.close() }
    }

    @ViewBuilder private var terms: some View {
        CrewDayPackageCard(package: visit.package)
        CrewDayPanel(identifier: "crewDay.review") {
            CrewDayRows(rows: rows)
            if let credit = visit.credit { CrewDayCreditNotice(credit: credit) }
        }
        if let scope = quote.scope, !scope.isEmpty { CrewDayWords(text: scope) }
        CrewDayChecks(items: visit.day.included)
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !visit.day.excluded.isEmpty {
                CrewDayLabelled(label: "Extra:", text: visit.day.excluded.joined(separator: ". ") + ".")
            }
            if let prep = visit.day.prepNote, !prep.isEmpty { CrewDayLabelled(label: "Before the visit:", text: prep) }
            CrewDayLabelled(label: "Canceling:", text: quote.cancelText)
            if walk == nil, let rain = visit.day.rainDate { CrewDayLabelled(label: "Rain date:", text: rain.text) }
            if let short = quote.ifShortText, !short.isEmpty { CrewDayLabelled(label: "If it falls short:", text: short) }
        }
        if !quote.cardSteps.isEmpty {
            CrewDayPanel(title: "When your card is used", identifier: "crewDay.cardSteps") {
                CrewDayStepList(steps: quote.cardSteps, saysState: false)
            }
        }
        CrewDayQuietLine(icon: .creditCard, text: "You add your card in the next step. It's saved for this visit only.")
        CrewDayChoice(
            title: walk?.consentText ?? quote.consentText,
            isBox: true,
            isSentence: true,
            isMissing: pressed && !agrees,
            isOn: agrees
        ) { agrees.toggle() }
            .disabled(model.card.isWorking)
            .id(Self.consent)
            .accessibilityIdentifier(Self.consent)
    }

    @ViewBuilder private var payment: some View {
        if let words = model.card.walletNote { CrewDayWords(text: words, isQuiet: true) }
        CrewDayProblemNote(text: pressed && !agrees ? "Tick the box above first. It says how your card is used." : model.card.problem)
        if let paying = walk?.text ?? quote.payText, !paying.isEmpty {
            Text(paying)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
        }
        CrewDayReserveButton(
            total: quote.totalCents,
            holdsNow: walk != nil,
            isWorking: model.card.isWorking,
            consent: agrees ? nil : Self.consent
        ) {
            pressed = true
            if agrees { await model.reserve(visit.reservationTerms, mayArrange: isReviewing ? mayArrange : nil) }
        }
    }

    private var rows: [CrewDayRows.Row] {
        var rows: [CrewDayRows.Row] = [.init(label: "Crew", value: visit.day.crew?.name ?? "The crew")]
        if let address = visit.address { rows.append(.init(label: "Home", value: address.short)) }
        if let walk, let arrives = walk.arrivesText {
            // The crew's estimate, as the server works it out.
            rows.append(.init(label: "Crew arrives", value: arrives))
            if let done = walk.doneByText { rows.append(.init(label: "Done by", value: done)) }
        } else {
            rows.append(.init(label: "Arrives", value: visit.visit.text))
        }
        return rows + CrewDayPriceRows.rows(items: quote.items, total: quote.totalCents, tax: quote.taxCents)
    }
}

/// Reserves, or without the tick shows the whole consent: nobody agrees to words they can't see.
private struct CrewDayReserveButton: View {
    let total: Int
    var holdsNow = false
    let isWorking: Bool
    /// The consent's place while it isn't given.
    let consent: String?
    let perform: @MainActor () async -> Void
    @Environment(\.crewDayShowAtTop) private var showAtTop

    var body: some View {
        PrimaryButton(
            title: holdsNow ? "Hold \(CrewDayMoney.text(total)) and book" : "Reserve for \(CrewDayMoney.text(total))",
            isLoading: isWorking
        ) {
            await perform()
            if let consent { showAtTop(consent) }
        }
        .accessibilityIdentifier("crewDay.reserve")
    }
}

private struct CrewDayDetailsSheet: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel
    @State private var details: CrewDayHomeDetailsModel

    init(visit: CrewDayVisitDTO, model: CrewDayVisitModel) {
        self.visit = visit
        self.model = model
        _details = State(initialValue: CrewDayHomeDetailsModel(offer: visit.day, visit: visit))
    }

    var body: some View {
        CrewDaySheet(
            title: visit.request == nil ? "Check my price" : "Change my details",
            holdsWork: true,
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: model.close
        ) {
            CrewDayHomeDetails(model: details)
        } dock: {
            CrewDayPriceDock(
                model: details,
                title: "Continue",
                problem: model.problem,
                isSending: model.busy == "details",
                identifier: "crewDay.details.send"
            ) { await model.run("details", CrewDayEndpoints.details(visit: visit.id, details.body)) }
        }
    }
}

private struct CrewDayAccessSheet: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel
    @State private var note: String

    init(visit: CrewDayVisitDTO, model: CrewDayVisitModel) {
        self.visit = visit
        self.model = model
        _note = State(initialValue: visit.access?.note ?? "")
    }

    var body: some View {
        let had = visit.access?.note?.isEmpty == false
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        CrewDaySheet(
            title: "Access instructions",
            holdsWork: note != visit.access?.note ?? "",
            isBusy: model.busy != nil,
            onClose: model.close
        ) {
            CrewDayTextBox(
                label: "Gate, pets, parking",
                text: $note,
                placeholder: "The side gate will be unlocked.",
                hint: "Only the people on the route see this, from the evening before. It's deleted when the work is done.",
                lines: 3...8,
                identifier: "crewDay.access.note"
            )
            CrewDayProblemNote(text: model.problem)
            PrimaryButton(
                title: words.isEmpty && had ? "Remove instructions" : "Save instructions",
                isLoading: model.busy == "access",
                isEnabled: !words.isEmpty || had
            ) {
                await model.run(
                    "access",
                    CrewDayEndpoints.access(visit: visit.id, note: words),
                    done: words.isEmpty ? "Removed." : "Saved for the crew."
                )
            }
            .accessibilityIdentifier("crewDay.access.save")
        }
    }
}

private struct CrewDayPickDateSheet: View {
    let visit: CrewDayVisitDTO
    let proposal: CrewDayDatesDTO
    let model: CrewDayVisitModel
    @State private var choice: String

    init(visit: CrewDayVisitDTO, proposal: CrewDayDatesDTO, model: CrewDayVisitModel) {
        self.visit = visit
        self.proposal = proposal
        self.model = model
        _choice = State(initialValue: proposal.dates.first?.date ?? "")
    }

    var body: some View {
        CrewDaySheet(
            title: "Pick a date",
            line: "Same \(CrewDayMoney.text(visit.agreement?.totalCents ?? 0)). Answer by \(proposal.deadlineText).",
            isBusy: model.busy != nil,
            onClose: model.close
        ) {
            VStack(spacing: Spacing.s2) {
                ForEach(proposal.dates) { day in
                    CrewDayChoice(title: day.dateText, detail: day.windowText, isOn: choice == day.date) { choice = day.date }
                }
            }
            CrewDayQuietButton(title: "None of these, cancel free", isBusy: model.busy == "cancel_dates") {
                model.step(for: "cancel_dates")?()
            }
        } dock: {
            // The sentence can be long: its button stays in sight.
            let terms = visit.yes?.newDate?[choice]
            CrewDayDateTerms(text: terms?.text ?? proposal.cardText, model: model) {
                PrimaryButton(title: "Book this date", isLoading: model.busy == "dates", isEnabled: !choice.isEmpty) {
                    await model.run(
                        "dates",
                        CrewDayEndpoints.newDate(visit: visit.id, .init(proposalId: proposal.id, choice: choice, yes: CrewDayYes(terms))),
                        done: "New date saved at the same price."
                    )
                }
                .accessibilityIdentifier("crewDay.dates.book")
            }
            if !model.otherDays.isEmpty {
                GhostButton(title: "See \(visit.day.crew?.name ?? "the crew")'s other days", isEnabled: model.isFree) {
                    model.close()
                    model.moving.led += 1
                }
                .accessibilityIdentifier("crewDay.dates.instead")
            }
        }
    }
}

private struct CrewDayReportSheet: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel
    @State private var kind: String
    @State private var note = ""
    @State private var tray: CrewDayPhotoTray

    init(visit: CrewDayVisitDTO, model: CrewDayVisitModel) {
        self.visit = visit
        self.model = model
        // A case one press opened has no kind of its own yet.
        _kind = State(initialValue: visit.problem.map { $0.status == "open" && (!$0.needsWords || visit.stop != nil) ? $0.kind : "" } ?? "")
        _tray = State(initialValue: CrewDayPhotoTray(place: .report(visitId: visit.id), most: 4))
    }

    /// The case has its words already: this adds to it.
    private var adds: Bool {
        visit.problem?.status == "open" && !isPaused
    }

    /// Nothing was paid, and nothing is paused yet.
    private var pauses: Bool {
        visit.status != "paid" && !isPaused
    }

    /// The crew stopped, so the case isn't the household's: it adds what it saw.
    private var isStopped: Bool {
        visit.stop != nil && visit.problem?.status == "open"
    }

    /// One press opened the case and paused the charge: what is wrong is still to say.
    private var isPaused: Bool {
        visit.problem?.needsWords == true && !isStopped
    }

    private var line: String {
        if isStopped { return "The crew and Pantopus support read it." }
        if visit.status == "paid" { return "Pantopus support takes it from here." }
        // Whether the charge is paused is the server's to say, on the page: a payment from before the report may be with the bank.
        let rest = "until your report is settled."
        if isPaused {
            return "We won't ask your card for anything more \(rest) Tell us what's wrong, so the crew and support can put it right."
        }
        let support = "Pantopus support looks into it. Only your home is paused."
        return adds
            ? "We won't ask your card for anything more \(rest) \(support)"
            : "Once you send this, we won't ask your card for anything more \(rest) \(support)"
    }

    private var words: String {
        note.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        CrewDaySheet(
            title: isStopped ? "Add a note or photo" : adds ? "Add to your report" : "What's wrong?",
            line: line,
            holdsWork: !words.isEmpty || !tray.isEmpty,
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: model.close
        ) {
            if !adds {
                VStack(spacing: Spacing.s2) {
                    ForEach(visit.problemKinds) { choice in
                        CrewDayChoice(title: choice.label, isOn: kind == choice.key) { kind = choice.key }
                    }
                }
            }
            CrewDayTextBox(
                label: "What happened?",
                text: $note,
                hint: "\(visit.day.crew?.name ?? "The crew") sees this too, so they can put it right.",
                limit: 1000,
                lines: 3...8,
                identifier: "crewDay.report.note"
            )
            CrewDayPhotoPicker(tray: tray)
            CrewDayProblemNote(text: model.problem)
            PrimaryButton(
                title: isStopped ? "Send it" : adds ? "Add to my report" : pauses ? "Report and pause the charge" : "Send my report",
                isLoading: model.busy == "report",
                isEnabled: !words.isEmpty && !kind.isEmpty && !tray.isBusy
            ) {
                await model.run("report", CrewDayEndpoints.problem(visit: visit.id, kind: kind, note: words, photoPaths: tray.paths))
            }
            .accessibilityIdentifier("crewDay.report.send")
        }
    }
}

private struct CrewDayLeaveSheet: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel
    /// Leaving, or taking none of the new dates.
    let leaves: Endpoint
    /// It asked about a reserved visit: while it closes over a canceled one it doesn't turn into the other question.
    @State private var wasReserved = false

    var body: some View {
        let reserved = visit.agreement != nil || wasReserved
        CrewDaySheet(
            title: reserved ? "Cancel your visit?" : "Close your request?",
            line: "\(visit.day.title), \(visit.visit.dateText)",
            closes: "Close",
            isBusy: model.busy != nil,
            onClose: model.close
        ) {
            CrewDayWords(text: reserved
                ? "Canceling is free. Your spot is released, any hold still on your card is let go, and nobody else's price changes."
                : "Closing it is free. You can ask again while booking is open.")
            CrewDayProblemNote(text: model.problem)
            PrimaryButton(title: reserved ? "Yes, cancel free" : "Yes, close it", isLoading: model.busy == "leave") {
                await model.run("leave", leaves)
            }
            .accessibilityIdentifier("crewDay.leave.yes")
            GhostButton(title: reserved ? "Keep my visit" : "Keep it open", isEnabled: model.busy == nil) { model.sheet = nil }
        }
        .onAppear { wasReserved = visit.agreement != nil }
    }
}

/// The visit in the system's own event editor. The person's own calendar: no private page is ever linked from it.
private struct CrewDayCalendarEditor: UIViewControllerRepresentable {
    let visit: CrewDayVisitDTO
    let onDone: () -> Void

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        event.title = visit.calendar?.title ?? visit.day.title
        event.location = visit.calendar?.location
        event.notes = visit.calendar?.notes
        event.startDate = StorefrontTime.date(visit.visit.startsAt) ?? Date()
        event.endDate = StorefrontTime.date(visit.visit.endsAt) ?? event.startDate.addingTimeInterval(7200)
        let editor = EKEventEditViewController()
        editor.eventStore = store
        editor.event = event
        editor.editViewDelegate = context.coordinator
        return editor
    }

    func updateUIViewController(_: EKEventEditViewController, context _: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onDone: onDone)
    }

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let onDone: () -> Void

        init(onDone: @escaping () -> Void) {
            self.onDone = onDone
        }

        func eventEditViewController(_: EKEventEditViewController, didCompleteWith _: EKEventEditViewAction) {
            onDone()
        }
    }
}
