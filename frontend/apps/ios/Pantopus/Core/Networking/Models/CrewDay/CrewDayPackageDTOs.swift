//
//  CrewDayPackageDTOs.swift
//  Pantopus
//
//  A crew's available packages and a home's answers. Only the server matches them and prices the work.
//

import Foundation

struct CrewDayPackagesDTO: Decodable, Hashable {
    struct Name: Decodable, Hashable, Identifiable {
        let package: String
        let label: String
        var id: String {
            package
        }
    }

    struct Other: Decodable, Hashable {
        let label: String
        let text: String
    }

    struct Capability: Decodable, Hashable, Identifiable {
        let key: String
        let ask: String
        var id: String {
            key
        }
    }

    let on: Bool
    @KeptList var packages: [Name]
    let other: Other?
    @KeptList var can: [Capability]
    let coveredAsk: String?
    let taxText: String?
    @KeptList var proof: [CrewDayProofKey]

    private enum CodingKeys: String, CodingKey {
        case on, packages, other, can, proof
        case coveredAsk = "covered_ask"
        case taxText = "tax_text"
    }
}

struct CrewDayPackageQuestions: Decodable, Hashable {
    struct Previous: Decodable, Hashable {
        let homeId: String
        let answers: CrewDayFit

        private enum CodingKeys: String, CodingKey {
            case answers
            case homeId = "home_id"
        }
    }

    let questions: [CrewDayQuestionDTO]
    @KeptList var said: [Previous]
    let text: String
}

/// Both the invitation's price and a check at the door. A check never authorizes extra work.
struct CrewDayPackageFit: Decodable, Hashable {
    let outcome: String
    let package: String?
    let optionId: String?
    let label: String?
    let text: String?
    @Kept var reasons: [String]
    @Kept var missing: [String]
    let same: Bool?
    let moreCents: Int?
    let moreMinutes: Int?

    private enum CodingKeys: String, CodingKey {
        case outcome, package, label, text, reasons, missing, same
        case optionId = "option_id"
        case moreCents = "more_cents"
        case moreMinutes = "more_minutes"
    }
}

struct CrewDayPackageDTO: Decodable, Hashable {
    struct Answer: Decodable, Hashable, Identifiable {
        let key: String
        let ask: String
        let value: CrewDayAnswer?
        let label: String?
        var id: String {
            key
        }
    }

    let package: String
    let label: String
    let answers: [Answer]
    @Kept var reasons: [String]
    @KeptList var questions: [CrewDayQuestionDTO]

    var fit: CrewDayFit {
        var fit = CrewDayFit()
        for answer in answers {
            fit.say(answer.value, to: answer.key)
        }
        return fit
    }
}

struct CrewDayProofKey: Codable, Hashable, Identifiable {
    let key: String
    let label: String
    var id: String {
        key
    }
}

struct CrewDayProofDTO: Decodable, Hashable, Identifiable {
    let key: String
    let label: String
    @KeptList var photos: [CrewDayPhotoDTO]
    var id: String {
        key
    }
}
