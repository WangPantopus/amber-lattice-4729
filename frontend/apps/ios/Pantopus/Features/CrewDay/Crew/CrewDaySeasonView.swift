//
//  CrewDaySeasonView.swift
//  Pantopus
//

import SwiftUI

extension CrewDaySeasonEntry {
    @ViewBuilder
    func button(_ businessId: String, open: @escaping CrewDayOpen) -> some View {
        if allowed {
            CrewDayIconButton(title: "Season plan", icon: .fileText) { open(.crewDay(.season(businessId: businessId))) }
                .accessibilityIdentifier("crewDay.season.enter")
                .crewDaySection(.trailing, 6)
        }
    }
}

struct CrewDaySeasonView: View {
    @State private var model: CrewDaySeasonModel
    @Environment(\.scenePhase) private var scene
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen

    init(businessId: String, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDaySeasonModel(businessId: businessId))
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Season plan", onBack: onBack, action: nil, scalesType: true)
            if model.current, let page = model.phase.value {
                CrewDayColumns(onRefresh: model.load) { sections(page) }
                    .disabled(model.busy)
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "This plan isn't available") { await model.load() }
            }
        }
        .readsAgain(every: .seconds(60)) { await model.load() }
        .sheet(item: $model.review) { choice in
            CrewDaySeasonSheet(model: model, choice: choice)
        }
        .onChange(of: model.current) { _, current in if !current { model.clear() } }
        .onChange(of: scene) { _, state in if state == .background { model.clear() } }
        .onDisappear { model.clear() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.season")
    }

    @ViewBuilder
    private func sections(_ page: CrewDaySeasonPlanDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayProblemNote(text: model.problem)
            if let text = page.text { CrewDayWords(text: text) }
            CrewDayWords(text: page.neverSold, isQuiet: true)
        }
        .crewDaySection(.leading, 0)

        ForEach(Array(page.plans.enumerated()), id: \.offset) { _, plan in
            CrewDayPanel(title: plan.label ?? "Your plan") {
                CrewDayWords(text: plan.priceLine)
                CrewDayWords(text: plan.text)
                if page.question(plan) != nil {
                    GhostButton(title: plan.actionLabel) { model.ask(plan) }
                        .accessibilityIdentifier("crewDay.season.change")
                }
            }
            .crewDaySection(.leading, 1)
        }
        compare(page.compare).crewDaySection(.leading, 2)
        credits(page).crewDaySection(.trailing, 3)
        if !page.cycles.isEmpty { statements(page).crewDaySection(.trailing, 4) }
    }

    private func compare(_ comparison: CrewDaySeasonPlanDTO.Comparison) -> some View {
        CrewDayPanel(title: "Compare your options", identifier: "crewDay.season.compare") {
            CrewDayWords(text: comparison.text)
            if let quiet = comparison.quietText { CrewDayWords(text: quiet, isQuiet: true) }
            ForEach(Array(comparison.options.enumerated()), id: \.offset) { _, option in
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    CrewDayWords(text: option.label, isQuiet: !option.enough)
                    if let text = option.text { CrewDayWords(text: text, isQuiet: !option.enough) }
                }
            }
            if let left = comparison.leftOut { CrewDayWords(text: left, isQuiet: true) }
        }
    }

    private func credits(_ page: CrewDaySeasonPlanDTO) -> some View {
        CrewDayPanel(title: "Credits for homes", identifier: "crewDay.season.credits") {
            CrewDayWords(text: page.credits.text)
            ForEach(Array(page.credits.cycles.enumerated()), id: \.offset) { _, credit in
                if let binding = page.paidMonth(credit) {
                    CrewDayWords(text: [binding.plan.label, binding.month.label].compactMap { $0 }.joined(separator: " · "))
                }
                if let text = credit.text { CrewDayWords(text: text) }
                ForEach(Array(credit.days.enumerated()), id: \.offset) { _, day in
                    let label = [day.title, day.dateText].compactMap { $0 }.joined(separator: " · ")
                    CrewDayLabelled(label: label, text: "\(day.homes) homes, \(day.taken) taken, \(day.used) used")
                }
                ForEach(page.candidates(model.days, for: credit)) { day in
                    CrewDayIconButton(title: "Set credits for \(day.title) · \(day.dateText)", icon: .calendar) {
                        Task { await model.choose(day, in: credit) }
                    }
                    .accessibilityIdentifier("crewDay.season.chooseDay")
                }
            }
        }
    }

    private func statements(_ page: CrewDaySeasonPlanDTO) -> some View {
        CrewDayPanel(title: "Monthly statements") {
            if let text = page.cyclesText { CrewDayWords(text: text) }
            ForEach(Array(page.cycles.enumerated()), id: \.offset) { _, month in
                let location = page.plans.first { $0.locationId == month.locationId }?.label
                let name = [location, month.tierText, CrewDayMoney.text(month.priceCents)].compactMap { $0 }.joined(separator: " · ")
                CrewDayWords(text: name)
                if month.refundedCents > 0 { CrewDayWords(text: "\(CrewDayMoney.text(month.refundedCents)) refunded") }
                if UUID(uuidString: month.id) != nil, page.cycles.filter({ $0.id == month.id }).count == 1 {
                    CrewDayIconButton(title: month.label, icon: .fileText) {
                        guard model.leaveForStatement(month) else { return }
                        open(.crewDay(.seasonMonth(businessId: model.routes.businessId, monthId: month.id)))
                    }
                    .accessibilityIdentifier("crewDay.season.month")
                }
            }
        }
    }
}

private extension CrewDaySeasonPlanDTO.Plan {
    var priceLine: String {
        [tierText, "\(CrewDayMoney.text(priceCents)) a month"].compactMap { $0 }.joined(separator: " · ")
    }

    var actionLabel: String {
        status == "active" ? "Pause plan" : "Start again"
    }
}

private struct CrewDaySeasonSheet: View {
    let model: CrewDaySeasonModel
    let choice: CrewDaySeasonReview
    @State private var typed = ""

    private func close() {
        model.review = nil
    }

    private var homes: Int? {
        guard !typed.isEmpty, typed.utf8.allSatisfy({ (48...57).contains($0) }),
              let value = Int(typed), (0...100).contains(value) else { return nil }
        return value
    }

    private var canSave: Bool {
        guard let allocation = choice.allocation else { return true }
        return homes != nil && homes != allocation.current
    }

    var body: some View {
        let title = choice.allocation == nil ? choice.plan.actionLabel : "Set credits"
        CrewDaySheet(title: title, isBusy: model.busy, onClose: close) {
            if let name = choice.plan.label { CrewDayWords(text: name) }
            CrewDayWords(text: choice.plan.priceLine)
            CrewDayWords(text: choice.text)
            if let allocation = choice.allocation {
                CrewDayWords(text: allocation.month.label)
                CrewDayWords(text: "\(allocation.day.title) · \(allocation.day.dateText)")
                CrewDayTextBox(
                    label: "Homes with a credit",
                    text: $typed,
                    placeholder: String(allocation.current),
                    hint: "Currently \(allocation.current). Enter the new total from 0 to 100. Enter 0 to remove available credits.",
                    keyboard: .numberPad,
                    identifier: "crewDay.season.homes"
                )
            }
        } dock: {
            PrimaryButton(title: title, isLoading: model.busy, isEnabled: canSave && !model.busy) {
                await model.save(choice, homes: homes)
            }
            .accessibilityIdentifier("crewDay.season.confirm")
        }
    }
}

struct CrewDayMonthView: View {
    let businessId: String
    let monthId: String
    let onBack: @MainActor () -> Void
    @State private var phase = CrewDayPhase<CrewDayMonthDTO>.loading
    @State private var reader = CrewDayReports.shared.asked
    @State private var turn = 0
    @Environment(\.scenePhase) private var scene

    private var routes: CrewDaySeasonEndpoints {
        CrewDaySeasonEndpoints(businessId: businessId)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Monthly statement", onBack: onBack, action: nil, scalesType: true)
            if reader.isCurrentReader, let statement = phase.value {
                CrewDayColumns(onRefresh: read) { sections(statement) }
            } else {
                CrewDayPhaseNote(phase: phase, gone: "This month's statement isn't available") { await read() }
            }
        }
        .readsAgain(every: .seconds(60)) { await read() }
        .onChange(of: reader.isCurrentReader) { _, current in if !current { denied() } }
        .onChange(of: scene) { _, state in if state == .background { clear() } }
        .onDisappear(perform: clear)
        .accessibilityIdentifier("crewDay.season.statement")
    }

    private func denied() {
        turn += 1
        phase = .gone
    }

    private func clear() {
        turn += 1
        phase = .loading
    }

    private func fetch() async throws -> CrewDayMonthDTO {
        let answer: CrewDayMonthAnswer = try await APIClient.shared.request(
            routes.statement(month: monthId), expectedSessionGeneration: reader.session
        )
        return answer.statement
    }

    private func read() async {
        guard reader.isCurrentReader, UUID(uuidString: monthId) != nil else { return denied() }
        turn += 1
        let asked = turn
        do {
            let statement = try await fetch()
            guard !Task.isCancelled, turn == asked, reader.isCurrentReader else { return }
            guard statement.id == monthId else { return denied() }
            phase = .loaded(statement)
        } catch {
            guard turn == asked, reader.isCurrentReader else { return }
            if CrewDayErrors.deniesAccess(error) { return denied() }
            phase = .after(error, showing: .loading)
        }
    }

    /// The file has no month identifier. Recheck the private statement before requesting its CSV.
    private func spreadsheet(_ statement: CrewDayMonthDTO) -> some View {
        let asked = turn
        let check: @MainActor @Sendable () throws -> Void = {
            guard !Task.isCancelled, reader.isCurrentReader, turn == asked, statement.id == monthId,
                  phase.value == statement else { throw CancellationError() }
        }
        return CrewDayStatementCSV(
            endpoint: routes.statement(month: monthId, file: true, dispatchGuard: check),
            onDenied: denied,
            authorize: {
                let latest = try await fetch()
                guard latest.id == monthId else { throw APIError.notFound }
                try check()
                if latest != statement {
                    phase = .loaded(latest)
                    throw CancellationError()
                }
            },
            check: check
        )
    }

    @ViewBuilder
    private func sections(_ statement: CrewDayMonthDTO) -> some View {
        CrewDayPanel(title: statement.label) {
            CrewDayWords(text: statement.netText)
            CrewDayWords(text: statement.text, isQuiet: true)
            CrewDayRows(rows: statement.lines.map {
                .init(label: $0.label, value: CrewDayMoney.text($0.amountCents), isStrong: $0.key == "net")
            })
            if let terms = statement.credits { CrewDayWords(text: terms.text) }
            spreadsheet(statement)
        }
        .crewDaySection(.leading, 0)
        CrewDayPanel(title: "Entries") {
            if let words = statement.daysText { CrewDayWords(text: words) }
            CrewDayRows(rows: statement.entries.map { item in
                let note = [item.dateText, item.dayTitle, item.home].compactMap { $0 }.joined(separator: " · ")
                return .init(label: item.label, value: CrewDayMoney.text(item.amountCents), under: note)
            })
        }
        .crewDaySection(.trailing, 1)
    }
}
