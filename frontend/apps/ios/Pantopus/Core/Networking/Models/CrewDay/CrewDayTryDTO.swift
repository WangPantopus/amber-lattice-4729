//
//  CrewDayTryDTO.swift
//  Pantopus
//
//  What became of one tap that takes money or holds a sum, by its own number (`backend/services/crewDay`, "tries").
//

import Foundation

/// `try` in every answer to such a tap, also beside an error. Without `known` and `again` it says nothing, and is left out.
struct CrewDayTryDTO: Decodable, Hashable {
    @Kept var id: String
    /// Its end is certain. Until then nothing may be tapped again.
    let known: Bool
    /// Nothing of the visit is being asked any more: the page in the same answer says what there is to tap, with a new number.
    /// It turns true for every tap that has ended, however it did.
    let again: Bool
    /// `paid`, `held`, `done`, `declined`, `refused`, `needs_bank`, `void` or `asked`; any other one is no fault.
    @KeptPart var outcome: String?
    /// The server's sentence for the home; nil where the page says it all.
    @KeptPart var text: String?

    /// The one that came with a refusal.
    static func from(_ error: any Error) -> CrewDayTryDTO? {
        struct Body: Decodable {
            @KeptPart var attempt: CrewDayTryDTO?

            private enum CodingKeys: String, CodingKey {
                case attempt = "try"
            }
        }
        return MoneyErrorBody.rawBody(of: error).flatMap { try? JSONDecoder().decode(Body.self, from: Data($0.utf8)) }?.attempt
    }

    func isOf(_ number: UUID) -> Bool {
        id.lowercased() == number.uuidString.lowercased()
    }
}
