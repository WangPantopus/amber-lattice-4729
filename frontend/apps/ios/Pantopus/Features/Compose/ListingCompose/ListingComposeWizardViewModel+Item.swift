//
//  ListingComposeWizardViewModel+Item.swift
//  Pantopus
//
//  What a seller confirms about the item and when it changes hands (`deal_items`,
//  `docs/product/deal-agent/07-items-contract.md`, sections 3 and 4), as two parts of the form people have. With the switch off
//  the form is as it was, and nothing new is sent.
//

import Foundation

extension ListingComposeWizardViewModel {
    /// What the list of facts is about.
    struct ItemKey: Equatable {
        let category: String
        let kind: String?
        let words: String
    }

    /// Something to sell or give away. A listing that is up is asked only where the server said what it holds now.
    var asksItem: Bool {
        guard DealItemsFlags.shared.isOn, let category = form.category, !category.isWanted, category != .rentals else { return false }
        return !isEditMode || item.opened != nil
    }

    var itemKey: ItemKey? {
        guard asksItem, currentStep != .success, let category = form.category else { return nil }
        let words = [trimmedTitle, trimmedDescription].filter { !$0.isEmpty }.joined(separator: "\n")
        return ItemKey(category: submittedCategory(for: category), kind: item.draft.kind, words: words)
    }

    func readItem() async {
        guard let key = itemKey else { return }
        item.isFree = form.priceKind == .free || form.category == .free
        guard key != itemReadFor else { return }
        await item.read(category: key.category, words: key.words)
        if !Task.isCancelled { itemReadFor = key }
    }

    /// The draft from the photos brings its own suggestions; they stand until the words are changed.
    func takeFacts(fromPhotos list: ItemFactList?) {
        guard let list, let key = itemKey else { return }
        item.take(list, category: key.category)
        itemReadFor = key
    }

    /// Before the step with these parts is left, and before it is posted: what can't be right is said at its row.
    func itemIsRight() -> Bool {
        guard asksItem, [.titleCategory, .conditionDescription, .price, .review].contains(currentStep) else { return true }
        if currentStep == .titleCategory, !isSnapReviewStep { return true }
        item.isFree = form.priceKind == .free || form.category == .free
        item.isPrivate = isPrivate
        let isRight = item.check(isTrying: true)
        if !isRight, currentStep == .review {
            errorMessage = "Something in \u{201C}About this item\u{201D} or the hours isn\u{2019}t right yet."
        }
        return isRight
    }

    /// In another category the kind and its facts go with the listing itself.
    func movesItem(to category: String) -> Bool {
        asksItem && item.opened.map { $0.category != category } == true
    }

    /// The changed facts and hours of a listing that is up, before the rest of it. False when they weren't saved.
    func saveItem(listingId: String, category: String) async -> Bool {
        guard asksItem, !movesItem(to: category) else { return true }
        switch await item.save(listingId: listingId, category: category) {
        case .saved: return true
        case let .refused(words):
            errorMessage = words
            return false
        }
    }
}
