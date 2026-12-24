//
//  BusinessLocationsViewModel.swift
//  Pantopus
//
//  Owner/staff Locations & Hours list. Reads
//  `GET /api/businesses/:businessId/locations` and projects rows into the
//  shared ListOfRows shell; a row opens the location's editor.
//

import Foundation
import Observation

@Observable
@MainActor
public final class BusinessLocationsViewModel: ListOfRowsDataSource {
    public var title: String {
        "Locations & Hours"
    }

    public var topBarAction: TopBarAction? {
        nil
    }

    public var tabs: [ListOfRowsTab] {
        []
    }

    public var selectedTab: String = ""

    /// Adding one takes `locations.manage`, as the server's route does.
    public var fab: FABAction? {
        guard canAdd else { return nil }
        return FABAction(icon: .plus, accessibilityLabel: "Add a location", variant: .secondaryCreate, tint: .business) { [weak self] in
            Task { @MainActor in self?.open(.new(UUID())) }
        }
    }

    public private(set) var state: ListOfRowsState = .loading

    /// A location to open in the editor. The same one stays the same after it is saved and read again; each new one is
    /// its own, so another can be added while the last one added is still open beside the list.
    enum Target: Identifiable, Hashable {
        case new(UUID)
        case saved(BusinessLocationDTO)

        var id: String {
            switch self {
            case let .new(id): id.uuidString
            case let .saved(location): location.id
            }
        }

        static func == (lhs: Target, rhs: Target) -> Bool {
            lhs.id == rhs.id
        }

        func hash(into hasher: inout Hasher) {
            hasher.combine(id)
        }
    }

    /// The location whose editor is open in a sheet.
    var editing: Target?
    /// Opens a location beside the list instead, while the screen has room for both (a big screen).
    @ObservationIgnored var opensBeside: (@MainActor (Target) -> Void)?
    /// What the list shows, for the map beside it.
    private(set) var locations: [BusinessLocationDTO] = []
    /// The location made in the editor that added it last, while that one is still open: its row is the one open.
    private(set) var added: (target: Target.ID, location: String)?

    private let businessId: String
    private let api: APIClient
    private var access: BusinessAccessDTO?

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    private var canAdd: Bool {
        access?.isOwner == true || (access?.hasAccess == true && access?.permissions?.contains("locations.manage") == true)
    }

    func editor(for target: Target) -> BusinessLocationEditorViewModel {
        var location: BusinessLocationDTO?
        if case let .saved(row) = target { location = row }
        let editor = BusinessLocationEditorViewModel(businessId: businessId, location: location, access: access, api: api) { [weak self] in
            Task { await self?.refresh() }
        }
        editor.onAdded = { [weak self] id in self?.added = (target.id, id) }
        return editor
    }

    /// The row of an open location; nil for one that isn't added yet.
    func row(of target: Target) -> String? {
        switch target {
        case .new: added?.target == target.id ? added?.location : nil
        case let .saved(location): location.id
        }
    }

    func open(_ target: Target) {
        if let opensBeside {
            opensBeside(target)
        } else {
            editing = target
        }
    }

    public func load() async {
        if case .loaded = state {} else { state = .loading }
        await fetch()
    }

    public func refresh() async {
        await fetch()
    }

    public func loadMoreIfNeeded() async {}

    private func fetch() async {
        // Read beside the list: what this member may change. Unread, the list shows as before and nothing can be changed.
        async let mayDo = try? api.request(BusinessTeamEndpoints.access(businessId: businessId), as: BusinessAccessDTO.self)
        do {
            let response: BusinessLocationsResponse = try await api.request(
                BusinessesEndpoints.locations(businessId: businessId)
            )
            if let answer = await mayDo { access = answer }
            rebuild(locations: response.locations)
        } catch {
            // A refresh that failed keeps the list it had.
            if case .loaded = state { return }
            state = .error(message: "Couldn't load locations. Pull to retry.")
        }
    }

    private var addOne: @Sendable () -> Void {
        { [weak self] in
            Task { @MainActor in self?.open(.new(UUID())) }
        }
    }

    private func rebuild(locations: [BusinessLocationDTO]) {
        self.locations = locations
        guard !locations.isEmpty else {
            state = .empty(.init(
                icon: .mapPin,
                headline: "No locations yet",
                subcopy: "Add a storefront or service area so people know where to find you.",
                ctaTitle: canAdd ? "Add a location" : nil,
                onCTA: canAdd ? addOne : nil,
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            ))
            return
        }
        let rows: [RowModel] = locations.map { location in
            let title = Self.displayTitle(for: location)
            let subtitle = Self.subtitle(for: location)
            let isPrimary = location.isPrimary == true
            return RowModel(
                id: location.id,
                title: title,
                subtitle: subtitle,
                template: isPrimary ? .statusChip : .fileChevron,
                leading: .typeIcon(
                    .mapPin,
                    background: Theme.Color.businessBg,
                    foreground: Theme.Color.business
                ),
                trailing: isPrimary
                    ? .statusChip(text: "Primary", variant: .business)
                    : .chevron
            ) { [weak self] in Task { @MainActor in self?.open(.saved(location)) } }
        }
        state = .loaded(
            sections: [RowSection(id: "locations", header: "Locations · \(locations.count)", rows: rows, style: .inset)],
            hasMore: false
        )
    }

    static func displayTitle(for location: BusinessLocationDTO) -> String {
        if let label = location.label?.trimmedNonEmpty { return label }
        if let city = location.city?.trimmedNonEmpty { return city }
        if let address = location.address?.trimmedNonEmpty { return address }
        return "Location"
    }

    private static func subtitle(for location: BusinessLocationDTO) -> String? {
        var parts: [String] = []
        // One added while creating the business has no pin until its owner says what it is (it may be a home).
        if location.location == nil, location.locationType != "mailing_only" { parts.append("Not on the map yet, tap to finish") }
        if let street = location.streetLine { parts.append(street) }
        let locality = [location.city, location.state]
            .compactMap { $0?.trimmedNonEmpty }
            .joined(separator: ", ")
        if !locality.isEmpty { parts.append(locality) }
        if let zip = location.zipcode?.trimmedNonEmpty { parts.append(zip) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

private extension String {
    var trimmedNonEmpty: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
