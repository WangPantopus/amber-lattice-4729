//
//  DispatchInviteRows.swift
//  Pantopus
//
//  A business's private quote requests and its jobs from them, in its existing Quotes tab (Track A Sub-Wave 2A,
//  spec §4 2A steps 4–5): "Quote requests" (`GET /api/dispatch/invites/mine`, waiting for a quote or quoted) over the
//  quotes while Pending or All is picked, and "Jobs" (`GET /api/dispatch/jobs/mine`) while Accepted or All is. Only
//  while `real_world_dispatch` is on for the person, and only when there is something to list. A request shows the
//  area and roughly how far, never a street or a name. Each row opens the request, acting as the business.
//

import Foundation

@MainActor
enum DispatchInviteRows {
    struct Lists {
        var invites: [DispatchInviteDTO] = []
        var jobs: [DispatchDTO] = []
    }

    static func load(businessId: String, filter: String?, api: APIClient) async -> Lists {
        guard DispatchFlags.shared.isOn else { return Lists() }
        let wantsInvites = filter == nil || filter == "sent"
        let wantsJobs = filter == nil || filter == "accepted"
        async let invites = wantsInvites ? read(DispatchEndpoints.invites(businessId: businessId), api: api) : nil
        async let jobs = wantsJobs ? readJobs(DispatchEndpoints.jobs(businessId: businessId), api: api) : nil
        return await Lists(invites: invites?.invites ?? [], jobs: jobs?.dispatches ?? [])
    }

    private static func read(_ endpoint: Endpoint, api: APIClient) async -> DispatchInvitesPage? {
        do {
            return try await api.request(endpoint)
        } catch {
            if DispatchFailure.isOff(error) { DispatchFlags.shared.noteOff() }
            return nil
        }
    }

    private static func readJobs(_ endpoint: Endpoint, api: APIClient) async -> DispatchPage? {
        try? await api.request(endpoint)
    }

    /// The sections to put over the quotes; empty when there is nothing to list.
    static func sections(_ lists: Lists, onOpen: @escaping @MainActor @Sendable (String) -> Void) -> [RowSection] {
        var sections: [RowSection] = []
        let invites = lists.invites.filter { $0.dispatchId != nil }
        if !invites.isEmpty {
            sections.append(RowSection(
                id: "dispatchInvites",
                header: "Quote requests",
                footer: "Only you can see these. Passing is private: nobody is told.",
                rows: invites.map { row($0, onOpen: onOpen) }
            ))
        }
        if !lists.jobs.isEmpty {
            sections.append(RowSection(id: "dispatchJobs", header: "Jobs from requests", rows: lists.jobs.map { row($0, onOpen: onOpen) }))
        }
        return sections
    }

    /// The request each row opens, by the row's id.
    static func requests(in lists: Lists) -> [String: String] {
        var opens: [String: String] = [:]
        for invite in lists.invites {
            if let id = invite.dispatchId { opens[rowId(invite)] = id }
        }
        for job in lists.jobs {
            opens[rowId(job)] = job.id
        }
        return opens
    }

    private static func rowId(_ invite: DispatchInviteDTO) -> String {
        "businessQuotes.request.\(invite.id)"
    }

    private static func rowId(_ job: DispatchDTO) -> String {
        "businessQuotes.job.\(job.id)"
    }

    private static func row(_ invite: DispatchInviteDTO, onOpen: @escaping @MainActor @Sendable (String) -> Void) -> RowModel {
        let id = invite.dispatchId ?? ""
        let crew = invite.help?.crewDay.map { day in
            ["Crew Day", day.homeCount.map { $0 == 1 ? "1 home" : "\($0) homes" }, day.window?.shown].compactMap { $0 }
                .joined(separator: " \u{00B7} ")
        }
        let photos = invite.photoCount.flatMap { $0 > 0 ? ($0 == 1 ? "1 photo" : "\($0) photos") : nil }
        // A Crew Day's line already names its day.
        let more = [crew, crew == nil ? invite.preferredWindow?.shown : nil, photos].compactMap { $0 }
        return RowModel(
            id: rowId(invite),
            title: invite.categoryLabel ?? "Quote request",
            subtitle: invite.whereText,
            template: .fileChevron,
            leading: .typeIcon(.wrench, background: Theme.Color.businessBg, foreground: Theme.Color.business),
            trailing: .amountWithChip(
                amount: invite.quoteText ?? "",
                chipText: invite.status == "quoted" ? "Quote sent" : "New",
                chipVariant: invite.status == "quoted" ? .neutral : .warning
            ),
            onTap: { Task { @MainActor in onOpen(id) } },
            body: [invite.summary, more.isEmpty ? nil : more.joined(separator: " \u{00B7} ")].compactMap { $0 }.joined(separator: "\n")
        )
    }

    private static func row(_ job: DispatchDTO, onOpen: @escaping @MainActor @Sendable (String) -> Void) -> RowModel {
        let id = job.id
        let status = job.status ?? ""
        return RowModel(
            id: rowId(job),
            title: job.title,
            subtitle: [job.customer?.shownName, job.scheduledWindow?.shown].compactMap { $0 }.joined(separator: " \u{00B7} "),
            template: .fileChevron,
            leading: .typeIcon(DispatchStatusLook.icon(status), background: Theme.Color.businessBg, foreground: Theme.Color.business),
            trailing: .amountWithChip(
                amount: job.priceText ?? "",
                chipText: DispatchStatusLook.words(status, role: "fulfiller"),
                chipVariant: DispatchStatusLook.variant(status)
            ),
            onTap: { Task { @MainActor in onOpen(id) } },
            body: job.statusText
        )
    }
}

extension Notification.Name {
    /// A business answered or passed on a quote request: its Quotes tab reads its invites again.
    static let dispatchInvitesChanged = Notification.Name("pantopus.dispatch.invitesChanged")
}
