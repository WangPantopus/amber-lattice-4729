//
//  BusinessStatementViewModel.swift
//  Pantopus
//
//  The monthly statement (board M2): `GET …/statement?month=YYYY-MM`, a
//  month switcher that stops at this month, and the month as a CSV
//  (`GET …/statement.csv`) handed to the share sheet. Every figure is the
//  server's; it checks that the month adds up before it answers.
//

import Foundation
import Observation

public enum BusinessStatementState: Sendable, Equatable {
    case loading
    case loaded(BusinessStatementDTO)
    case error(message: String)
}

/// The comparison of a month that is over. Asked for with a button, never on its own: the first answer is the only one
/// the month can have.
public enum BusinessClosedMonthState: Sendable, Equatable {
    case notAsked
    case loading
    case loaded(BusinessClosedMonthDTO)
    case error(message: String)
}

@Observable
@MainActor
public final class BusinessStatementViewModel {
    public private(set) var state: BusinessStatementState = .loading
    /// `YYYY-MM` on screen.
    public private(set) var month: String
    public let thisMonth: String
    public private(set) var isExporting = false
    public private(set) var exportError: String?
    /// The comparison of the month on screen.
    public private(set) var closedMonth: BusinessClosedMonthState = .notAsked

    public let businessId: String
    private let api: APIClient
    private var readSequence = 0
    private var comparisonSequence = 0

    public convenience init(businessId: String) {
        self.init(businessId: businessId, api: .shared)
    }

    init(businessId: String, api: APIClient, now: Date = Date()) {
        self.businessId = businessId
        self.api = api
        thisMonth = BusinessMoneyFormat.currentMonth(now: now)
        month = thisMonth
    }

    public var canGoForward: Bool {
        month < thisMonth
    }

    public var statement: BusinessStatementDTO? {
        if case let .loaded(statement) = state { return statement }
        return nil
    }

    public func load() async {
        // Another month, or the page opened again: nothing was asked of it yet.
        comparisonSequence += 1
        closedMonth = .notAsked
        state = .loading
        await fetch()
    }

    public func refresh() async {
        await fetch()
    }

    public func showPreviousMonth() async {
        month = BusinessMoneyFormat.shiftMonth(month, by: -1)
        await load()
    }

    public func showNextMonth() async {
        guard canGoForward else { return }
        month = BusinessMoneyFormat.shiftMonth(month, by: 1)
        await load()
    }

    private func fetch() async {
        readSequence += 1
        let sequence = readSequence
        let asked = month
        do {
            let statement: BusinessStatementDTO = try await api.request(
                BusinessMoneyEndpoints.statement(businessId: businessId, month: asked)
            )
            guard sequence == readSequence else { return }
            state = .loaded(statement)
        } catch {
            guard sequence == readSequence else { return }
            state = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load the statement."))
        }
    }

    /// The month on screen by product and location, once its button is pressed.
    public func showComparison() async {
        guard closedMonth != .loading, let asked = statement?.month else { return }
        comparisonSequence += 1
        let sequence = comparisonSequence
        closedMonth = .loading
        do {
            let answer: BusinessClosedMonthDTO = try await api.request(
                BusinessMoneyEndpoints.closedMonth(businessId: businessId, month: asked)
            )
            guard sequence == comparisonSequence else { return }
            closedMonth = .loaded(answer)
        } catch {
            guard sequence == comparisonSequence else { return }
            closedMonth = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load the comparison."))
        }
    }

    /// Downloads the month's CSV into a private temporary file for the share
    /// sheet. Nil (with `exportError`) when the download failed.
    public func exportCSV() async -> URL? {
        guard !isExporting else { return nil }
        isExporting = true
        exportError = nil
        defer { isExporting = false }
        let asked = month
        do {
            let data = try await api.requestData(BusinessMoneyEndpoints.statementCSV(businessId: businessId, month: asked))
            // The month's money belongs to this account: this folder also goes at sign-out and at the next launch.
            let file = try HomeDocumentTemporaryFiles.makeDirectory().appendingPathComponent("pantopus-statement-\(asked).csv")
            try data.write(to: file, options: [.atomic, .completeFileProtection])
            return file
        } catch {
            exportError = MoneyErrorBody.message(for: error, fallback: "Couldn't download the statement.")
            return nil
        }
    }

    /// The share sheet closed: the file goes.
    public func discardExport(_ url: URL) {
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }
}
