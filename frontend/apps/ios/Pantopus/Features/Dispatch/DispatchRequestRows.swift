//
//  DispatchRequestRows.swift
//  Pantopus
//
//  The person's "What do you need?" requests in Orders & receipts (Track A Sub-Wave 2A, spec §4 2A step 6): one
//  section over the orders, from `GET /api/dispatch/mine`, only while `real_world_dispatch` is on for them and only
//  when there is something to list (never an empty section, D2-INV-4). Each row opens the request, where its quotes
//  sit side by side. A row says only what arrived: never how many were asked or who passed.
//

import Foundation

extension DispatchDTO {
    /// What a request waits for its person to do.
    enum Waits {
        /// Quotes to compare.
        case quotes
        /// A payment or a booking to finish, changed terms to approve, or work marked done to confirm.
        case answer
    }

    /// Nil while the request goes on by itself (still asking, scheduled, being done).
    var waits: Waits? {
        if pendingApproval != nil || actions.pay { return .answer }
        if actions.approve, !openQuotes.isEmpty { return .quotes }
        return ["changed", "reported_done"].contains(status) ? .answer : nil
    }
}

@MainActor
enum DispatchRequestRows {
    /// The requests for one of the hub's filters: none while the switch is off or the server has no such route, nil when
    /// they couldn't be read.
    static func load(filter: String, api: APIClient) async -> [DispatchDTO]? {
        guard DispatchFlags.shared.isOn, filter != "receipts" else { return [] }
        let status = filter == "past" ? "closed" : "active"
        do {
            let page: DispatchPage = try await api.request(DispatchEndpoints.mine(status: status))
            return page.dispatches.filter { matches($0, filter: filter) }
        } catch {
            let isOff = DispatchFailure.isOff(error)
            if isOff { DispatchFlags.shared.noteOff() }
            return isOff || ActiveNowStore.isRefusal(error) ? [] : nil
        }
    }

    private static func matches(_ dispatch: DispatchDTO, filter: String) -> Bool {
        switch filter {
        case "action_needed":
            dispatch.actions.approve || dispatch.actions.confirm || dispatch.waits != nil
        case "upcoming":
            ["scheduled", "changed", "in_motion"].contains(dispatch.status ?? "")
        default:
            true
        }
    }

    /// The section, or nil when there is nothing to list.
    static func section(_ requests: [DispatchDTO], style: SectionStyle = .flat) -> RowSection? {
        guard !requests.isEmpty else { return nil }
        return RowSection(id: "dispatch", header: "Your requests", rows: requests.map(row), style: style)
    }

    static func rowID(_ dispatch: DispatchDTO) -> String {
        "customerHub.dispatch.\(dispatch.id)"
    }

    private static func row(_ dispatch: DispatchDTO) -> RowModel {
        let status = dispatch.status ?? ""
        let words = DispatchStatusLook.words(status, role: dispatch.role, routeMode: dispatch.routeMode)
        let quotes = dispatch.openQuotes.count
        let compare = quotes == 1 ? "1 quote to compare" : "\(quotes) quotes to compare"
        let detail = quotes > 0 && dispatch.actions.approve ? compare : dispatch.statusText
        let id = dispatch.id
        return RowModel(
            id: rowID(dispatch),
            title: dispatch.title,
            subtitle: [dispatch.fulfiller?.shownName, dispatch.areaLabel].compactMap { $0 }.joined(separator: " \u{00B7} "),
            template: .fileChevron,
            leading: .typeIcon(DispatchStatusLook.icon(status), background: Theme.Color.primary50, foreground: Theme.Color.primary600),
            trailing: .amountWithChip(amount: dispatch.priceText ?? "", chipText: words, chipVariant: DispatchStatusLook.variant(status)),
            onTap: { Task { @MainActor in DeepLinkRouter.shared.handle(path: "/app/dispatch/\(id)") } },
            body: detail
        )
    }
}
