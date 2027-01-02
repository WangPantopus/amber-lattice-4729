//
//  OrderDeliveryDTOs.swift
//  Pantopus
//
//  An order the shop brings itself, after it was placed: where it is, what bringing it costs, and where it goes. The address is asked for
//  by
//  itself, is never kept on the phone, and printed, in a log or a crash report it says nothing.
//

import Foundation

/// `delivery` on an order, for its buyer and for the shop; each side reads its own keys. Nil for an order that is picked up.
public struct OrderDeliveryDTO: Decodable, Sendable, Hashable {
    public enum State: String, Sendable, Hashable {
        /// At the shop, on its way, back at the shop, or over.
        case here, out, back, done
    }

    public let state: State
    public let leftAt: String?
    public let backAt: String?
    /// "Nobody was there".
    public let whyText: String?
    /// "Left at the door".
    public let howText: String?
    /// They came for it at the shop after all.
    public let isCollected: Bool
    public let deliveredAt: String?
    public let isLate: Bool
    /// It is being cancelled at this moment: nobody brings it any more.
    public let isCalledOff: Bool
    public let leftOut: [LeftOut]
    /// The photo it was left at the door with; the buyer hears of it once it is delivered.
    public let proof: OrderDeliveryProofDTO?
    /// What was packed, and the number it was sealed with; the buyer hears of it once it is delivered.
    public let seal: OrderSealDTO?

    // The buyer's.

    /// What to know or do now, in the server's words.
    public let line: String?
    public let canChangeAddress: Bool

    // The shop's.

    /// How many steps it has taken: goes back with the next one, so that an old screen changes nothing.
    public let rev: Int
    /// How often it left: a photo at the door is of one trip.
    public let trips: Int
    /// Who has it, or had it last.
    public let by: Person?
    public let hasAddress: Bool
    /// The customer changed where it goes, and nobody has left with it since.
    public let isAddressChanged: Bool
    /// Cancelled while somebody had it with them.
    public let isToBringBack: Bool
    /// This shop seals what it brings, and this one can't leave yet.
    public let needsSeal: Bool

    /// What isn't in it, and what became of its money ("$7.99 back").
    public struct LeftOut: Decodable, Sendable, Hashable {
        public let items: [Item]
        public let text: String?

        public struct Item: Decodable, Sendable, Hashable {
            public let lineId: String
            public let name: String
            public let quantity: Int

            private enum CodingKeys: String, CodingKey {
                case name, quantity
                case lineId = "line_id"
            }
        }

        /// "1 × Wildflower honey, 2 × Jam".
        public var words: String {
            items.map { "\($0.quantity) \u{00D7} \($0.name)" }.joined(separator: ", ")
        }
    }

    public struct Person: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let firstName: String

        private enum CodingKeys: String, CodingKey {
            case id
            case firstName = "first_name"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case state, how, line, rev, by, proof, seal, trips
        case leftAt = "left_at"
        case backAt = "back_at"
        case whyText = "why_text"
        case howText = "how_text"
        case deliveredAt = "delivered_at"
        case isLate = "is_late"
        case isCalledOff = "is_called_off"
        case leftOut = "left_out"
        case canChangeAddress = "can_change_address"
        case hasAddress = "has_address"
        case isAddressChanged = "address_changed"
        case isToBringBack = "to_bring_back"
        case needsSeal = "needs_seal"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = c.lenient(String.self, forKey: .state).flatMap(State.init(rawValue:)) ?? .here
        leftAt = c.lenient(String.self, forKey: .leftAt)
        backAt = c.lenient(String.self, forKey: .backAt)
        whyText = c.lenient(String.self, forKey: .whyText)
        howText = c.lenient(String.self, forKey: .howText)
        isCollected = c.lenient(String.self, forKey: .how) == "collected"
        deliveredAt = c.lenient(String.self, forKey: .deliveredAt)
        isLate = c.lenient(Bool.self, forKey: .isLate) ?? false
        isCalledOff = c.lenient(Bool.self, forKey: .isCalledOff) ?? false
        leftOut = c.lossyList(LeftOut.self, forKey: .leftOut)
        proof = c.lenient(OrderDeliveryProofDTO.self, forKey: .proof)
        seal = c.lenient(OrderSealDTO.self, forKey: .seal)
        line = c.lenient(String.self, forKey: .line)
        canChangeAddress = c.lenient(Bool.self, forKey: .canChangeAddress) ?? false
        rev = c.lenient(Int.self, forKey: .rev) ?? 0
        trips = c.lenient(Int.self, forKey: .trips) ?? 0
        by = c.lenient(Person.self, forKey: .by)
        hasAddress = c.lenient(Bool.self, forKey: .hasAddress) ?? false
        isAddressChanged = c.lenient(Bool.self, forKey: .isAddressChanged) ?? false
        isToBringBack = c.lenient(Bool.self, forKey: .isToBringBack) ?? false
        needsSeal = c.lenient(Bool.self, forKey: .needsSeal) ?? false
    }

    /// How many of a line are still to be brought.
    func left(of line: StorefrontOrderLineDTO) -> Int {
        max(0, line.quantity - leftOut.flatMap(\.items).filter { $0.lineId == line.id }.reduce(0) { $0 + $1.quantity })
    }
}

/// What is said of the photo at the door without asking for it: never where it was taken.
public struct OrderDeliveryProofDTO: Decodable, Sendable, Hashable {
    /// When the server got it.
    public let at: String
    /// The phone's own time, for one that waited for a connection.
    public let takenAt: String?
    /// Chosen from a computer's files, so nobody knows when or where it was taken.
    public let isUpload: Bool
    /// "At the address", "Place not shared": the server's words; none for an upload.
    public let nearText: String?

    private enum CodingKeys: String, CodingKey {
        case at, source
        case takenAt = "taken_at"
        case nearText = "near_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        at = try c.decode(String.self, forKey: .at)
        takenAt = c.lenient(String.self, forKey: .takenAt)
        isUpload = c.lenient(String.self, forKey: .source) != "camera"
        nearText = c.lenient(String.self, forKey: .nearText)
    }
}

/// The photo itself, by a link that ends after ten minutes: asked for on a tap, each time anew, and never kept.
public struct OrderDeliveryPhotoDTO: Decodable, Sendable, Hashable, CustomStringConvertible, CustomDebugStringConvertible,
    CustomReflectable {
    public let proof: OrderDeliveryProofDTO
    public let url: URL
    /// Where it was taken, for the buyer alone.
    public let place: Place?

    public struct Place: Decodable, Sendable, Hashable {
        public let latitude: Double
        public let longitude: Double
    }

    private enum CodingKeys: String, CodingKey {
        case place
        case url = "photo_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        proof = try OrderDeliveryProofDTO(from: decoder)
        url = try c.decode(URL.self, forKey: .url)
        place = c.lenient(Place.self, forKey: .place)
    }

    public var description: String {
        "A photo at a door"
    }

    public var debugDescription: String {
        description
    }

    public var customMirror: Mirror {
        Mirror(self, children: [])
    }
}

/// What bringing an order cost, as it was placed; each amount and word is the server's.
public struct OrderFulfillmentDTO: Decodable, Sendable, Hashable {
    /// "Delivery"; nil for an order that is picked up, which costs nothing extra and says nothing of it.
    public let label: String?
    /// "$5.00", or "Free".
    public let feeText: String?
    public let bigItems: [BigItem]

    public struct BigItem: Decodable, Sendable, Hashable {
        /// "Big item: Garden bed kit".
        public let label: String
        public let chargeText: String

        private enum CodingKeys: String, CodingKey {
            case label, name
            case chargeText = "charge_text"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            label = c.lenient(String.self, forKey: .label) ?? "Big item: \(c.lenient(String.self, forKey: .name) ?? "")"
            chargeText = try c.decode(String.self, forKey: .chargeText)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case mode, label
        case feeText = "fee_text"
        case bigItems = "big_items"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let isPickup = c.lenient(String.self, forKey: .mode) == FulfillmentWay.pickup.rawValue
        label = isPickup ? nil : c.lenient(String.self, forKey: .label) ?? "Delivery"
        feeText = c.lenient(String.self, forKey: .feeText)
        bigItems = c.lossyList(BigItem.self, forKey: .bigItems)
    }
}

// MARK: - Where it goes

/// Where an order goes. In memory for as long as it is on the screen, and nowhere else.
public struct OrderAddressDTO: Codable, Sendable, Hashable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    public var recipient: String
    public var street: String
    public var unit: String?
    public var city: String
    public var state: String
    public var zip: String
    public var phone: String?
    /// How to get in, or where to leave it.
    public var wayIn: String?

    /// "2417 Cedar Hollow Lane, Unit B".
    public var streetLine: String {
        [street, unit].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// "Camas, WA 98607".
    public var cityLine: String {
        "\(city), \(state) \(zip)"
    }

    public var description: String {
        "An address"
    }

    public var debugDescription: String {
        description
    }

    public var customMirror: Mirror {
        Mirror(self, children: [])
    }

    private enum CodingKeys: String, CodingKey {
        case recipient, street, unit, city, state, zip, phone
        case wayIn = "way_in"
    }
}

public struct OrderAddressResponse: Decodable, Sendable, Hashable {
    /// Nil once it was removed, or while this person may not see it.
    public let address: OrderAddressDTO?
    public let removedAt: String?

    private enum CodingKeys: String, CodingKey {
        case address
        case removedAt = "removed_at"
    }
}

// MARK: - The shop's steps

/// `POST …/orders/:orderId/delivery`.
struct OrderDeliveryStepBody: Encodable {
    enum Step: String, Encodable {
        case leave, back, done
        case handOn = "hand_on"
    }

    /// Why it came back; `notLeft`: that it left was a slip.
    enum Why: String, Encodable, CaseIterable {
        case nobodyThere = "nobody_there"
        case wrongAddress = "wrong_address"
        case notTaken = "not_taken"
        case other
        case notLeft = "not_left"
    }

    enum How: String, Encodable {
        case handed, collected
        case atDoor = "at_door"
    }

    /// How the seal is at the door. Broken is no failure; it is written down.
    enum Seal: String, Codable {
        case unbroken, broken
    }

    let step: Step
    /// The order's `rev` on the screen the step was taken from.
    let seen: Int
    var by: String?
    var why: Why?
    var how: How?
    /// For one that left with a seal.
    var seal: Seal?
}

/// Who on the team can bring an order.
struct OrderDeliveryPeopleResponse: Decodable {
    let people: [Person]

    struct Person: Decodable, Identifiable {
        let id: String
        let firstName: String
        let isYou: Bool

        private enum CodingKeys: String, CodingKey {
            case id
            case firstName = "first_name"
            case isYou = "is_you"
        }
    }
}

/// `POST …/orders/:orderId/left-out`: what isn't in it. The same `requestId` finishes the same one.
struct OrderLeftOutBody: Encodable, Equatable {
    struct Item: Encodable, Equatable {
        let id: String
        let quantity: Int
    }

    let items: [Item]
    let requestId: String
    /// How often something was left out by what the screen showed: refused where a colleague did so meanwhile.
    let seenLeftOut: Int
    /// Only asked what it comes to: nothing is written, and nothing goes back.
    var isPreview = false

    private enum CodingKeys: String, CodingKey {
        case items
        case requestId = "client_request_id"
        case seenLeftOut = "seen_left_out"
        case isPreview = "preview"
    }
}

/// What was, or would be, given back for it.
struct OrderLeftOutRefund: Decodable {
    let status: String
    let amountCents: Int
    let amountText: String
    /// Why it didn't go back.
    let text: String?

    private enum CodingKeys: String, CodingKey {
        case status, text
        case amountCents = "amount_cents"
        case amountText = "amount_text"
    }
}

struct OrderLeftOutResponse: Decodable {
    let order: BusinessOrderDTO
    let refund: OrderLeftOutRefund?
}

/// The answer to a preview: only its amount is read.
struct OrderLeftOutPreview: Decodable {
    let refund: OrderLeftOutRefund
}

public extension StorefrontTime {
    /// "3:10 PM" today, else with its day: "Dec 29, 3:10 PM".
    static func moment(_ date: Date, in zone: TimeZone? = nil) -> String {
        var calendar = Calendar.current
        if let zone { calendar.timeZone = zone }
        guard !calendar.isDateInToday(date) else { return clock(date, in: zone) }
        var day = Date.FormatStyle.dateTime.month(.abbreviated).day()
        if let zone { day.timeZone = zone }
        return "\(date.formatted(day)), \(clock(date, in: zone))"
    }
}
