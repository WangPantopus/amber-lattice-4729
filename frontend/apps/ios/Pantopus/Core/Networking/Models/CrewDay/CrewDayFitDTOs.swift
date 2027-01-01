//
//  CrewDayFitDTOs.swift
//  Pantopus
//
//  What a home is asked for each kind of work, in the server's words and order (`GET /api/crew-days/questions`), and what it
//  answered. "Not sure" is an answer; a question nobody answered isn't in there at all.
//

import Foundation

/// A word, a number or yes/no. It goes back as it came.
enum CrewDayAnswer: Codable, Hashable {
    case isTrue(Bool)
    case number(Int)
    case word(String)

    init(from decoder: any Decoder) throws {
        let box = try decoder.singleValueContainer()
        if let value = try? box.decode(Bool.self) {
            self = .isTrue(value)
        } else if let value = try? box.decode(Int.self) {
            self = .number(value)
        } else {
            self = try .word(box.decode(String.self))
        }
    }

    func encode(to encoder: any Encoder) throws {
        var box = encoder.singleValueContainer()
        switch self {
        case let .isTrue(value): try box.encode(value)
        case let .number(value): try box.encode(value)
        case let .word(value): try box.encode(value)
        }
    }
}

struct CrewDayQuestionDTO: Decodable, Hashable, Identifiable {
    struct Option: Decodable, Hashable {
        let value: CrewDayAnswer
        @Kept var label: String
    }

    let key: String
    @Kept var ask: String
    @KeptList var options: [Option]

    var id: String {
        key
    }
}

struct CrewDayQuestionsDTO: Decodable, Hashable {
    struct Service: Decodable, Hashable {
        let service: String
        @KeptList var questions: [CrewDayQuestionDTO]
    }

    let services: [Service]
}

/// What helps a crew tell which visits go together.
struct CrewDayFit: Codable, Hashable {
    /// By the question's key. A key that is there without an answer is "Not sure".
    private(set) var said: [String: CrewDayAnswer?] = [:]
    /// `any`, `weekday` or `weekend`.
    var days: String?

    private struct Key: CodingKey {
        let stringValue: String
        let intValue: Int? = nil

        init(stringValue: String) {
            self.stringValue = stringValue
        }

        init?(intValue _: Int) {
            nil
        }
    }

    private static let daysKey = "days"

    init() {}

    init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: Key.self)
        days = try? box.decode(String.self, forKey: Key(stringValue: Self.daysKey))
        for key in box.allKeys where key.stringValue != Self.daysKey {
            if (try? box.decodeNil(forKey: key)) == true {
                said.updateValue(nil, forKey: key.stringValue)
            } else if let answer = try? box.decode(CrewDayAnswer.self, forKey: key) {
                said.updateValue(answer, forKey: key.stringValue)
            }
        }
    }

    func encode(to encoder: any Encoder) throws {
        var box = encoder.container(keyedBy: Key.self)
        try box.encodeIfPresent(days, forKey: Key(stringValue: Self.daysKey))
        for (key, answer) in said {
            // Said as null: left out, an earlier answer would stand.
            if let answer {
                try box.encode(answer, forKey: Key(stringValue: key))
            } else {
                try box.encodeNil(forKey: Key(stringValue: key))
            }
        }
    }

    /// `nil` asks about "Not sure".
    func isSaid(_ answer: CrewDayAnswer?, to key: String) -> Bool {
        guard let given = said[key] else { return false }
        return given == answer
    }

    mutating func say(_ answer: CrewDayAnswer?, to key: String) {
        said.updateValue(answer, forKey: key)
    }

    /// Another kind of work, or another home: what was said held for the first one only.
    mutating func askAnew() {
        said = [:]
    }
}
