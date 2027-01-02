//
//  StorefrontProblem.swift
//  Pantopus
//
//  Why a bag can't be ordered as it is, in words, and what puts it right (Wave D, wire contract §2). The same codes
//  come as a preview's `warnings` and as the refusal of an order.
//

import Foundation

struct StorefrontProblem: Equatable {
    enum Fix: Equatable {
        case payByCard
        case payAtPickup
        case takeOutSoldOut
        case verify
        /// Closed now: pick it up later.
        case schedule
    }

    let code: StorefrontRefusalCode?
    let text: String
    var fix: Fix?
    /// The lines that can't be had, and how many there are of each.
    var short: [String: Int] = [:]
    /// Where one size of an item is short and not the whole item: each short one, and how many there are of it.
    var shortSizes: [String: [String: Int]] = [:]
    /// Those of them whose batch is over, which is not the same as sold out.
    var over: Set<String> = []
    /// What the server takes as proof to pay at pickup; a server that only knows homes doesn't say.
    var verifyWith: [String] = []
    /// The line whose options have to be chosen again.
    var chooseAgain: StorefrontRefusalDetails.Line?
    /// The one of them that is sold out, where that is why: its name and its id.
    var optionSoldOut: String?
    var soldOutOptionId: String?

    /// How many of what this line holds are left; nil where it isn't short. Where one size is short, only its lines are.
    func left(of line: StorefrontBagLine) -> Int? {
        guard let left = short[line.itemId] else { return nil }
        guard let sizes = shortSizes[line.itemId] else { return left }
        return line.options.lazy.compactMap { sizes[$0.id] }.first
    }

    func asksAgain(_ line: StorefrontBagLine) -> Bool {
        guard let chooseAgain else { return false }
        return chooseAgain.catalogItemId == line.itemId && Set(chooseAgain.modifierOptionIds) == Set(line.options.map(\.id))
    }

    /// The words for `proof`: a server that verifies phones too says so.
    func text(for proof: PickupProof?) -> String {
        guard fix == .verify, proof?.offersPhone == true else { return text }
        return text.replacingOccurrences(of: "verify your home first", with: "verify your phone or your home first")
    }

    /// Nothing the person does to the bag changes it.
    var endsHere: Bool {
        switch code {
        case .ownBusiness, .blocked, .unpublished: true
        default: false
        }
    }
}

extension StorefrontProblem {
    /// `cardTaken` and `pickupTaken`: what else the business takes, so a way on is offered only where there is one.
    static func reading(
        code raw: String?,
        message: String?,
        details: StorefrontRefusalDetails?,
        cardTaken: Bool,
        pickupTaken: Bool,
        scheduleTaken: Bool = false
    ) -> StorefrontProblem {
        let code = raw.flatMap(StorefrontRefusalCode.init(rawValue:))
        func said(_ words: String) -> String {
            guard let message, !message.isEmpty else { return words }
            return message
        }
        switch code {
        case .ownBusiness:
            return .init(code: code, text: "You can't place an order with your own business.")
        case .blocked:
            return .init(code: code, text: said("You can't order from this business right now."))
        case .unpublished:
            return .init(code: code, text: "This business isn't open on Pantopus right now.")
        case .storePaused:
            let back = StorefrontTime.date(details?.resumeAt).map { " \u{2014} back \(StorefrontTime.backWords($0))" }
            return .init(code: code, text: "Not taking orders right now\(back ?? "").")
        case .storeClosed:
            return .init(
                code: code,
                text: scheduleTaken ? "They're closed right now." :
                    said("They aren't taking orders right now. Your bag stays here for later."),
                fix: scheduleTaken ? .schedule : nil
            )
        case .outOfStock:
            return soldOut(details?.items ?? [], said: message)
        case .cannotReceive:
            return .init(
                code: code,
                text: pickupTaken
                    ? "They can't take cards yet. You can pay when you pick up."
                    : "They can't take orders yet: their payouts aren't set up.",
                fix: pickupTaken ? .payAtPickup : nil
            )
        case .pickupGuestRefused, .pickupNeedsVerification, .pickupRestricted, .pickupOverCap, .pickupLimitReached:
            var refused = pickupRefused(code, cap: details?.capText, cardTaken: cardTaken)
            refused.verifyWith = details?.verifyWith ?? []
            return refused
        case .priceChanged:
            return .init(code: code, text: "A price changed. Check the new total, then place your order.")
        case .couponInvalid:
            return .init(code: code, text: said("That coupon can't be used on this order."))
        case .notFound:
            return .init(code: code, text: "This business isn't taking orders on Pantopus.")
        default:
            return .init(
                code: code,
                text: said("Something in your bag can't be ordered. Check it and try again."),
                chooseAgain: details?.chooseAgain,
                optionSoldOut: details?.optionSoldOut,
                soldOutOptionId: details?.soldOutOptionId
            )
        }
    }

    /// Paying at the counter is refused; by card, where the business takes them, it still can be ordered.
    private static func pickupRefused(_ code: StorefrontRefusalCode?, cap: String?, cardTaken: Bool) -> StorefrontProblem {
        let card: Fix? = cardTaken ? .payByCard : nil
        switch code {
        case .pickupGuestRefused:
            return .init(code: code, text: "Sign in to pay at pickup\(cardTaken ? ", or pay by card" : "").", fix: card)
        case .pickupNeedsVerification:
            return .init(
                code: code,
                text: "To pay at pickup, verify your home first\(cardTaken ? ", or pay by card" : "").",
                fix: .verify
            )
        case .pickupRestricted:
            return .init(code: code, text: "Online card payment is required for this order.", fix: card)
        case .pickupOverCap:
            let cap = cap ?? "the limit"
            return .init(
                code: code,
                text: "Pay at pickup is up to \(cap). \(cardTaken ? "Pay by card or take something out." : "Take something out.")",
                fix: card
            )
        default:
            return .init(
                code: code,
                text: "You already have 2 orders to pay at pickup. Pick one up first\(cardTaken ? ", or pay by card" : "").",
                fix: card
            )
        }
    }

    private static func soldOut(_ items: [StorefrontRefusalDetails.Item], said: String?) -> StorefrontProblem {
        let short = Dictionary(items.map { ($0.catalogItemId, $0.available ?? 0) }) { first, _ in first }
        let names = items.compactMap(\.name)
        let over = items.compactMap(\.closed)
        // Where one size is short, the entry names it (and each of them): only those lines are.
        let sized: [(String, [String: Int])] = items.compactMap { item in
            guard let first = item.optionId else { return nil }
            let each: [(String, Int)]? = item.options?.compactMap { one in one.optionId.map { ($0, one.available ?? 0) } }
            return (item.catalogItemId, Dictionary(each ?? [(first, item.available ?? 0)]) { one, _ in one })
        }
        let text: String
        if !over.isEmpty, over.count == items.count {
            // Batches whose last moment has passed, or that were stopped: not sold out.
            text = over.joined(separator: " ")
        } else if let only = items.first, items.count == 1, (only.options?.count ?? 0) <= 1, let name = only.name {
            let left = only.available ?? 0
            text = left > 0 ? "Only \(left) of \(name) left." : "\(name) is sold out."
        } else if names.count > 1 {
            text = "\(names.dropLast().joined(separator: ", ")) and \(names.last ?? "") can't be had right now."
        } else {
            text = said ?? "Something in your bag is sold out."
        }
        let closed = Set(items.filter { $0.closed != nil }.map(\.catalogItemId))
        return .init(
            code: .outOfStock,
            text: text,
            fix: short.isEmpty ? nil : .takeOutSoldOut,
            short: short,
            shortSizes: Dictionary(sized) { first, _ in first },
            over: closed
        )
    }
}
