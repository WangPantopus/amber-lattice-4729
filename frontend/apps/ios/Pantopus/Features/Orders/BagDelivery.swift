//
//  BagDelivery.swift
//  Pantopus
//
//  Whether a bag is picked up, brought by the shop or shipped, to which of the person's homes, and for one brought, when. Where it
//  goes lives only while the bag is open: it goes to the server with the bag it is priced for, and is never kept on this phone. The
//  bag keeps that it is to be brought or shipped.
//

import Foundation
import Observation

@Observable
@MainActor
final class BagDelivery {
    /// One of their homes, as it is on Pantopus.
    struct Home: Identifiable, Hashable, CustomReflectable {
        let id: String
        let title: String
        let street: String
        let unit: String
        let city: String
        let state: String
        let zip: String

        /// "2417 Cedar Hollow Lane, Unit 2, Camas".
        var line: String {
            [street, unit, city].filter { !$0.isEmpty }.joined(separator: ", ")
        }

        /// Printed, it is only a home.
        nonisolated var customMirror: Mirror {
            Mirror(self, children: [])
        }
    }

    /// What is typed beside a home. The rest of the address is the home's own.
    enum Field: String, CaseIterable {
        case recipient, phone
        case wayIn = "way_in"

        /// As much as the server takes.
        var most: Int {
            switch self {
            case .recipient: 80
            case .phone: 20
            case .wayIn: 300
            }
        }
    }

    /// Something of the address the server didn't take.
    struct Refused: Equatable {
        /// Nil: it is about the home itself, not about what was typed.
        let field: Field?
        let text: String
    }

    /// Why this bag isn't brought, or shipped.
    enum Reason: String {
        case belowMinimum = "below_minimum"
        case notDeliverable = "item_not_deliverable"
        case notPickup = "item_not_pickup"
        case tooFar = "too_far"
        case distanceUnknown = "distance_unknown"
        case taxUndecided = "tax_undecided"
        case notShippable = "item_not_shippable"
        case otherState = "other_state"
        case stateUnknown = "state_unknown"
        case closed
        /// They have no home it could go to.
        case needsHome
        /// The shop has no time left.
        case noTime

        /// About the home, not the bag: another home might do.
        var isAboutHome: Bool {
            [.tooFar, .distanceUnknown, .taxUndecided, .otherState, .stateUnknown].contains(self)
        }

        /// About the bag: it goes with what is in it.
        var isAboutBag: Bool {
            [.belowMinimum, .notDeliverable, .notShippable].contains(self)
        }
    }

    struct Not: Equatable {
        /// Nil: a reason this app doesn't know yet, said in the server's words.
        var reason: Reason?
        var words: String?
        /// What the server said of the shop's delivery with it.
        var said: BagFulfillmentDTO?
        /// The way it is said of.
        var way = FulfillmentWay.delivery
    }

    /// It is to be brought or shipped, by `sentBy`.
    var isOn = false
    /// Delivery or shipping; says nothing while `isOn` is false.
    var sentBy = FulfillmentWay.delivery
    /// What the shop offers for this bag, kept while the next answer is on its way. Empty at a shop that brings nothing.
    var ways: [FulfillmentOptionDTO] = []
    /// Nil until they are read.
    var homes: [Home]?
    /// One of theirs isn't confirmed yet, and its address isn't shown to them.
    var hasWaitingHome = false
    var homesFailed = false
    private(set) var home: Home?
    /// Counts the addresses, so that something kept can say "another one" without saying which.
    private(set) var version = 0
    private(set) var typed: [Field: String] = [:]
    /// What stands in the fields until "Done".
    var draft: [Field: String] = [:]
    private(set) var isTyping = false
    private(set) var refused: Refused?
    var times: [DeliverySlotDTO] = []
    private(set) var time: DeliverySlotDTO?
    /// They picked it. One that was only the soonest is replaced without a word.
    private(set) var isTimeOwn = false
    private(set) var timeProblem: String?
    private var full: Set<String> = []
    var not: Not?
    /// Theirs, as on their account.
    @ObservationIgnored var name = ""

    /// As the bag was left. A link that names a pickup time is for a pickup.
    func restore(from bag: StorefrontBag?, pickupAt: String?) {
        sentBy = bag?.ships == true ? .shipping : .delivery
        isOn = pickupAt == nil && (bag?.delivers == true || bag?.ships == true)
    }

    func way(_ way: FulfillmentWay) -> FulfillmentOptionDTO? {
        ways.first { $0.way == way }
    }

    // MARK: - Where

    var recipient: String {
        words(.recipient) ?? name
    }

    func words(_ field: Field) -> String? {
        let words = typed[field]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return words.isEmpty ? nil : words
    }

    /// Nil until there is a home and somebody it is for.
    var address: DeliveryAddressBody? {
        guard let home, !recipient.isEmpty else { return nil }
        return .init(
            recipient: recipient,
            street: home.street,
            unit: home.unit.isEmpty ? nil : home.unit,
            city: home.city,
            state: home.state,
            zip: home.zip,
            phone: words(.phone),
            wayIn: words(.wayIn)
        )
    }

    func go(to home: Home?) {
        self.home = home
        version += 1
        refused = nil
        isTyping = false
        if home != nil, recipient.isEmpty { type() }
    }

    func type() {
        draft = typed
        if words(.recipient) == nil { draft[.recipient] = name }
        isTyping = true
    }

    /// True once what was typed can be sent.
    func done() -> Bool {
        guard draft[.recipient]?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false else {
            refused = .init(field: .recipient, text: "Enter who it is for.")
            return false
        }
        typed = draft
        isTyping = false
        refused = nil
        version += 1
        return true
    }

    func change(_ field: Field, to text: String) {
        guard draft[field] != text else { return }
        draft[field] = String(text.prefix(field.most))
        if refused?.field == field { refused = nil }
    }

    /// The server didn't take something of it: it is put right where it was typed.
    func refuse(_ field: String, saying text: String) {
        let own = Field(rawValue: field)
        if own != nil, !isTyping { type() }
        refused = .init(field: own, text: text)
    }

    // MARK: - When

    /// The times the server just sent, without those that turned out to be gone.
    func offer(_ times: [DeliverySlotDTO]) {
        self.times = times.filter { !full.contains($0.startAt) }
    }

    func pick(_ slot: DeliverySlotDTO, own: Bool) {
        time = slot
        isTimeOwn = own
        timeProblem = nil
    }

    /// It can't be had any more. One nobody had chosen goes without a word, unless they were just ordering for it.
    func loseTime(saying words: String, always: Bool = false) {
        if let time { full.insert(time.startAt) }
        timeProblem = isTimeOwn || always ? words : nil
        time = nil
        isTimeOwn = false
        times.removeAll { full.contains($0.startAt) }
    }

    /// Another order: how it goes is chosen anew.
    func startOver() {
        isOn = false
        not = nil
        home = nil
        version += 1
        typed = [:]
        draft = [:]
        isTyping = false
        refused = nil
        time = nil
        isTimeOwn = false
        timeProblem = nil
        full = []
    }
}
