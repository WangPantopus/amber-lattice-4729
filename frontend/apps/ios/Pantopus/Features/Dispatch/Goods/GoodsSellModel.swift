//
//  GoodsSellModel.swift
//  Pantopus
//
//  "Snap & Forget" (Track A Sub-Wave 2C, spec §4 2C; addendum `ta-goods` 2C.2, 2C.3, 2C.9): 1–3 photos become a draft
//  (Pantopus AI suggests what it is, and local comparables say what it goes for), the owner sets the price once, an
//  optional standing floor that quietly turns away lower offers, and the pickup windows; then it is put up privately:
//  people who ask for something like it are matched, nobody browses a list. Sale and rent appear only while paid goods
//  are on for the person; lending and giving away always.
//

import Foundation
import Observation

@Observable
@MainActor
final class GoodsSellModel {
    enum Mode: String, CaseIterable, Identifiable {
        case sale = "item_sale"
        case rent = "item_rent"
        case borrow = "item_borrow"
        case free = "item_free"

        var id: String {
            rawValue
        }

        var label: String {
            switch self {
            case .sale: "Sell"
            case .rent: "Rent out"
            case .borrow: "Lend"
            case .free: "Give away"
            }
        }

        var isPaid: Bool {
            self == .sale || self == .rent
        }
    }

    enum Step: Equatable {
        case photos
        case details
        case done(String)
    }

    let homeId: String?
    let photos = DispatchPhotoTray(most: 3)
    private(set) var step: Step = .photos
    var mode: Mode
    var title = ""
    var category: String?
    var condition: String?
    var details = ""
    var askText = ""
    var floorText = ""
    var dayText = ""
    var depositText = ""
    var maxDays = 3
    var allowRunner = false
    /// Weekdays the item can be picked up (1 = Monday … 7 = Sunday), 9 AM to 5 PM.
    var pickupDays: Set<Int> = [6, 7]
    private(set) var compsText: String?
    private(set) var options: GoodsOptionsDTO?
    private(set) var isWorking = false
    /// It is being put up, not only its photos read.
    private(set) var isPublishing = false
    var problem: String?
    private let api: APIClient
    @ObservationIgnored private var requestId = UUID().uuidString.lowercased()

    init(homeId: String?, api: APIClient = .shared) {
        self.homeId = homeId
        self.api = api
        mode = DispatchFlags.shared.paidGoods ? .sale : .free
    }

    /// The modes this person may use (paid ones only while paid goods are on).
    var modes: [Mode] {
        let allowed = Set(options?.modes ?? [])
        return Mode.allCases.filter { mode in
            if !allowed.isEmpty { return allowed.contains(mode.rawValue) }
            return !mode.isPaid || DispatchFlags.shared.paidGoods
        }
    }

    func loadOptions() async {
        options = try? await api.request(DispatchGoodsEndpoints.options())
        if !modes.contains(mode), let first = modes.first { mode = first }
    }

    // MARK: - Photos to a draft

    /// The photos become a suggestion (nothing is saved); with the model off the person writes it.
    func draftFromPhotos() async {
        guard !photos.fileIds.isEmpty, !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        problem = nil
        let body = GoodsPhotoDraftBody(photoFileIds: Array(photos.fileIds.prefix(3)), hint: nil, homeId: homeId)
        do {
            let answer: GoodsPhotoDraftAnswer = try await GigAdultAsk.send(DispatchGoodsEndpoints.draftFromPhotos(body), api: api)
            if let specs = answer.suggested {
                title = specs.title ?? title
                category = specs.category ?? category
                condition = specs.condition ?? condition
                details = specs.description ?? details
            }
            compsText = (answer.comps ?? answer.suggested?.comps)?.sentence
            if mode == .sale, askText.isEmpty, let median = (answer.comps ?? answer.suggested?.comps)?.medianCents {
                askText = QuoteDraft.typed(median)
            }
        } catch {
            if DispatchFailure.isOff(error) { DispatchFlags.shared.noteOff() }
            problem = DispatchFailure.message(error, fallback: "Couldn't read the photos. Write what it is instead.")
        }
        step = .details
    }

    func writeItMyself() {
        step = .details
    }

    // MARK: - Putting it up

    var canPublish: Bool {
        let named = title.trimmingCharacters(in: .whitespacesAndNewlines).count >= 3
            && (category != nil || options?.categories.isEmpty != false)
            && (condition != nil || options?.conditions.isEmpty != false)
        switch mode {
        case .sale: return named && cents(askText) != nil
        case .rent: return named && cents(dayText) != nil
        case .borrow, .free: return named
        }
    }

    private func cents(_ text: String) -> Int? {
        BusinessMoneyFormat.cents(fromDollars: text).flatMap { $0 >= 500 ? $0 : nil }
    }

    func publish() async {
        guard canPublish, !isWorking else { return }
        (isWorking, isPublishing) = (true, true)
        defer { (isWorking, isPublishing) = (false, false) }
        problem = nil
        let words = details.trimmingCharacters(in: .whitespacesAndNewlines)
        let specs = GoodsItemBody.Specs(
            title: String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120)),
            category: category,
            condition: condition,
            description: words.isEmpty ? nil : String(words.prefix(1000)),
            photoFileIds: photos.fileIds
        )
        var terms = GoodsItemBody.Terms(allowRunner: allowRunner && (mode == .sale || mode == .free), accessKind: "porch_pickup")
        terms.pickupWindows = pickupDays.sorted().map { GoodsPickupWindowDTO(weekday: $0, startLocal: "09:00", endLocal: "17:00") }
        switch mode {
        case .sale: terms.askCents = cents(askText)
        case .rent:
            terms.rentDayCents = cents(dayText)
            terms.depositCents = BusinessMoneyFormat.cents(fromDollars: depositText) ?? 0
            terms.maxDays = maxDays
        case .borrow: terms.maxDays = maxDays
        case .free: break
        }
        let body = GoodsItemBody(routeMode: mode.rawValue, homeId: homeId, itemSpecs: specs, terms: terms, clientRequestId: requestId)
        do {
            let made: DispatchEnvelope = try await GigAdultAsk.send(DispatchGoodsEndpoints.createItem(body), api: api)
            guard let item = made.dispatch else { throw APIError.invalidResponse }
            let floor = mode == .sale ? BusinessMoneyFormat.cents(fromDollars: floorText) : nil
            let _: DispatchEnvelope = try await api.request(DispatchGoodsEndpoints.publish(id: item.id, floorCents: floor))
            requestId = UUID().uuidString.lowercased()
            step = .done(item.id)
        } catch {
            if DispatchFailure.isOff(error) { DispatchFlags.shared.noteOff() }
            problem = DispatchFailure.message(error, fallback: "Couldn't put it up. Try again.")
        }
    }
}
