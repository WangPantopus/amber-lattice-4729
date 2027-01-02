//
//  CrewDayStatementView.swift
//  Pantopus
//
//  "Statement": every dollar of one day, by home. The amounts come from the payments themselves; nothing is added up here.
//

import SwiftUI

struct CrewDayStatementView: View {
    let businessId: String
    let dayId: String
    let onBack: @MainActor () -> Void
    let open: CrewDayOpen
    @State private var phase = CrewDayPhase<CrewDayStatementDTO>.loading
    /// Counts the reads: only the last one's answer stands, so an older one never brings back what was refused since.
    @State private var turn = 0

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Statement", onBack: onBack, action: nil, scalesType: true)
            if let statement = phase.value {
                CrewDayColumns(onRefresh: load) { sections(statement) }
            } else {
                CrewDayPhaseNote(phase: phase, gone: "This statement isn't available") { await load() }
            }
        }
        .readsAgain(every: .seconds(60)) { await load() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.statement")
    }

    private func load() async {
        turn += 1
        let mine = turn
        do {
            let answer: CrewDayStatementAnswer = try await APIClient.shared.request(CrewDayCrewEndpoints.statement(day: dayId))
            guard mine == turn else { return }
            phase = .loaded(answer.statement)
        } catch is CancellationError {
            return
        } catch {
            guard mine == turn || CrewDayErrors.deniesAccess(error) else { return }
            phase = .after(error, showing: phase)
        }
    }

    // MARK: The sections

    @ViewBuilder
    private func sections(_ statement: CrewDayStatementDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            CrewDayHeading(text: statement.title)
            CrewDayWhen(text: statement.visitText)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .crewDaySection(.leading, 0)
        if statement.homes.isEmpty {
            CrewDayStateCard(tone: "neutral", title: "No homes to show for this day", words: "Once a home reserves, its amounts are here.")
                .crewDaySection(.leading, 1)
        } else {
            if let working = statement.working, working.all {
                unknown(working, statement).crewDaySection(.leading, 1)
            } else {
                sum(statement).crewDaySection(.leading, 1)
            }
            if let delayed = statement.delayed { waiting(delayed, statement).crewDaySection(.leading, 2) }
            if statement.working?.all != true { lines(statement).crewDaySection(.leading, 3) }
            CrewDayPanel(title: "By home", identifier: "crewDay.statement.homes") {
                ForEach(statement.homes) { home in
                    if home.id != statement.homes.first?.id { Divider().overlay(Theme.Color.appBorder) }
                    one(home, opens: statement.homesOpen != false)
                }
            }
            .crewDaySection(.trailing, 4)
            more.crewDaySection(.trailing, 5)
        }
    }

    private func lines(_ statement: CrewDayStatementDTO) -> some View {
        CrewDayPanel(title: "Every dollar", identifier: "crewDay.statement.lines") {
            CrewDayRows(rows: statement.lines.map {
                .init(label: $0.label, value: CrewDayMoney.text($0.amountCents), isStrong: $0.key == "net")
            })
            if let tax = statement.tax { CrewDayWords(text: tax.text, isQuiet: true) }
            if let open = statement.open { CrewDayWords(text: open.text, isQuiet: true) }
        }
    }

    /// Without one known share there is no sum: only what is open, in the server's words.
    private func unknown(_ working: CrewDayWorkingDTO, _ statement: CrewDayStatementDTO) -> some View {
        CrewDayPanel(identifier: "crewDay.statement.sum") {
            CrewDayWords(text: statement.state.title, isQuiet: true)
            CrewDayWords(text: statement.open?.text ?? working.text)
            if let note = statement.payoutNote, !note.isEmpty { CrewDayWords(text: note) }
        }
    }

    private func sum(_ statement: CrewDayStatementDTO) -> some View {
        CrewDayPanel(identifier: "crewDay.statement.sum") {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                CrewDayWords(text: statement.state.title, isQuiet: true)
                Text(CrewDayMoney.text(statement.state.amountCents))
                    .scaledFont(32, weight: .bold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                    .wholePrice()
                CrewDayWords(text: statement.state.text)
                if let note = statement.payoutNote, !note.isEmpty { CrewDayWords(text: note) }
            }
            .accessibilityElement(children: .combine)
        }
    }

    private func waiting(_ delayed: CrewDayStatementDTO.Delayed, _ statement: CrewDayStatementDTO) -> some View {
        CrewDayStateCard(tone: "warn", title: delayed.text, words: nil) {
            ForEach(statement.homes.filter { statement.homesOpen != false && delayed.homes.contains($0.id) }) { home in
                CrewDayIconButton(title: "Open \(home.label)", icon: .home) { openHome(home) }
            }
        }
    }

    private func one(_ home: CrewDayStatementDTO.Home, opens: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayBeside {
                if opens {
                    CrewDayQuietButton(title: home.label, fills: false) { openHome(home) }
                        .accessibilityHint("Opens this home")
                } else {
                    Text(home.label)
                        .scaledFont(14.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
                if let state = home.state {
                    CrewDayWords(text: state, isQuiet: true).frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            if let moved = home.movedText, !moved.isEmpty, moved != home.state {
                CrewDayWords(text: moved).accessibilityIdentifier("crewDay.statement.moved")
            }
            if let rows = Self.rows(home) { CrewDayRows(rows: rows) }
            // Its payout would only say the same once more.
            if !home.working { CrewDayWords(text: "Payout: \(home.payout.text)", isQuiet: true) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.statement.home")
    }

    /// Nil where there is no price yet, or the crew's share of it isn't known.
    private static func rows(_ home: CrewDayStatementDTO.Home) -> [CrewDayRows.Row]? {
        guard !home.working, let net = home.netCents, let paid = home.paidCents else { return nil }
        var rows: [CrewDayRows.Row] = [.init(label: home.counted ? "They paid" : "They pay", value: CrewDayMoney.text(paid))]
        if home.refundedCents != 0 { rows.append(.init(label: "Went back", value: CrewDayMoney.text(-home.refundedCents))) }
        if let fee = home.feeCents, fee != 0 { rows.append(.init(label: "Pantopus fee", value: CrewDayMoney.text(-fee))) }
        if let card = home.cardFeeCents, card != 0 { rows.append(.init(label: "Card fee", value: CrewDayMoney.text(-card))) }
        rows += CrewDayRows.Row.collectedTax(home.taxWithheldCents)
        let waits = ["paused", "disputed"].contains(home.payout.key)
        rows.append(.init(
            label: waits ? "Waits" : home.final ? "You get" : "You'd get",
            value: CrewDayMoney.text(net),
            isStrong: true,
            under: home.basisText
        ))
        return rows
    }

    private func openHome(_ home: CrewDayStatementDTO.Home) {
        open(.crewDay(.crewHome(homeId: home.id)))
    }

    private var more: some View {
        VStack(spacing: Spacing.s2) {
            CrewDayStatementCSV(endpoint: CrewDayCrewEndpoints.statementFile(day: dayId), onDenied: denied)
            CrewDayIconButton(title: "What's left after your costs", icon: .barChart3) {
                open(.crewDay(.results(businessId: businessId, dayId: dayId)))
            }
            .accessibilityIdentifier("crewDay.statement.results")
        }
    }

    private func denied() {
        // A read under way is older than this.
        turn += 1
        phase = .gone
    }
}

/// The same protected file and share sheet for a day or a month.
struct CrewDayStatementCSV: View {
    private struct File: Equatable {
        let url: URL
    }

    let endpoint: Endpoint
    let onDenied: @MainActor () -> Void
    var authorize: @MainActor () async throws -> Void = {}
    var check: @MainActor () throws -> Void = {}
    @State private var reader = CrewDayReports.shared.asked
    @State private var turn = 0
    @State private var visible = false
    @State private var isExporting = false
    @State private var isSharing = false
    /// The copy there is, as long as its share sheet is open.
    @State private var file: File?
    @State private var problem: String?

    var body: some View {
        VStack(spacing: Spacing.s2) {
            CrewDayProblemNote(text: problem)
            CrewDayIconButton(title: "Share as a spreadsheet", icon: .download, isBusy: isExporting) { Task { await export() } }
                .disabled(isExporting)
                .accessibilityIdentifier("crewDay.statement.csv")
                .systemShareSheet(isPresented: $isSharing) { [file?.url].compactMap { $0 } }
        }
        .onAppear { visible = true }
        // Shared or not: nothing of it stays behind once the sheet is closed.
        .onChange(of: isSharing) { _, isOpen in if !isOpen { discard() } }
        .onDisappear(perform: clear)
        .onChange(of: reader.isCurrentReader) { _, current in if !current { clear() } }
    }

    private func clear() {
        visible = false
        turn += 1
        isExporting = false
        isSharing = false
        discard()
    }

    /// The file is this phone's own while it is shared, and goes after. Whatever is left of it goes with the session or at the next
    /// launch, with the app's other private copies.
    private func export() async {
        guard !isExporting, visible, reader.isCurrentReader else { return }
        turn += 1
        let asked = turn
        isExporting = true
        problem = nil
        defer { if turn == asked { isExporting = false } }
        do {
            try check()
            try await authorize()
            guard turn == asked, visible, reader.isCurrentReader, !Task.isCancelled else { return }
            try check()
            let answer = try await APIClient.shared.requestDataResponse(endpoint)
            guard turn == asked, visible, reader.isCurrentReader, !Task.isCancelled else { return }
            try check()
            guard answer.response.mimeType == "text/csv", !answer.data.isEmpty else {
                problem = "Couldn't download the statement."
                return
            }
            let data = answer.data
            discard()
            let url = try HomeDocumentTemporaryFiles.makeDirectory().appendingPathComponent("crew-day-statement.csv")
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            file = File(url: url)
            isSharing = true
        } catch {
            guard turn == asked, visible, reader.isCurrentReader else { return }
            if CrewDayErrors.deniesAccess(error) { return onDenied() }
            if error is CancellationError { return }
            problem = MoneyErrorBody.message(for: error, fallback: "Couldn't download the statement.")
        }
    }

    private func discard() {
        if let file { try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent()) }
        file = nil
    }
}
