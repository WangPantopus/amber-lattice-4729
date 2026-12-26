//
//  ListingComposeWizardViewModel+Private.swift
//  Pantopus
//
//  "Who can see it" on the form for a listing (`docs/product/deal-agent/17-founder-review.md`, 1.1): a public listing until somebody
//  chooses otherwise. A private match never becomes a public one by itself, whatever goes wrong: only its owner's tap changes that.
//

import Foundation

/// Kept with the form's draft, so that one that was private doesn't come back as a public one.
public enum ListingAudience: String, Codable, Sendable, Hashable {
    case everyone = "public"
    case matches = "private"
}

extension ListingComposeWizardViewModel {
    var isPrivate: Bool {
        !isEditMode && form.audience == .matches
    }

    /// Only a thing one sells or gives away. Once it is chosen the choice stays in sight, also when the switch goes off.
    var asksAudience: Bool {
        isPrivate || DealPrivateFlags.shared.isOn && !isEditMode && asksItem
    }

    /// A private match is answered with yes or no, at the price that was said.
    var priceKinds: [ListingComposePriceKind] {
        isPrivate ? [.free, .fixed] : ListingComposePriceKind.allCases
    }

    private var isGivenAway: Bool {
        form.priceKind == .free || form.category == .free
    }

    /// Why it can't go up as a private match, where that is chosen.
    var privateBlocked: AudienceBlocked? {
        guard isPrivate else { return nil }
        if let category = form.category, category.isWanted || category == .rentals { return .notForSale }
        return privately.blocked
    }

    struct AudienceKey: Equatable {
        let category: String?
        let isFree: Bool
    }

    var audienceKey: AudienceKey? {
        guard asksAudience, currentStep != .success else { return nil }
        return AudienceKey(category: form.category.map { submittedCategory(for: $0) }, isFree: isGivenAway)
    }

    func readAudience() async {
        guard let key = audienceKey else { return }
        await privately.readChoices(category: key.category, isFree: key.isFree)
    }

    /// Not while something is on its way: what is said of it has to be what was sent.
    var canChooseAudience: Bool {
        !isSubmitting && !privately.isSending
    }

    func choose(_ audience: ListingAudience) {
        guard audience != form.audience, canChooseAudience else { return }
        // What was confirmed for people it fits is proposed again, never taken along.
        if audience == .everyone { item.proposeAgain() }
        setAudience(audience)
        item.isPrivate = audience == .matches
        if audience == .matches {
            selling = nil
            if form.priceKind == .negotiable { setPriceKind(.fixed) }
        }
    }

    // MARK: What is sent

    /// Nil while there is nothing to work out: it is free, or has no price yet.
    var sumsBody: PrivateFormBody? {
        guard isPrivate, !isGivenAway, privateBlocked == nil, let category = form.category, let price = cents(form.priceAmount) else {
            return nil
        }
        return PrivateFormBody(category: submittedCategory(for: category), priceCents: price, minNetCents: cents(item.draft.least ?? ""))
    }

    private func cents(_ typed: String) -> Int? {
        DealMoney.cents(typed: typed).flatMap { $0 > 0 ? $0 : nil }
    }

    private func privateForm(photoIds: [String]) -> PrivateFormBody {
        let category = form.category ?? .goods
        return PrivateFormBody(
            title: trimmedTitle,
            description: trimmedDescription,
            category: submittedCategory(for: category),
            condition: category.requiresCondition ? form.condition?.rawValue : nil,
            free: isGivenAway,
            priceCents: isGivenAway ? nil : cents(form.priceAmount),
            minNetCents: isGivenAway ? nil : cents(item.draft.least ?? ""),
            photoFileIds: photoIds,
            item: item.privateBody,
            pickupWindows: item.draft.pickup.map(\.window),
            allowRunner: privately.allowsRunner,
            accessKind: item.draft.handsOver == true ? "person_present" : "porch_pickup"
        )
    }

    // MARK: Its review

    func readPrivate() async {
        guard isPrivate, currentStep == .review else { return }
        if let id = await privately.read(photos: form.photos, form: { privateForm(photoIds: $0) }) { isUp(id) }
    }

    func putUpPrivately() async {
        if let id = await privately.putUp() { isUp(id) }
    }

    private func isUp(_ id: String) {
        privateId = id
        transition(to: .success)
    }

    /// True when nothing of this form is up as a private match. What a press began and nobody could confirm is looked up first.
    func isNowherePrivately() async -> Bool {
        switch await privately.settle() {
        case .nothing: return true
        case let .isUp(id):
            setAudience(.matches)
            isUp(id)
            errorMessage = "It had gone up as a private match already, so nothing was posted for everyone. "
                + "To make it public, take it down on its page first."
        case .unknown:
            errorMessage = DealWords.unsure
        }
        return false
    }

    /// To the part of the form a problem is about.
    func fix(_ field: String?) {
        let place = Self.place(of: field)
        if form.entryMode == .snap {
            transition(to: .titleCategory)
        } else {
            transition(to: place.step)
        }
        item.stoppedAt = DealProblemPlace(id: place.row, words: "", tries: (item.stoppedAt?.tries ?? 0) + 1)
    }

    private static func place(of field: String?) -> (step: ListingComposeStep, row: String) {
        switch field {
        case "photo_file_ids": (.photos, "listing.at.photos")
        case "title", "category": (.titleCategory, "listing.at.category")
        case "condition", "description", "item": (.conditionDescription, "listing.at.audience")
        case "min_net_cents", "floor_cents": (.price, "item.at.least")
        case "pickup_windows", "access_kind": (.price, "item.at.pickup")
        default: (.price, "listing.at.price")
        }
    }
}
