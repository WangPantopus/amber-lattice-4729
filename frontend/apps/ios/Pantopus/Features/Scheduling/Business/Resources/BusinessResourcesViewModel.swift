//
//  BusinessResourcesViewModel.swift
//  Pantopus
//
//  A business's rooms, chairs and equipment: its team reads them, whoever edits
//  its services changes them.
//

import Foundation
import Observation

/// A new room or piece of equipment, or the changes to one.
struct ResourceDraft: Equatable {
    static let longestName = 60

    let one: BusinessResourceDTO?
    var name: String {
        didSet { if name.count > Self.longestName { name = String(name.prefix(Self.longestName)) } }
    }

    var kind: String
    var count: Int
    var placeId: String?

    /// A new one, in the first place and of the first kind.
    init(in list: BusinessResourceListDTO?) {
        one = nil
        name = ""
        kind = list?.kinds.first?.key ?? ""
        count = 1
        placeId = list?.places.first?.id
    }

    init(_ one: BusinessResourceDTO) {
        self.one = one
        name = one.name
        kind = one.kind
        count = one.count
        placeId = one.locationId
    }

    var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// What was changed, and nothing else: what somebody else changed meanwhile stays.
    var request: BusinessResourceRequest {
        BusinessResourceRequest(
            name: trimmedName == one?.name ? nil : trimmedName,
            kind: kind == one?.kind ? nil : kind,
            count: count == one?.count ? nil : count,
            locationId: placeId == one?.locationId ? nil : placeId
        )
    }

    /// Typed or changed here, and not saved.
    var holdsWork: Bool {
        one == nil ? !trimmedName.isEmpty : request != BusinessResourceRequest()
    }

    var canSave: Bool {
        !trimmedName.isEmpty && holdsWork
    }
}

@Observable
@MainActor
final class BusinessResourcesViewModel {
    let businessId: String
    private let client: APIClient

    /// Nil until read.
    private(set) var list: BusinessResourceListDTO?
    private(set) var error: String?
    private(set) var isSaving = false
    private(set) var refusal: ResourceRefusal?
    /// "Saved", once.
    var toast: ToastMessage?

    private var reading = 0

    init(businessId: String, client: APIClient = .shared) {
        self.businessId = businessId
        self.client = client
    }

    var owner: SchedulingOwner {
        .business(id: businessId)
    }

    /// Reads the list; the newest read wins. One that is shown stays through a lost connection, and goes once this person
    /// may not read it any more.
    func load() async {
        guard !isSaving else { return }
        reading += 1
        let mine = reading
        do {
            let answer: BusinessResourceListDTO = try await client.request(BusinessResourceEndpoints.list(businessId: businessId))
            guard mine == reading else { return }
            list = answer
            error = nil
        } catch {
            guard mine == reading, !Task.isCancelled else { return }
            switch error as? APIError {
            case .forbidden, .notFound: list = nil
            default: break
            }
            self.error = SchedulingErrorWords.message(for: error)
        }
    }

    func forgetRefusal() {
        refusal = nil
    }

    func save(_ draft: ResourceDraft) async -> Bool {
        guard draft.canSave else { return false }
        return await change(
            BusinessResourceEndpoints.save(businessId: businessId, id: draft.one?.id, body: draft.request),
            done: draft.one == nil ? "Added" : "Saved"
        )
    }

    func remove(_ one: BusinessResourceDTO) async -> Bool {
        await change(BusinessResourceEndpoints.remove(businessId: businessId, id: one.id), done: "Removed")
    }

    private func change(_ endpoint: Endpoint, done: String) async -> Bool {
        guard !isSaving else { return false }
        isSaving = true
        refusal = nil
        // An answer from before the change would put the old list back.
        reading += 1
        defer { isSaving = false }
        do {
            list = try await client.request(endpoint)
            error = nil
            toast = ToastMessage(text: done, kind: .success)
            return true
        } catch {
            refusal = ResourceRefusal(error)
            return false
        }
    }
}

extension BusinessResourceListDTO {
    struct Group: Identifiable {
        let id: String
        let title: String
        let things: [BusinessResourceDTO]
    }

    /// By place, in the business's own order; one at a place that is closed now still shows, at the end.
    var groups: [Group] {
        let open = places.map { place in
            Group(id: place.id, title: place.name, things: resources.filter { $0.locationId == place.id })
        }
        let known = Set(places.map(\.id))
        let closed = resources.filter { one in !known.contains(one.locationId ?? "") }
        let shown = (open + [Group(id: "closed", title: "At a place you closed", things: closed)]).filter { !$0.things.isEmpty }
        guard shown.count == 1, places.count <= 1 else { return shown }
        return shown.map { Group(id: $0.id, title: "What you have", things: $0.things) }
    }
}
