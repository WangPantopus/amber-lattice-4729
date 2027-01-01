//
//  OfferBatchModel.swift
//  Pantopus
//
//  "Offer a batch": so many of one thing, for one pickup window, until a last moment to order. Choose it, say when, look at it
//  as a customer, put it on the page; and once it is there, how it stands, to change it, stop its orders or offer it again.
//  Nothing opens by itself, and the server decides everything.
//
//  Web: `business/catalog/OfferBatch.tsx`.
//

import Foundation
import Observation

/// What the sheet opens for; without an item it is chosen first.
struct OfferBatchTarget: Identifiable {
    let id = UUID()
    var item: BusinessCatalogItemRow?
}

@Observable
@MainActor
final class OfferBatchModel {
    enum Step {
        case what, when, look, live
    }

    let catalog: BusinessCatalogViewModel
    /// Opened on one item: there is no list to go back to.
    let startsWithItem: Bool
    private(set) var step: Step
    private(set) var item: BusinessCatalogItemRow?
    /// How the batch stands, as last read.
    private(set) var now: ItemBatchResponse?
    /// What was just looked at.
    private(set) var look: ItemBatchResponse?
    private(set) var unread: String?
    private(set) var isBusy = false
    var problem: String?

    // What: a name and a price, for something new.
    var newName = ""
    var newPrice = ""
    /// An item people can order any day: a second one beside it, by this name; nil stops selling it otherwise.
    var secondName: String?

    // How many, when and where.
    var count = ""
    var times: BatchTimes
    var placeId: String? {
        didSet { times.read(by: calendar) }
    }

    /// When the preview opened: a tap meant for the button before it never publishes.
    @ObservationIgnored private var lookedAt = Date.distantPast
    @ObservationIgnored private var pendingItem: (body: BusinessCatalogItemRequest, id: String)?
    @ObservationIgnored private var sending: (body: ItemBatchBody, id: String)?
    private let api: APIClient

    init(catalog: BusinessCatalogViewModel, item: BusinessCatalogItemRow?, api: APIClient = .shared) {
        self.catalog = catalog
        self.item = item
        self.api = api
        startsWithItem = item != nil
        step = item == nil ? .what : item?.batch == nil ? .when : .live
        times = BatchTimes(first: Calendar(identifier: .gregorian))
        times = BatchTimes(first: calendar)
    }

    // MARK: - What it is about

    /// What was just read counts, also when it says that there is none any more.
    var batch: ItemBatchDTO? {
        if let now { return now.batch }
        return item?.batch
    }

    /// As it was last read, not by this phone's clock: one that closed while its form is open is refused, never offered anew by mistake.
    var goesOn: Bool {
        batch?.state == .open
    }

    /// People can order it any day now.
    var isEveryday: Bool {
        guard let item else { return false }
        return batch == nil && item.status == .active && item.isOrderable
    }

    var offered: [BusinessCatalogItemRow] {
        catalog.state.items.filter(\.canBeBatch)
    }

    var places: [Storefront.Place] {
        catalog.places
    }

    var place: Storefront.Place? {
        places.first { $0.id == placeId } ?? places.first { $0.id == batch?.placeId }
            ?? places.first { item?.soldAt.contains($0.id) == true } ?? places.first
    }

    /// Whose clock its times are typed by: the place's where it is picked up.
    private var zone: String? {
        place?.timezone ?? batch?.timezone
    }

    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        if let zone = zone.flatMap(TimeZone.init(identifier:)) { calendar.timeZone = zone }
        return calendar
    }

    /// "Pacific Time", when the phone reads another clock.
    var otherZone: String? {
        StorefrontTime.otherZoneName(zone, now: times.from)
    }

    // MARK: - Steps

    func choose(_ row: BusinessCatalogItemRow) async {
        (item, now, problem) = (row, nil, nil)
        guard row.batch != nil else { return fill() }
        step = .live
        await read()
    }

    func goOnWithNew() {
        guard let cents = CatalogPrice.cents(newPrice), cents >= 50 else {
            problem = "Enter its price in dollars, at least $0.50."
            return
        }
        fill()
    }

    /// The form as it opens: a first batch, the one that is open, or the same again a week on.
    func fill() {
        if let batch {
            times = BatchTimes(batch, again: !goesOn, calendar: calendar) ?? BatchTimes(first: calendar)
        } else {
            times = BatchTimes(first: calendar)
        }
        count = goesOn ? now?.left.map(String.init) ?? "" : ""
        problem = nil
        step = .when
    }

    /// Nil where there is nothing to go back to.
    var back: (() -> Void)? {
        let toList: (() -> Void)? = startsWithItem ? nil : { [self] in
            (item, now, secondName, problem) = (nil, nil, nil, nil)
            step = .what
        }
        return switch step {
        case .what: nil
        case .when: batch == nil ? toList : { [self] in step = .live }
        case .look: { [self] in step = .when }
        case .live: toList
        }
    }

    // MARK: - Asking the server

    func read() async {
        guard let id = item?.id else { return }
        unread = nil
        do {
            let answer: ItemBatchResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.batch(businessId: catalog.businessId, itemId: id), api: api
            )
            // Back in the list meanwhile, or on another item.
            guard item?.id == id else { return }
            take(answer)
            // It has none any more: a first one can be offered.
            if answer.batch == nil { step = .when }
        } catch let failure as StorefrontFailure {
            unread = failure.message(or: "Couldn't read how this batch stands.")
        } catch {}
    }

    private func take(_ answer: ItemBatchResponse) {
        now = answer
        item = catalog.row(answer.item)
    }

    /// What is sent, or what to fix first.
    private func body() -> ItemBatchBody? {
        let typed = count.trimmingCharacters(in: .whitespaces)
        let number = Int(typed)
        if !typed.isEmpty, number == nil {
            problem = "Enter how many as a whole number."
            return nil
        }
        if number.map({ $0 < (goesOn ? 0 : 1) }) ?? !goesOn {
            problem = "Enter how many you have."
            return nil
        }
        var body = times.body
        if let number, !goesOn || number != now?.left { body.count = number }
        // Also without a new count: a batch that closed meanwhile is told apart from one that is offered again.
        if goesOn { body.leftWas = now?.left }
        body.locationId = place?.id
        return body
    }

    /// A new item for the batch: a draft, so nobody sees it before it is put on the page.
    private func newItem(_ draft: BusinessCatalogItemDraft) async throws -> BusinessCatalogItemRow? {
        if let error = draft.validationError {
            problem = error
            return nil
        }
        let body = draft.asRequest()
        if pendingItem?.body != body { pendingItem = (body, UUID().uuidString) }
        let answer: BusinessCatalogItemEnvelope = try await api.request(
            BusinessCatalogEndpoints.createItem(businessId: catalog.businessId, body: body.withClientRequestId(pendingItem?.id))
        )
        await catalog.refresh()
        return answer.item.map(catalog.row)
    }

    private func subject() async throws -> BusinessCatalogItemRow? {
        if let item {
            guard isEveryday, let secondName else { return item }
            var draft = BusinessCatalogItemDraft(copyOf: item)
            (draft.name, draft.isDraft, draft.offersOrdering) = (secondName, true, true)
            return try await newItem(draft)
        }
        // What this business sells most of.
        let kind: BusinessCatalogKind = 2 * offered.count { $0.kind == .menuItem } > offered.count ? .menuItem : .product
        var draft = BusinessCatalogItemDraft(name: newName, kind: kind, price: newPrice, isDraft: true)
        draft.offersOrdering = true
        return try await newItem(draft)
    }

    /// Looks at it as its customers would; nothing is saved but a new item's draft.
    func lookAtIt() async {
        problem = nil
        guard !isBusy, var body = body() else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            guard let subject = try await subject() else { return }
            (item, secondName) = (subject, nil)
            body.preview = true
            look = try await StorefrontAPI.send(
                StorefrontEndpoints.offerBatch(businessId: catalog.businessId, itemId: subject.id, body: body), api: api
            )
            lookedAt = Date()
            step = .look
        } catch { await failed(error) }
    }

    func offer() async {
        guard !isBusy, Date().timeIntervalSince(lookedAt) > 0.7, let item, var body = body() else { return }
        isBusy = true
        defer { isBusy = false }
        if sending?.body != body { sending = (body, UUID().uuidString) }
        body.requestId = sending?.id
        do {
            let answer: ItemBatchResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.offerBatch(businessId: catalog.businessId, itemId: item.id, body: body), api: api
            )
            sending = nil
            take(answer)
            step = .live
            await catalog.refresh()
            if answer.isPartial { await read() }
        } catch { await failed(error) }
    }

    /// Stops its orders; with `ordinary` the item is sold without a batch again. True once the sheet can close.
    func stop(ordinary: Bool) async -> Bool {
        guard !isBusy, let item else { return false }
        isBusy = true
        defer { isBusy = false }
        problem = nil
        do {
            let answer: ItemBatchResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.stopBatch(businessId: catalog.businessId, itemId: item.id, ordinary: ordinary), api: api
            )
            take(answer)
            await catalog.refresh()
            if ordinary { catalog.toast = ToastMessage(text: "\(item.name) is sold without a batch again.", kind: .success) }
            if !ordinary, answer.isPartial { await read() }
            return ordinary
        } catch {
            await failed(error)
            return false
        }
    }

    /// It changed under the sheet: back to how it stands, instead of the same refusal again.
    private func failed(_ error: any Error) async {
        let failure = error as? StorefrontFailure
        let words = failure?.message(or: "That didn't go through. Please try again.")
            ?? (error as? APIError)?.errorDescription ?? "That didn't go through. Please try again."
        if ["BATCH_OVER", "ITEM_CHANGED", "NO_BATCH"].contains(failure?.refusal?.code ?? "") {
            step = .live
            await catalog.refresh()
            await read()
        } else if step == .look {
            step = .when
        }
        problem = words
    }
}
