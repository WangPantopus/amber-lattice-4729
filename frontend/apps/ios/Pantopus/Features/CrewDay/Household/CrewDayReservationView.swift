//
//  CrewDayReservationView.swift
//  Pantopus
//
//  Reserving before a crew has said yes: this home picks one crew, or several that Pantopus may match it with, reads the exact
//  words, saves a card and is done. Nothing is held or charged here, and it never reads anything about another home.
//

import SwiftUI

struct CrewDayReservationView: View {
    @State private var model: CrewDayReservationModel
    @State private var pressed = false
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen
    private static let consent = "crewDay.reservation.consent"
    static let top = "crewDay.reservation.top"
    static let nothingHeld = "Reserving doesn't hold or charge anything yet."

    init(requestId: String, offerId: String?, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayReservationModel(requestId: requestId, offerId: offerId))
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: title, onBack: back, action: nil, scalesType: true)
            if let page = model.page {
                CrewDayColumns(onRefresh: model.load) { sections(page) }
                if model.mine == nil, model.canPick { dock }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "This isn't here any more") { await model.load() }
            }
        }
        .readsAgain(every: .seconds(30)) { if model.preview == nil { await model.load() } }
        .hidesTabBar(model.mine == nil && model.canPick)
        .crewDayShowsPartsAtTop(press: model.step.hashValue, missing: Self.top)
        .swipeBackDisabled(model.isSending || model.preview != nil || model.isBackToMine, onlyStepsBack: !model.isSending)
        .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in model.forget() }
        .crewDayToast($model.toast)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.reservation")
    }

    private var title: String {
        model.mine != nil ? "Your reservation" : model.preview != nil ? "Read this before you reserve" : "Reserve your visit"
    }

    /// Back leads to the step before, never out of the page with everything that was picked.
    private func back() {
        // The answer to a yes is read here, not guessed later.
        if model.isSending { return }
        if model.preview != nil {
            pressed = false
            model.backToPicking()
        } else if model.isBackToMine {
            model.stopChanging()
        } else {
            onBack()
        }
    }

    @ViewBuilder
    private func sections(_ page: CrewDayReservationPageDTO) -> some View {
        if let mine = model.mine {
            CrewDayReservationStands(mine: mine, model: model, onBack: onBack, open: open)
        } else if !model.canPick {
            CrewDayStateCard(tone: "neutral", title: "You can't reserve right now", words: page.why) { EmptyView() }
                .crewDaySection(.leading, 0)
        } else if let preview = model.preview {
            CrewDayReservationWords(preview: preview, isMissing: pressed && !model.hasAgreed, consentId: Self.consent, model: model)
        } else {
            CrewDayReservationPicking(page: page, model: model)
        }
    }

    private var dock: some View {
        CrewDayDock {
            let isUnticked = pressed && !model.hasAgreed && model.preview != nil && model.unsure == nil && model.problem == nil
            CrewDayProblemNote(text: isUnticked ? "Tick this first, so that we know you read it." : model.problem)
            if let words = model.card.walletNote { CrewDayWords(text: words, isQuiet: true) }
            if model.unsure != nil {
                // Nothing is sent a second time before the first one's end is known.
                PrimaryButton(title: "Check again", isLoading: model.busy == "check") { await model.checkAgain() }
                    .accessibilityIdentifier("crewDay.reservation.check")
            } else if model.preview?.isExact == false {
                // Nothing to agree to: the way on is back.
                EmptyView()
            } else if model.preview != nil {
                Agree(missing: model.hasAgreed ? nil : Self.consent, isWorking: model.busy == "reserve" || model.card.isWorking) {
                    pressed = true
                    if model.hasAgreed { await model.agree() }
                }
            } else {
                PrimaryButton(title: "Next: read and agree", isLoading: model.busy == "preview", isEnabled: !model.picks.isEmpty) {
                    pressed = false
                    await model.showWords()
                }
                .accessibilityIdentifier("crewDay.reservation.words")
            }
            if model.preview?.isExact == true, model.unsure == nil {
                Text("You can leave free until the crew starts the work.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity)
            }
        }
    }

    /// Says yes, or shows the tick that is missing.
    private struct Agree: View {
        let missing: String?
        let isWorking: Bool
        let perform: @MainActor () async -> Void
        @Environment(\.crewDayShowAtTop) private var showAtTop

        var body: some View {
            PrimaryButton(title: "Reserve", isLoading: isWorking) {
                await perform()
                if let missing { showAtTop(missing) }
            }
            .accessibilityIdentifier("crewDay.reservation.agree")
        }
    }
}

extension View {
    /// Where a step of a reservation starts, with the page's own margin over it.
    func crewDayStepStarts() -> some View {
        padding(.top, Spacing.s4).id(CrewDayReservationView.top).padding(.top, -Spacing.s4)
    }
}

/// The words, whole, as they are kept with the visit.
private struct CrewDayReservationWords: View {
    let preview: CrewDayReservationPreviewDTO
    let isMissing: Bool
    let consentId: String
    @Bindable var model: CrewDayReservationModel

    private var consent: String {
        let days = preview.alternatives.count
        return days > 1 ? "I agree to this for each of these \(days) days." : "I agree to this."
    }

    /// A match may also be a day that is open already, so no crew's yes comes in between.
    private var permission: String {
        preview.alternatives.count > 1
            ? "As soon as one of these days has a place for you, the visit is yours. We don't ask you again."
            : "When the crew says yes, the visit is yours. We don't ask you again."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayWords(text: CrewDayReservationView.nothingHeld)
            CrewDayWords(text: permission)
            if let home = model.homeLabel, !home.isEmpty { CrewDayWords(text: "It is for \(home).") }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .crewDayStepStarts()
        .crewDaySection(.leading, 0)
        ForEach(Array(preview.alternatives.enumerated()), id: \.element.id) { index, one in
            CrewDayPanel {
                CrewDayHeading(text: one.crewName)
                if one.isFirst { CrewDayChip(text: "My first choice", tone: "info") }
                CrewDayWhen(text: one.whenText)
                CrewDayRows(rows: rows(one))
                if one.isExact { CrewDayWords(text: one.consentText) } else { CrewDayTotalUnknown() }
                if let rain = one.rainText, !rain.isEmpty { CrewDayWords(text: rain, isQuiet: true) }
            }
            .crewDaySection(.leading, 1 + index)
        }
        if preview.isExact { agreement }
    }

    @ViewBuilder private var agreement: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayWords(text: preview.consentText)
            CrewDayChoice(title: consent, isBox: true, isMissing: isMissing, isOn: model.hasAgreed) { model.hasAgreed.toggle() }
                .accessibilityIdentifier(consentId)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .id(consentId)
        .crewDaySection(.trailing, 10)
        CrewDayPanel(title: "Your card", identifier: "crewDay.reservation.card") {
            // The card it has is saved already.
            CrewDayWords(
                text: (model.keptCard == nil || model.wantsOtherCard ? "We save it now. " : "")
                    + "Nothing is held until 24 to 48 hours before your visit.",
                isQuiet: true
            )
            if let kept = model.keptCard {
                CrewDayChoice(title: "Use \(kept)", isOn: !model.wantsOtherCard) { model.wantsOtherCard = false }
                CrewDayChoice(title: "Use another card", isOn: model.wantsOtherCard) { model.wantsOtherCard = true }
            }
        }
        .crewDaySection(.trailing, 11)
    }

    /// The work, and its total where it is more than one line.
    private func rows(_ one: CrewDayReservationPreviewDTO.Alternative) -> [CrewDayRows.Row] {
        if one.addsTax { return CrewDayPriceRows.onTop(one, work: one.lines.map(\.label)) }
        let parts: [CrewDayRows.Row] = one.lines.count > 1
            ? one.lines.map { .init(label: $0.label, value: CrewDayMoney.text($0.priceCents)) } : []
        let name = one.lines.count == 1 ? one.lines[0].label : "Total"
        return parts + [.init(label: name, value: CrewDayMoney.text(one.priceCents), under: "Including tax")]
    }
}

/// Where a reservation stands, in the server's words, and leaving it.
private struct CrewDayReservationStands: View {
    let mine: CrewDayReservationDTO
    let model: CrewDayReservationModel
    let onBack: @MainActor () -> Void
    let open: CrewDayOpen
    @State private var asksToLeave = false

    private var tone: String {
        if let tone = mine.tone, mine.status != "ended" { return tone }
        return switch mine.status {
        case "visit": "good"
        case "ended": "neutral"
        default: "info"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let last = mine.lastText, !last.isEmpty { CrewDayQuietLine(icon: .info, text: last) }
            CrewDayStateCard(tone: tone, title: mine.title, words: mine.text, deadline: mine.answerByText) { EmptyView() }
            CrewDayProblemNote(text: model.problem)
            if let visit = mine.bookingId {
                PrimaryButton(title: "Open my visit") { open(.crewDay(.visit(id: visit))) }
                    .accessibilityIdentifier("crewDay.reservation.visit")
            } else if mine.status == "ended" {
                PrimaryButton(title: "Back to my street") { onBack() }.accessibilityIdentifier("crewDay.reservation.back")
            }
        }
        .crewDayStepStarts()
        .crewDaySection(.leading, 0)
        if !mine.alternatives.isEmpty {
            CrewDayPanel(title: "What you agreed to", identifier: "crewDay.reservation.alternatives") {
                ForEach(Array(mine.alternatives.enumerated()), id: \.element.id) { index, one in
                    if index > 0 { Divider() }
                    alternative(one)
                }
            }
            .crewDaySection(.leading, 1)
        }
        if mine.card != nil || mine.endsText != nil || mine.can?.leave == true {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let card = mine.card { CrewDayQuietLine(icon: .creditCard, text: "Card: \(card.label).") }
                if let ends = mine.endsText { CrewDayQuietLine(icon: .clock, text: ends) }
                if mine.can?.change == true, !mine.alternatives.isEmpty {
                    CrewDayIconButton(
                        title: mine.can?.renew == true ? "Keep or change my reservation" : "Change my reservation",
                        icon: .pencil
                    ) { model.change() }
                        .accessibilityIdentifier("crewDay.reservation.change")
                }
                if mine.can?.leave == true { leave }
            }
            .crewDaySection(.trailing, 2)
        }
    }

    private func alternative(_ one: CrewDayReservationDTO.Alternative) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(one.crewName).scaledFont(15.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
            CrewDayWhen(text: one.whenText, isOff: one.state == "over")
            if !one.addsTax {
                CrewDayRows(rows: [.init(label: one.workText, value: CrewDayMoney.text(one.priceCents), under: "Including tax")])
            } else if one.isExact {
                CrewDayRows(rows: CrewDayPriceRows.onTop(one, work: [one.workText]))
            } else {
                CrewDayWords(text: one.workText)
            }
            if one.isFirst { CrewDayWords(text: "My first choice", isQuiet: true) }
            if let state = one.stateText { CrewDayChip(text: state, tone: one.state == "chosen" ? "info" : "neutral") }
            if let words = one.consentText, !words.isEmpty { agreed(words, to: one) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    private func agreed(_ words: String, to one: CrewDayReservationDTO.Alternative) -> some View {
        DisclosureGroup("The work and the words you agreed to") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                CrewDayWords(text: words)
                if let rain = one.rainText, !rain.isEmpty { CrewDayWords(text: rain, isQuiet: true) }
            }
            .padding(.top, Spacing.s2)
        }
        .scaledFont(14)
        .tint(Theme.Color.appTextSecondary)
        .foregroundStyle(Theme.Color.appText)
        .accessibilityHint("\(one.crewName), \(one.whenText)")
        .accessibilityIdentifier("crewDay.reservation.agreed")
    }

    private var leave: some View {
        CrewDayQuietButton(title: "Leave", isBusy: model.busy == "leave") { asksToLeave = true }
            .confirmationDialog("Leave your reservation?", isPresented: $asksToLeave, titleVisibility: .visible) {
                Button("Yes, leave", role: .destructive) { Task { await model.leave() } }
                Button("Stay", role: .cancel) {}
            } message: {
                Text(mine.leaveText ?? "Leaving is free.")
            }
            .accessibilityIdentifier("crewDay.reservation.leave")
    }
}
