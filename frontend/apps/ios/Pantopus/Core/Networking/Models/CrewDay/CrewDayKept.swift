//
//  CrewDayKept.swift
//  Pantopus
//
//  How a Crew Day answer is read: every word, amount and list of actions is the server's, and it may send more or less
//  than this build knows. A field that is missing or of another kind reads as empty, and one row that can't be read
//  leaves the others, so an answer never fails a whole screen.
//

import Foundation

/// What a field reads as when the answer has nothing for it.
protocol CrewDayBlank {
    static var blank: Self { get }
}

extension String: CrewDayBlank {
    static let blank = ""
}

extension Bool: CrewDayBlank {
    static let blank = false
}

extension Int: CrewDayBlank {
    static let blank = 0
}

extension Double: CrewDayBlank {
    static let blank = 0.0
}

extension Array: CrewDayBlank {
    static var blank: [Element] {
        []
    }
}

/// A field of an answer, blank where the answer has none.
@propertyWrapper
struct Kept<Value: Decodable & Hashable & Sendable & CrewDayBlank>: Decodable, Hashable {
    var wrappedValue: Value

    init(wrappedValue: Value) {
        self.wrappedValue = wrappedValue
    }

    init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        wrappedValue = (try? container.decode(Value.self)) ?? .blank
    }
}

/// A list whose rows are read one by one: one that can't be read is left out.
@propertyWrapper
struct KeptList<Row: Decodable & Hashable & Sendable>: Decodable, Hashable {
    var wrappedValue: [Row]

    private struct Tried: Decodable {
        let row: Row?

        init(from decoder: any Decoder) throws {
            row = try? Row(from: decoder)
        }
    }

    init(wrappedValue: [Row]) {
        self.wrappedValue = wrappedValue
    }

    init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        wrappedValue = ((try? container.decode([Tried].self)) ?? []).compactMap(\.row)
    }
}

/// An optional part of an answer: nil where it is missing, null or can't be read.
@propertyWrapper
struct KeptPart<Part: Decodable & Hashable & Sendable>: Decodable, Hashable {
    var wrappedValue: Part?

    init(wrappedValue: Part?) {
        self.wrappedValue = wrappedValue
    }

    init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        wrappedValue = container.decodeNil() ? nil : try? container.decode(Part.self)
    }
}

extension KeyedDecodingContainer {
    func decode<Value>(_: Kept<Value>.Type, forKey key: Key) throws -> Kept<Value> {
        try decodeIfPresent(Kept<Value>.self, forKey: key) ?? Kept(wrappedValue: .blank)
    }

    func decode<Row>(_: KeptList<Row>.Type, forKey key: Key) throws -> KeptList<Row> {
        try decodeIfPresent(KeptList<Row>.self, forKey: key) ?? KeptList(wrappedValue: [])
    }

    func decode<Part>(_: KeptPart<Part>.Type, forKey key: Key) throws -> KeptPart<Part> {
        try decodeIfPresent(KeptPart<Part>.self, forKey: key) ?? KeptPart(wrappedValue: nil)
    }
}
