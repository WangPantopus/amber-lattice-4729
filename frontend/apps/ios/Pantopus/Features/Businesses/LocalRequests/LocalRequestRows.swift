//
//  LocalRequestRows.swift
//  Pantopus
//
//  "Local requests" in a business's Quotes, over its quotes while Pending or All is picked: the new public tasks that fit
//  what it chose, and the way to choose. Only while `business_task_leads` is on for the person, and only for whoever may
//  send its quotes. A row shows the area and about how far, never a street or a name. Mirrors Android `LocalRequestRows`.
//

import Foundation

@MainActor
enum LocalRequestRows {
    enum Answer {
        /// The switch is off for the person, or they may not send quotes here.
        case none
        case list(LocalRequestListDTO)
        case failed
    }

    static let sectionId = "localRequests"

    static func load(businessId: String, filter: String?, api: APIClient) async -> Answer {
        guard filter == nil || filter == "sent" else { return .none }
        await LocalRequestFlags.shared.refresh()
        guard LocalRequestFlags.shared.isOn else { return .none }
        do {
            return try await .list(api.request(LocalRequestEndpoints.open(businessId: businessId)))
        } catch {
            switch error as? APIError {
            case .notFound?, .forbidden?: return .none
            default: return .failed
            }
        }
    }

    /// What each row opens, by its id.
    static func requests(in answer: Answer) -> [String: LocalRequestDTO] {
        guard case let .list(list) = answer else { return [:] }
        return Dictionary(uniqueKeysWithValues: list.leads.map { (rowId($0), $0) })
    }

    static func section(
        _ answer: Answer,
        onOpen: @escaping @MainActor @Sendable (LocalRequestDTO) -> Void,
        onSettings: @escaping @MainActor @Sendable () -> Void,
        onRetry: @escaping @MainActor @Sendable () -> Void
    ) -> RowSection? {
        switch answer {
        case .none: nil
        case .failed:
            RowSection(id: sectionId, header: "Local requests", rows: [
                plain(title: "We couldn\u{2019}t check your local requests.", line: "Try again", onTap: onRetry)
            ])
        case let .list(list):
            RowSection(
                id: sectionId,
                header: "Local requests",
                rows: list.leads.map { row($0, onOpen: onOpen) }
                    + [plain(title: list.on ? "Settings" : "Set up", line: standing(list), onTap: onSettings)],
                count: list.leads.isEmpty ? nil : list.leads.count
            )
        }
    }

    private static func standing(_ list: LocalRequestListDTO) -> String {
        if !list.on { return "Choose kinds of work to see new local tasks here." }
        if list.paused { return "Paused\(list.pausedUntilText.map { " until \($0)" } ?? ""). No new ones are shown." }
        return list.leads.isEmpty
            ? "None right now. New tasks that fit your work show here."
            : "New tasks that fit your work. You see the area, not the address."
    }

    private static func rowId(_ lead: LocalRequestDTO) -> String {
        "businessQuotes.localRequest.\(lead.id)"
    }

    private static func row(_ lead: LocalRequestDTO, onOpen: @escaping @MainActor @Sendable (LocalRequestDTO) -> Void) -> RowModel {
        RowModel(
            id: rowId(lead),
            title: lead.title,
            subtitle: lead.facts,
            template: .fileChevron,
            leading: .typeIcon(.mapPin, background: Theme.Color.businessBg, foreground: Theme.Color.business),
            trailing: .chevron,
            onTap: { Task { @MainActor in onOpen(lead) } },
            body: lead.description
        )
    }

    private static func plain(title: String, line: String, onTap: @escaping @MainActor @Sendable () -> Void) -> RowModel {
        RowModel(
            id: "businessQuotes.localRequests.settings",
            title: title,
            subtitle: line,
            template: .fileChevron,
            leading: .typeIcon(.slidersHorizontal, background: Theme.Color.appSurfaceSunken, foreground: Theme.Color.appTextSecondary),
            trailing: .chevron,
            onTap: { Task { @MainActor in onTap() } }
        )
    }
}

extension LocalRequestDTO {
    /// "Lawn & landscaping · about 3 mi · Sat, Jan 16 · $95".
    var facts: String {
        [kindLabel, distanceText, whenText, priceText].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }
}
