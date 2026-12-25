//
//  ItemOfferModel.swift
//  Pantopus
//
//  A buyer's offer on an item (`docs/product/deal-agent/07-items-contract.md`, section 5): what can be chosen, the server's reading of
//  it, and only then the button that sends it. It is kept nowhere: closed, it is gone, so that it can't be sent late.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ItemOfferModel: Identifiable {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    enum Page: Hashable {
        case review
    }

    /// What was read and chosen, beside what the seller changed (30B).
    struct Changed: Equatable {
        struct Row: Equatable, Identifiable {
            let id: String
            /// What they had read or chosen, where that is known, and what it was.
            let before: DealRowDTO?
            /// As it reads now.
            let now: String
        }

        let words: String
        let rows: [Row]
    }

    let listingId: String
    let title: String
    private(set) var stage = Stage.reading
    private(set) var form: ItemTermsModel?
    /// "An offer is open for two days at most."
    private(set) var openLine: String?
    @ObservationIgnored private var mostOpen: TimeInterval = 48 * 3600
    var path: [Page] = []
    var note = ""
    /// Nil is as long as it can be.
    var until: Date?
    private(set) var review: ItemOfferReview?
    private(set) var changed: Changed?
    private(set) var refusal: String?
    /// Their home has to be there first.
    private(set) var needsHome = false
    /// This can't be offered on any more, or there is an offer already: the sheet closes, and the listing says so.
    private(set) var over: String?
    private(set) var isLooking = false
    private(set) var isSending = false
    /// The terms that were read back: what is sent is what was read.
    @ObservationIgnored private var read: ItemTerms?
    @ObservationIgnored private var opened: ItemTermsModel.Draft?
    /// What the listing said when it was read, by the fact's key.
    @ObservationIgnored private let known: [String: String]
    /// From a search's match: the review opens at once, with the seller's own price and hour.
    @ObservationIgnored private let given: ItemTerms?
    @ObservationIgnored private let api: APIClient

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(listingId: String, title: String, known: [String: String] = [:], given: ItemTerms? = nil, api: APIClient = .shared) {
        self.listingId = listingId
        self.title = title
        self.known = known
        self.given = given
        self.api = api
    }

    /// From a search's page: the seller's own price and hour, straight to the review. What the page said stands beside a change.
    convenience init?(reviewing match: ItemMatch) {
        guard let listingId = match.listingId, let terms = match.terms else { return nil }
        self.init(listingId: listingId, title: match.title, known: Self.known(terms, match), given: terms)
    }

    convenience init?(reviewing proposal: ItemProposal, among matches: [ItemMatch]) {
        guard let listingId = proposal.listingId, let terms = proposal.terms else { return nil }
        let match = matches.first { $0.listingId == listingId }
        self.init(listingId: listingId, title: proposal.name, known: Self.known(terms, match), given: terms)
    }

    private static func known(_ terms: ItemTerms, _ match: ItemMatch?) -> [String: String] {
        var known = Dictionary((match?.has ?? []).map { ($0.key, $0.line) }, uniquingKeysWith: { first, _ in first })
        known["price"] = "They asked \(DealMoney.text(cents: terms.itemCents))."
        if let condition = match?.condition { known["condition"] = condition }
        return known
    }

    var isTouched: Bool {
        !note.isEmpty || until != nil || form.map { $0.draft != opened } == true
    }

    // MARK: Reading

    func open() async {
        guard form == nil else { return }
        stage = .reading
        do {
            let seen: ItemOfferForm = try await api.request(ListingItemEndpoints.offerForm(listingId: listingId))
            let form = ItemTermsModel(
                choices: seen.choices,
                terms: given ?? seen.terms,
                askingLine: seen.askingLine,
                isFree: seen.free,
                mayBeAnyTime: true,
                isBuyer: true
            )
            form.onChange = { [weak self] in self?.edited() }
            self.form = form
            openLine = seen.expires?.line
            if let hours = seen.expires?.mostHours { mostOpen = hours * 3600 }
            opened = form.draft
            stage = .ready
            if given != nil { await look() }
        } catch {
            guard !Task.isCancelled else { return }
            if case APIError.notFound = error { await DealItemsFlags.shared.recheck() }
            if Self.ends(error) {
                over = DealWords.words(for: error)
                return
            }
            stage = .unread(DealWords.reading(error))
        }
    }

    /// What was said about the last version no longer holds.
    private func edited() {
        refusal = nil
        needsHome = false
    }

    private static func ends(_ error: any Error) -> Bool {
        ["OFFER_EXISTS", "LISTING_UNAVAILABLE", "LISTING_ENDED", "LISTING_WANTED"].contains(DealWords.code(of: error) ?? "")
    }

    // MARK: How long it is open

    /// Until when it can be open: two days, or when it changes hands.
    var latest: Date {
        min(Date().addingTimeInterval(mostOpen), form?.draft.starts ?? .distantFuture)
    }

    var untilProblem: String? {
        guard let until else { return nil }
        if until > latest {
            let most = DealTimes.moment(latest, zone: zone).replacingOccurrences(of: " \u{00B7} ", with: " at ")
            return "Not later than \(most)."
        }
        return until < Date().addingTimeInterval(600) ? "Give them a little longer to answer." : nil
    }

    var zone: TimeZone {
        form?.zone ?? .current
    }

    /// Asked for: as long as it can be, on a whole quarter hour, to be moved from there.
    func proposeUntil() {
        until = Date(timeIntervalSinceReferenceDate: (latest.timeIntervalSinceReferenceDate / 900).rounded(.down) * 900)
    }

    // MARK: Looking at it

    /// "Review your offer".
    func look() async {
        guard let form, !isLooking, !isSending else { return }
        edited()
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return
        }
        if let problem = form.problem ?? untilProblem {
            refusal = problem
            return
        }
        isLooking = true
        defer { isLooking = false }
        let terms = form.terms(until: until)
        do {
            review = try await api.request(ListingItemEndpoints.offerPreview(listingId: listingId, terms: terms))
            read = terms
            changed = nil
            path = [.review]
        } catch {
            if let what = ItemListingChanged.from(error) { return await follow(what) }
            if Self.ends(error) {
                over = DealWords.words(for: error)
                return
            }
            needsHome = DealWords.code(of: error) == "HOME_NEEDED"
            // Nothing was sent, so nothing is said of that.
            refusal = DealWords.refused(error) == nil ? "We couldn\u{2019}t check this. Try again." : DealWords.words(for: error)
        }
    }

    /// The seller changed something meanwhile: both are shown, the price and the note stay, and the time is chosen again.
    private func follow(_ what: ItemListingChanged) async {
        guard let form else { return }
        let (time, asking) = (form.whenText, form.askingLine)
        path = []
        guard let seen: ItemOfferForm = try? await api.request(ListingItemEndpoints.offerForm(listingId: listingId)) else {
            refusal = what.error ?? DealWords.unread
            return
        }
        let changes = what.changes ?? []
        form.follow(seen, movedHours: changes.contains { $0.key == "handoff" })
        refusal = nil
        changed = Changed(
            words: what.error ?? "The listing changed. Look at it before you go on.",
            rows: changes.map { change in
                let before: DealRowDTO? = switch change.key {
                case "handoff": (time ?? known["handoff"]).map { DealRowDTO(label: time == nil ? "You read" : "You chose", value: $0) }
                case "price": (known["price"] ?? asking).map { DealRowDTO(label: "You read", value: $0) }
                default: known[change.key].map { DealRowDTO(label: "You read", value: $0) }
                }
                return Changed.Row(id: change.key, before: before, now: change.line)
            }
        )
    }

    // MARK: Sending

    /// True once it is with the seller.
    func send() async -> Bool {
        guard let read, !isSending else { return false }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return false
        }
        isSending = true
        defer { isSending = false }
        refusal = nil
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = ItemOfferBody(terms: read, message: words.isEmpty ? nil : words)
        do {
            let endpoint = ListingOffersEndpoints.create(listingId: listingId, body: body)
            let _: ListingOfferResponse = try await GigAdultAsk.send(endpoint, api: api)
            return true
        } catch {
            if let what = ItemListingChanged.from(error) {
                await follow(what)
                return false
            }
            // Their own offer may be there because the answer to this very one got lost.
            if Self.ends(error), DealWords.code(of: error) != "OFFER_EXISTS" {
                over = DealWords.words(for: error)
                return false
            }
            guard DealWords.refused(error) == nil || DealWords.code(of: error) == "OFFER_EXISTS" else {
                needsHome = DealWords.code(of: error) == "HOME_NEEDED"
                refusal = DealWords.words(for: error)
                return false
            }
            return await isThere(otherwise: error)
        }
    }

    /// The answer got lost: whether the seller has it, their own offer says.
    private func isThere(otherwise error: any Error) async -> Bool {
        guard let offers = try? await api.request(ListingOffersEndpoints.list(listingId: listingId), as: ListingOffersResponse.self) else {
            refusal = DealWords.unsure
            return false
        }
        let total = review?.totalCents
        if offers.offers.contains(where: { $0.status == "pending" && $0.view?.totalCents == total }) { return true }
        if Self.ends(error) {
            over = DealWords.words(for: error)
        } else {
            refusal = DealWords.notSent
        }
        return false
    }
}
