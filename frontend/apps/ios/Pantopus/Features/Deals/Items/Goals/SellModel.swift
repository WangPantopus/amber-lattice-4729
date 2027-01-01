//
//  SellModel.swift
//  Pantopus
//
//  "Sell with Pantopus" (`docs/product/deal-agent/07-items-contract.md`, sections 8 and 10): the least after fees, by when it is gone,
//  who loads and what counts most; and, where the server offers it, one automatic yes. The minimum is the seller's own: it isn't kept
//  with the listing's draft, nor anywhere on this phone.
//

import Observation
import SwiftUI

/// What was read on the form of a listing that isn't posted, to turn on once it is there.
struct Selling: Equatable {
    let terms: SellerTerms
    let shown: DealPermission
    let summary: [DealRowDTO]

    /// "Who can see it" and the asking price stand on the listing's own review.
    var own: [DealRowDTO] {
        summary.filter { !["Who can see it", "Asking price"].contains($0.label) }
    }
}

@Observable
@MainActor
final class SellModel: Identifiable {
    enum Stage: Equatable {
        case reading, ready, unread(String), full(String)
    }

    enum Row: Hashable {
        case by, until
    }

    private(set) var stage = Stage.reading
    var terms = SellerTerms() {
        didSet {
            guard terms != oldValue else { return }
            reader.edited()
            hasTried = false
        }
    }

    var minimum = "" {
        didSet { if minimum != oldValue { terms.minNetCents = DealMoney.cents(typed: minimum) } }
    }

    var target = "" {
        didSet {
            guard target != oldValue else { return }
            terms.targetCents = DealMoney.cents(typed: target)
        }
    }

    var last = "" {
        didSet { if last != oldValue { terms.lastCents = DealMoney.cents(typed: last) } }
    }

    /// "Handle everything": one automatic yes, and from which price for the item.
    private(set) var saysYes = false {
        didSet { if saysYes != oldValue { setAutomatic() } }
    }

    var yesFrom = "" {
        didSet { if yesFrom != oldValue { setAutomatic() } }
    }

    var open: Row?
    /// "Adjust negotiation preferences".
    var isAdjusting = false
    /// A first offer the server suggested, while it stands as it came.
    private var filledTarget: Int?
    private(set) var targetPlace: DealTargetPlace?
    private(set) var hasTried = false
    private(set) var stoppedAt: DealProblemPlace?
    private(set) var changedElsewhere: String?
    let title: String
    /// The thing beside its name, where it is known.
    @ObservationIgnored var photoUrl: String?
    /// Nil while the listing is still in its form.
    let ref: ItemRef?
    let reader: ItemGoalReader<SellerTerms>
    /// Chosen before it was posted, when it couldn't be turned on with the same tap.
    private let kept: SellerTerms?
    /// "Good condition", where the form was filled from photos.
    let photos: String?
    @ObservationIgnored private var opened: SellerTerms? {
        didSet { reader.came = opened }
    }

    @ObservationIgnored private let api: APIClient

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    /// Something that is up, whoever can see it.
    init(ref: ItemRef, title: String, kept: SellerTerms? = nil, api: APIClient = .shared) {
        self.ref = ref
        self.title = title
        self.kept = kept
        photos = nil
        self.api = api
        reader = ItemGoalReader(role: "seller", subject: .init(type: ref.type, id: ref.id), api: api)
    }

    convenience init(listingId: String, title: String, kept: SellerTerms? = nil) {
        self.init(ref: ItemRef(type: "listing", id: listingId), title: title, kept: kept)
    }

    /// One that isn't posted. `chosen`: what was set on this form before.
    init(draft: ItemListingDraft, photos: String? = nil, chosen: SellerTerms? = nil, api: APIClient = .shared) {
        ref = nil
        title = draft.title
        kept = chosen
        self.photos = photos
        self.api = api
        reader = ItemGoalReader(role: "seller", subject: .init(listing: draft), api: api)
        // Who loads was said on the form already.
        terms.loading = draft.handoff?.loading
    }

    var isDraft: Bool {
        ref == nil
    }

    /// A private match is collected: who loads it is no part of it.
    var asksLoading: Bool {
        ref?.isPrivate != true
    }

    var isChange: Bool {
        reader.rule != nil
    }

    var isTouched: Bool {
        guard let opened else { return false }
        return reader.shown(opened) != reader.shown(terms)
    }

    /// One of the three. The third negotiates besides only from a first offer the seller sets.
    var level: DealLevel {
        get { saysYes ? .handle : DealLevel(rawValue: terms.level) ?? .assist }
        set {
            guard newValue == .handle else {
                saysYes = false
                return terms.level = newValue.rawValue
            }
            // A suggested first offer goes: for this level none is filled in.
            if isTargetSuggested { (target, filledTarget) = ("", nil) }
            saysYes = true
            terms.level = DealLevel.handle.rawValue
        }
    }

    var levels: [DealLevelChoice] {
        var levels = DealLevelChoice.from(reader.seen?.levels, handles: true).filter { $0.isOffered || $0.id == level }
        if !levels.contains(where: { $0.id == .handle }), reader.seen?.automatic?.offered == true || saysYes {
            levels.append(.handle)
        }
        // "I also negotiate, starting at $400.", in the server's words where it has them.
        if reader.seen?.levels?.contains(where: { $0.id == DealLevel.handle.rawValue }) == true { return levels }
        guard saysYes, let cents = terms.targetCents, let index = levels.firstIndex(where: { $0.id == .handle }) else { return levels }
        let handle = levels[index]
        let line = "\(handle.line) I also negotiate, starting at \(DealMoney.text(cents: cents))."
        levels[index] = DealLevelChoice(id: .handle, title: handle.title, line: line, isOffered: handle.isOffered)
        return levels
    }

    /// Where a first offer could come from. Without one it is asked among the rules.
    var suggestedTarget: DealSuggestion? {
        level == .negotiate ? reader.seen?.suggestion("target_cents") : nil
    }

    /// It stands as it was suggested, so where it comes from stands beside it.
    var isTargetSuggested: Bool {
        filledTarget != nil && filledTarget == terms.targetCents
    }

    /// The terms were read back: where the first offer is asked is settled, and a suggested one is filled in.
    func wasRead() {
        guard reader.isRead(terms) else { return }
        targetPlace = DealTargetPlace.after(targetPlace, isNegotiating: level == .negotiate, isSuggested: suggestedTarget != nil)
        fillSuggested()
    }

    /// Puts a suggested first offer into its empty field, once.
    private func fillSuggested() {
        guard let cents = suggestedTarget?.cents, filledTarget == nil, target.isEmpty else { return }
        filledTarget = cents
        target = DealMoney.typed(cents: cents)
    }

    /// What is left of one of the amounts, once the server said so.
    func sum(_ which: KeyPath<SellerSums, SellerSum?>) -> String? {
        reader.seen?.sums?[keyPath: which]?.line
    }

    /// "You ask $450".
    var askingLine: String? {
        guard let price = reader.seen?.summary.first(where: { $0.label == "Asking price" })?.value else { return nil }
        return ["You ask \(price)", sum(\.ask)].compactMap(\.self).joined(separator: ". ")
    }

    /// The clock where the item is.
    var zone: TimeZone {
        reader.seen?.terms.zone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    var until: Date? {
        DealTimes.date(terms.until ?? reader.seen?.terms.until)
    }

    private func setAutomatic() {
        guard saysYes, let cents = DealMoney.cents(typed: yesFrom) else {
            terms.auto = nil
            return
        }
        terms.auto = SellerTerms.Automatic(fromCents: cents)
    }

    // MARK: Reading

    func read() async {
        guard stage != .ready else { return }
        stage = .reading
        do {
            // What runs for it now, or the usual values. It gives no permission.
            let seen = try await reader.preview(terms)
            if !isDraft, let id = reader.rule?.id ?? seen.ruleId {
                let page: DealPageResponse = try await api.request(DealEndpoints.page(id: id))
                if page.state != "over", case let .seller(now)? = page.terms {
                    reader.rule = (page.id, page.revision)
                    fill(now, isRunning: true)
                }
            }
            if opened == nil { fill(kept ?? seen.terms, isRunning: kept != nil) }
            reader.begin(seen)
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            if case APIError.notFound = error { await ItemDealsFlags.shared.recheck() }
            stage = DealWords.isFull(error) ? .full(DealWords.reading(error)) : .unread(DealWords.reading(error))
        }
    }

    private func fill(_ given: SellerTerms, isRunning: Bool) {
        var given = given
        // Until someone picks one, the server's own end moves with what they choose; a new permission starts without a yes.
        if !isRunning { (given.until, given.auto) = (nil, nil) }
        minimum = DealMoney.typed(cents: given.minNetCents)
        target = DealMoney.typed(cents: given.targetCents)
        last = DealMoney.typed(cents: given.lastCents)
        // What runs is told as one of the first two with the yes beside it; it is the third level.
        if given.auto != nil { given.level = DealLevel.handle.rawValue }
        yesFrom = DealMoney.typed(cents: given.auto?.fromCents)
        saysYes = given.auto != nil
        given.saysLoading = asksLoading
        terms = given
        opened = given
    }

    /// Changed or paused elsewhere: what it says now is read before anything is saved over it.
    private func readChanged(_ words: String) async {
        (opened, stage) = (nil, .reading)
        reader.edited()
        await read()
        changedElsewhere = words
        stoppedAt = .changed(words, after: stoppedAt)
    }

    // MARK: Turning it on

    static let rows = ["min_net_cents", "by", "until", "target_cents", "last_cents", "auto"]

    /// What is missing is said once they tried; what can't be, at once.
    func problem(_ field: String) -> String? {
        if field == "auto", saysYes, terms.auto == nil {
            return yesFrom.isEmpty ? hasTried ? "Say from which offer." : nil : "Check this amount."
        }
        guard let line = reader.problem(field) else { return nil }
        return field == "target_cents" && !hasTried && target.isEmpty ? nil : line
    }

    var otherProblems: [String] {
        (reader.seen?.problems ?? []).filter { problem in problem.field.map(Self.rows.contains) != true }.map(\.line)
    }

    /// True when nothing stands in its way; else the first row that does comes into sight.
    private func isRight() -> Bool {
        hasTried = true
        guard reader.isRead(terms) else { return false }
        if let row = Self.rows.first(where: { problem($0) != nil }), let words = problem(row) {
            if ["until", "last_cents"].contains(row) || row == "target_cents" && (saysYes || targetPlace == .adjust) { isAdjusting = true }
            stoppedAt = DealProblemPlace(id: "sell.at.\(row)", words: words, tries: (stoppedAt?.tries ?? 0) + 1)
            return false
        }
        return otherProblems.isEmpty
    }

    /// On a listing that is up. True once it is on.
    func save() async -> Bool {
        guard isRight() else { return false }
        if await reader.start(terms) != nil {
            opened = terms
            return true
        }
        if reader.isStale { await readChanged(reader.refusal ?? DealWords.unsure) }
        return false
    }

    /// On the form: kept until the listing is posted.
    func chosen() -> Selling? {
        guard isRight(), let seen = reader.seen else { return nil }
        return Selling(terms: reader.shown(terms), shown: DealPermission(seen), summary: seen.summary)
    }

    // MARK: With the listing

    /// Turns on what was read on the form, once the listing is there: with the same tap, and only if the server says exactly the
    /// same about the listing as it is now. Anything else is shown first.
    static func start(_ selling: Selling, listingId: String, api: APIClient) async -> Started {
        let reader = ItemGoalReader<SellerTerms>(role: "seller", subject: .init(type: "listing", id: listingId), api: api)
        guard let now = try? await reader.preview(selling.terms), let card = now.cardId,
              DealPermission(now).isSame(as: selling.shown) else { return .off }
        // The same card again answers the same instructions: a lost answer is asked for once more.
        for _ in 0..<2 {
            do {
                _ = try await api.request(DealEndpoints.confirm(cardId: card), as: DealRuleResponse.self)
                return .on
            } catch {
                if DealWords.refused(error) != nil { return .off }
            }
        }
        return .unknown
    }

    enum Started {
        case on, off, unknown
    }
}

/// Instructions that couldn't be turned on with their listing: its page opens with them. Handed over in memory alone.
@MainActor
enum SellingHandover {
    private struct Kept {
        let listingId: String
        let terms: SellerTerms
        let at = Date()
    }

    private static var kept: Kept?

    static func keep(_ terms: SellerTerms, for listingId: String) {
        kept = Kept(listingId: listingId, terms: terms)
    }

    static func terms(for listingId: String) -> SellerTerms? {
        guard let kept, kept.listingId == listingId, Date().timeIntervalSince(kept.at) < 600 else { return nil }
        return kept.terms
    }

    static func forget() {
        kept = nil
    }
}
