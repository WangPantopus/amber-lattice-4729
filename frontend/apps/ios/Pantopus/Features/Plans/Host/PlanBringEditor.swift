//
//  PlanBringEditor.swift
//  Pantopus
//
//  Plans for the holidays, board 19 (Bring): the host's bring list while it is
//  being edited. On the host form it is a draft that goes with the new plan;
//  on a posted plan "Done" saves the whole list (`PUT /api/plans/:id/bring`).
//  The server keeps only what is sent, so what a guest added since the list was
//  read is sent along. The server checks every item again (planBring.js).
//

import Foundation
import Observation

@Observable
@MainActor
final class PlanBringEditor {
    struct Item: Identifiable, Hashable {
        let id: UUID
        /// The server's id for an item kept from the plan (its claim stays); nil for a new one.
        var serverId: String?
        var label: String
        var note: String
        /// Who is bringing it, when it isn't the host.
        var claimName: String?
        /// The host is bringing it.
        var mine: Bool
        /// The host was bringing it when the list was read (a change of `mine` is sent, nothing else).
        var wasMine = false

        /// "Two, please · Sam is bringing it", "You're bringing it", "Still open".
        var line: String {
            let who = mine ? "You're bringing it" : claimName.map { "\($0) is bringing it" } ?? "Still open"
            let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? who : "\(trimmed) · \(who)"
        }
    }

    static let maxItems = 30
    static let labelLimit = 60
    static let noteLimit = 80

    /// The posted plan whose list this is; nil on the host form.
    let planId: String?
    var items: [Item]
    var guestsCanAdd: Bool
    /// "Add something".
    var newLabel = ""
    /// The thing being changed, as typed so far: in a sheet, or beside the list on a big screen.
    var changing: Item?
    private(set) var isSaving = false
    var error: String?
    /// The posted plan's name, once its list is read.
    private(set) var planTitle: String?
    /// The list as the plan has it; nil until it is read.
    private var saved: PlanBringBody?
    /// What the list holds is known: a new plan's, or a posted plan's once it is read.
    var isRead: Bool {
        planId == nil || saved != nil
    }

    /// Every thing read here, by the server's id: one that isn't among them came since.
    @ObservationIgnored private var known: Set<String> = []
    /// New things that went with a save whose answer never came, by their words then: the plan may have them already.
    @ObservationIgnored private var unanswered: [Item.ID: String] = [:]

    private let api: APIClient

    init(planId: String? = nil, bring: PlanBringDTO? = nil, api: APIClient = .shared) {
        self.planId = planId
        self.api = api
        items = []
        guestsCanAdd = bring?.guestsCanAdd ?? true
        if let bring { take(bring) }
    }

    /// A draft started from a starter list (an occasion, H3): names only.
    convenience init(labels: [String], guestsCanAdd: Bool) {
        self.init()
        items = labels.prefix(Self.maxItems).map { Item(id: UUID(), serverId: nil, label: $0, note: "", claimName: nil, mine: false) }
        self.guestsCanAdd = guestsCanAdd
    }

    var canAdd: Bool {
        items.count < Self.maxItems && !newLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// "Add something": 1 to 60 characters, up to 30 things.
    func add() {
        let label = String(newLabel.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.labelLimit))
        guard !label.isEmpty, items.count < Self.maxItems else { return }
        items.append(Item(id: UUID(), serverId: nil, label: label, note: "", claimName: nil, mine: false))
        newLabel = ""
    }

    func remove(_ item: Item) {
        items.removeAll { $0.id == item.id }
        if changing?.id == item.id { changing = nil }
    }

    /// What is typed for the thing being changed goes into the list. Without a name it stays as it was.
    func keepChanging() {
        guard let typed = changing else { return }
        changing = nil
        update(typed)
    }

    func update(_ item: Item) {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return }
        var kept = item
        kept.label = String(item.label.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.labelLimit))
        kept.note = String(item.note.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.noteLimit))
        // An item the host now brings is theirs; giving it back leaves it open.
        if kept.mine { kept.claimName = nil }
        if kept.label.isEmpty { return }
        // It may have been found on the plan while it was being changed.
        kept.serverId = items[index].serverId
        kept.wasMine = items[index].wasMine
        items[index] = kept
    }

    /// What goes to the server: every item, kept ones by id, the host's own claims.
    var body: PlanBringBody {
        PlanBringBody(
            items: items.map { item in
                let note = item.note.trimmingCharacters(in: .whitespacesAndNewlines)
                return PlanBringItemBody(
                    id: item.serverId,
                    label: item.label,
                    note: note.isEmpty ? nil : note,
                    mine: item.mine != item.wasMine ? item.mine : nil
                )
            },
            guestsCanAdd: guestsCanAdd
        )
    }

    /// A posted plan's list was changed here, or something is typed to add or to change, and "Done" wasn't tapped.
    var hasChanges: Bool {
        saved.map { $0 != body || canAdd || isTypingChange } ?? false
    }

    private var isTypingChange: Bool {
        guard let changing, let item = items.first(where: { $0.id == changing.id }) else { return false }
        return changing.label != item.label || changing.note != item.note || changing.mine != item.mine
    }

    /// "Done" on a posted plan: saves the whole list. True when it went through.
    func save() async -> Bool {
        keepChanging()
        guard let planId, !isSaving else { return planId == nil }
        isSaving = true
        error = nil
        defer { isSaving = false }
        // The thing the host switches to theirs with this save (the last one when several).
        let claimed = items.last { $0.mine && !$0.wasMine }?.label
        var before = unanswered
        do {
            // What came since the list was read (a guest's own thing) goes along: what isn't sent is gone from the plan.
            let now = try await PlansStoreReads.detail(id: planId).card.bring
            recognize(now)
            before = unanswered
            items += (now?.items ?? []).filter { known.insert($0.id).inserted }.map { Self.item($0) }
            // The list couldn't be read before: the switch showed its starting value (on), not the plan's.
            if saved == nil, guestsCanAdd, let now { guestsCanAdd = now.guestsCanAdd }
            for item in items where item.serverId == nil {
                unanswered[item.id] = Self.words(item.label, item.note)
            }
            let reply: PlanBringResponse = try await api.request(PlansEndpoints.putBring(planId: planId, body))
            unanswered = [:]
            if let bring = reply.bring { take(bring) } else { items = [] }
            saved = body
            PlanBringHostClaim.shared.saved(planId: planId, claimed: claimed, mine: items.filter(\.mine).map(\.label))
            PlansStoreReads.changed(planId: planId)
            return true
        } catch {
            // Refused: nothing of it was saved.
            if case .clientError = error as? APIError { unanswered = before }
            if case let .clientError(status, body) = error as? APIError, status == 409, PlanErrors.code(in: body) == "bring_changed" {
                await reload()
                self.error = "Someone just changed the list. Here's the latest."
            } else {
                self.error = PlanErrors.sentence(for: error)
            }
            return false
        }
    }

    /// Coming back to the list (from a page over it, or another tab) reads it again, unless something was changed in it:
    /// that stays, and what came since goes along when it is saved.
    func reloadUnlessChanged() async {
        if saved == nil || !hasChanges { await reload(overChanges: false) }
    }

    /// The list as the plan has it now. `overChanges`: also in place of what was changed here while it was being read.
    func reload(overChanges: Bool = true) async {
        guard let planId, let detail = try? await PlansStoreReads.detail(id: planId) else { return }
        planTitle = detail.card.title
        guard overChanges || saved == nil || !hasChanges else { return }
        // Added here before the list was read: it stays, under what the plan has, or as the plan's own where a save whose
        // answer never came had put it there.
        let new = saved == nil ? items.filter { $0.serverId == nil } : []
        recognize(detail.card.bring)
        let own = items.filter { item in item.serverId != nil && new.contains { $0.id == item.id } }
        let added = new.filter { item in !own.contains { $0.id == item.id } }
        let open = changing
        if let bring = detail.card.bring { take(bring) } else { items = [] }
        saved = body
        unanswered = [:]
        for item in own {
            if let index = items.firstIndex(where: { $0.id == item.id }) { items[index] = item }
        }
        items += added.prefix(max(0, Self.maxItems - items.count))
        if let open, new.contains(where: { $0.id == open.id }) { changing = open }
    }

    /// Things of a save whose answer never came that are on the plan after all: the ones here take the plan's ids, so none
    /// stands there twice, and one taken off here since goes. Not one that somebody else is bringing: a guest may have
    /// added the same.
    private func recognize(_ bring: PlanBringDTO?) {
        for item in bring?.items ?? [] where !known.contains(item.id) && item.claim.map(\.mine) != false {
            let words = Self.words(item.label, item.note ?? "")
            guard let sent = unanswered.first(where: { $0.value == words })?.key else { continue }
            unanswered[sent] = nil
            known.insert(item.id)
            guard let index = items.firstIndex(where: { $0.id == sent }) else { continue }
            items[index].serverId = item.id
            items[index].wasMine = item.claim?.mine == true
        }
    }

    /// A thing's words as the server keeps them, a single space between each two.
    private static func words(_ label: String, _ note: String) -> String {
        [label, note].map { $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") }.joined(separator: "\n")
    }

    private func take(_ bring: PlanBringDTO) {
        guestsCanAdd = bring.guestsCanAdd
        // A thing read again keeps its row, and the sheet open on it.
        let rows = Dictionary(items.compactMap { item in item.serverId.map { ($0, item.id) } }) { first, _ in first }
        items = bring.items.map { Self.item($0, row: rows[$0.id]) }
        // The thing open to be changed as it is now; gone from the list, it closes.
        changing = changing.flatMap { open in items.first { $0.id == open.id } }
        known.formUnion(bring.items.map(\.id))
    }

    private static func item(_ item: PlanBringItemDTO, row: UUID? = nil) -> Item {
        Item(
            id: row ?? UUID(),
            serverId: item.id,
            label: item.label,
            note: item.note ?? "",
            claimName: item.claim.flatMap { $0.mine ? nil : $0.name },
            mine: item.claim?.mine == true,
            wasMine: item.claim?.mine == true
        )
    }
}

/// The host's own claim, said in the bring list's editor ("I'm bringing this"; a host has no "I'll bring it" on
/// their plan): the plan page's bring card shows "You're bringing bread. Your guests can see it." for the thing a
/// save just switched to theirs (JOURNEYS section 2, change 2). It goes when the host switches that thing off
/// again, or leaves the plan's screen (`PlansDestination`).
@Observable
@MainActor
final class PlanBringHostClaim {
    static let shared = PlanBringHostClaim()

    /// The thing to name, by plan.
    private(set) var things: [String: String] = [:]

    private init() {}

    /// A save of the list went through. `claimed`: a thing newly the host's; `mine`: every thing the host brings now.
    func saved(planId: String, claimed: String?, mine: [String]) {
        if let claimed {
            things[planId] = claimed
        } else if let shown = things[planId], !mine.contains(shown) {
            things[planId] = nil
        }
    }

    func left(planId: String) {
        things[planId] = nil
    }
}
