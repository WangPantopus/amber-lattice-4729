//
//  CrewDayGroupDTOs.swift
//  Pantopus
//
//  Homes that reserved before a crew's yes, as their crew reads them (`backend/services/crewDay/tripGroups.js`).
//

import Foundation

/// Whether homes can reserve this offer at all, and how many did. One alone gives no number, so the text may be null: that
/// it is in the answer already says that homes may be on the day the moment it opens.
struct CrewDayReservedDTO: Decodable, Hashable {
    var isPossible = false
    var text: String?

    init(isPossible: Bool = false, text: String? = nil) {
        (self.isPossible, self.text) = (isPossible, text)
    }

    init(from decoder: any Decoder) throws {
        (isPossible, text) = try (true, decoder.singleValueContainer().decode(String?.self))
    }
}

extension KeyedDecodingContainer {
    func decode(_: CrewDayReservedDTO.Type, forKey key: Key) throws -> CrewDayReservedDTO {
        contains(key) ? CrewDayReservedDTO(isPossible: true, text: try? decodeIfPresent(String.self, forKey: key)) : CrewDayReservedDTO()
    }
}

/// The homes that reserved and are with a crew for its yes. No name and no address before the day is open.
struct CrewDayGroupDTO: Decodable, Hashable {
    struct Work: Decodable, Hashable {
        @Kept var label: String
        @Kept var homes: Int
    }

    struct Short: Decodable, Hashable {
        @KeptPart var untilText: String?

        private enum CodingKeys: String, CodingKey {
            case untilText = "until_text"
        }
    }

    struct Can: Decodable, Hashable {
        @Kept var accept: Bool
        /// Come although too few are left.
        @Kept var guarantee: Bool
        @Kept var decline: Bool
    }

    /// `checking`, or `short` once a home left and nobody took its place.
    @Kept var state: String
    @Kept var title: String
    @KeptPart var text: String?
    @KeptPart var changedText: String?
    @Kept var stops: Int
    /// Which group it is: a yes names the one that was read.
    @KeptPart var version: String?
    @KeptPart var minutesText: String?
    @KeptList var work: [Work]
    @Kept var totalCents: Int
    @KeptPart var netText: String?
    @KeptPart var answerByText: String?
    @KeptPart var short: Short?
    @KeptPart var can: Can?

    private enum CodingKeys: String, CodingKey {
        case state, title, text, stops, version, work, short, can
        case changedText = "changed_text"
        case minutesText = "minutes_text"
        case totalCents = "total_cents"
        case netText = "net_text"
        case answerByText = "answer_by_text"
    }
}
