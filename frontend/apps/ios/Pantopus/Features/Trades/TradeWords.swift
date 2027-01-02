//
//  TradeWords.swift
//  Pantopus
//
//  The words of a trade, read from the person who is looking (`docs/product/trades`, the drawings).
//

import Foundation

@MainActor
enum TradeWords {
    static func name(_ trade: ListingTradeDTO) -> String {
        let name = trade.otherPerson?.displayName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "The other person" : name
    }

    static func first(_ trade: ListingTradeDTO) -> String {
        guard trade.otherPerson?.displayName != nil else { return "The other person" }
        return name(trade).split(separator: " ").first.map(String.init) ?? "The other person"
    }

    /// A seller's name where the listing has one: no stand-in words.
    static func known(_ creator: GigCreator?) -> String? {
        [creator?.displayName, creator?.name].compactMap(\.self).first { !$0.isEmpty }
    }

    /// Finished because nobody answered the one who said "swapped" within 7 days: no reviews.
    static func endedAlone(_ trade: ListingTradeDTO) -> Bool {
        trade.status == "completed" && trade.finished == "no_answer"
    }

    /// Who didn't answer, under "This counts as swapped".
    static func aloneLine(_ trade: ListingTradeDTO) -> String {
        trade.swap?.saidByMe == true
            ? "\(first(trade)) didn\u{2019}t answer within 7 days"
            : "You didn\u{2019}t answer \(first(trade)) within 7 days"
    }

    static func aloneWhy(_ trade: ListingTradeDTO) -> String {
        let who = trade.swap?.saidByMe == true ? "you" : first(trade)
        return "There are no reviews, because only \(who) said that you swapped."
    }

    /// An item in a sentence, where the drawings say "the lamp": its title, with "the" unless it brings its own.
    static func the(_ thing: TradeThingDTO) -> String {
        let title = title(thing)
        let own = ["the ", "a ", "an "].contains { title.lowercased().hasPrefix($0) }
        return own ? title : "the \(title)"
    }

    static func capital(_ words: String) -> String {
        words.prefix(1).uppercased() + words.dropFirst()
    }

    static func isAre(_ count: Int) -> String {
        count > 1 ? "are" : "is"
    }

    /// Under "called off": what is on sale again, said only when everything in it is.
    static func onSaleAgain(_ trade: ListingTradeDTO) -> String {
        guard everything(trade).allSatisfy(\.isOnSale) else { return "" }
        let (mine, theirs) = (mine(trade), theirs(trade))
        return "Your \(listed(mine.map(title))) \(isAre(mine.count)) on sale again, "
            + "and so \(isAre(theirs.count)) \(listed(theirs.map(the)))."
    }

    static func cash(_ dollars: Double) -> String {
        ListingDetailViewModel.usd(dollars)
    }

    static func money(_ trade: ListingTradeDTO) -> Double? {
        trade.cashSupplement.flatMap { $0 > 0 ? $0 : nil }
    }

    static func title(_ thing: TradeThingDTO) -> String {
        thing.title ?? "An item that was deleted"
    }

    static func listed(_ words: [String]) -> String {
        guard words.count > 1, let last = words.last else { return words.first ?? "" }
        return "\(words.dropLast().joined(separator: ", ")) and \(last)"
    }

    /// What the proposer gives: the items in the order they were offered, then the money.
    static func offered(_ trade: ListingTradeDTO) -> String {
        listed(trade.offeredListings.map(title) + (money(trade).map { [cash($0)] } ?? []))
    }

    static func mine(_ trade: ListingTradeDTO) -> [TradeThingDTO] {
        trade.isMine ? trade.offeredListings : [trade.targetListing]
    }

    static func theirs(_ trade: ListingTradeDTO) -> [TradeThingDTO] {
        trade.isMine ? [trade.targetListing] : trade.offeredListings
    }

    static func everything(_ trade: ListingTradeDTO) -> [TradeThingDTO] {
        [trade.targetListing] + trade.offeredListings
    }

    /// Something in it can't be had now: a yes would be refused.
    static func isGone(_ trade: ListingTradeDTO) -> Bool {
        trade.status == "proposed" && everything(trade).contains { !$0.isOnSale }
    }

    static func price(_ thing: TradeThingDTO) -> String {
        if thing.title == nil { return "Not available any more" }
        if thing.isFree == true { return "Free" }
        guard let price = thing.price, price > 0 else { return "" }
        return "Asking \(cash(price))"
    }

    static func day(_ iso: String?) -> String {
        guard let date = PlanTime.parse(iso) else { return "" }
        return date.formatted(.dateTime.month(.wide).day().year().locale(Locale(identifier: "en_US")))
    }

    static func ago(_ iso: String?) -> String {
        guard let date = PlanTime.parse(iso) else { return "" }
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .full
        formatter.locale = Locale(identifier: "en_US")
        return formatter.localizedString(for: date, relativeTo: Date())
    }

    /// The chat with the other one, with this item as its topic.
    static func chat(_ trade: ListingTradeDTO) -> InboxConversationDestination? {
        guard let person = trade.otherPerson?.personId else { return nil }
        let title = title(trade.targetListing)
        return InboxConversationDestination(
            mode: .person(otherUserId: person),
            displayName: name(trade),
            initials: initials(name(trade)),
            identityKind: nil,
            verified: false,
            initialTopic: ChatInitialTopic(topicType: "listing", topicRefId: trade.targetListing.id, title: title)
        )
    }

    static func initials(_ name: String) -> String {
        name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    }
}
