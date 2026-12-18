//
//  ProfileAskDTOs.swift
//  Pantopus
//
//  Ask the record (CONTRACT P5.3, board 16): the box read when the screen opens, and one answer. Server
//  backend/services/profilePage/ask.js (`askBox`, `ask`); routes `GET | POST /api/profile-page/:username/ask` and
//  `/id/:id/ask` in backend/routes/profilePage.js.
//

import Foundation

/// The box: the intro, the placeholder, up to three suggested questions and the questions left today.
public struct ProfileAskBoxDTO: Decodable, Sendable, Hashable {
    public let intro: String
    public let placeholder: String
    public let suggestions: [String]
    public let leftToday: Int
    public let of: Int
    public let maxChars: Int

    enum CodingKeys: String, CodingKey {
        case intro, placeholder, suggestions, of
        case leftToday = "left_today"
        case maxChars = "max_chars"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        intro = (try? c.decode(String.self, forKey: .intro)) ?? ""
        placeholder = (try? c.decode(String.self, forKey: .placeholder)) ?? ""
        suggestions = (try? c.decodeIfPresent([String].self, forKey: .suggestions)) ?? []
        leftToday = (try? c.decode(Int.self, forKey: .leftToday)) ?? 0
        of = (try? c.decode(Int.self, forKey: .of)) ?? 20
        maxChars = (try? c.decode(Int.self, forKey: .maxChars)) ?? 200
    }
}

/// One answer: a section per thing asked about, each with the lines it used, exactly as the asker's page shows them.
public struct ProfileAskAnswerDTO: Decodable, Sendable, Hashable {
    public struct Section: Decodable, Sendable, Hashable {
        /// "Decks: two on record." or "Decks: nothing on Maria's record."
        public let text: String
        public let lines: [ProfilePageLineDTO]

        enum CodingKeys: String, CodingKey {
            case text, lines
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            text = (try? c.decode(String.self, forKey: .text)) ?? ""
            lines = ((try? c.decodeIfPresent([Lossy<ProfilePageLineDTO>].self, forKey: .lines)) ?? []).compactMap(\.value)
        }
    }

    public let question: String
    public let sections: [Section]
    /// Nothing on the record answers it.
    public let nothing: Bool
    /// "Said lines were left out. Ask for them and they come back marked as said." when some were; else nil.
    public let note: String?
    /// The day it was answered (`YYYY-MM-DD`, Pacific).
    public let answeredOn: String?
    public let leftToday: Int
    public let of: Int

    enum CodingKeys: String, CodingKey {
        case question, sections, nothing, note, of
        case answeredOn = "answered_on"
        case leftToday = "left_today"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        question = (try? c.decode(String.self, forKey: .question)) ?? ""
        sections = ((try? c.decodeIfPresent([Lossy<Section>].self, forKey: .sections)) ?? []).compactMap(\.value)
        nothing = (try? c.decode(Bool.self, forKey: .nothing)) ?? false
        note = try? c.decodeIfPresent(String.self, forKey: .note)
        answeredOn = try? c.decodeIfPresent(String.self, forKey: .answeredOn)
        leftToday = (try? c.decode(Int.self, forKey: .leftToday)) ?? 0
        of = (try? c.decode(Int.self, forKey: .of)) ?? 20
    }
}

/// The body of `POST …/ask`.
public struct ProfileAskBody: Encodable, Sendable {
    public let question: String
    public let includeSaid: Bool

    enum CodingKeys: String, CodingKey {
        case question
        case includeSaid = "include_said"
    }
}
