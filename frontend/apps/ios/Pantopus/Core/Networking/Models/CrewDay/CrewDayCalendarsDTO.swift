//
//  CrewDayCalendarsDTO.swift
//  Pantopus
//
//  Only the state of a connection and whose time it covers. A provider's events never reach the app.
//

import Foundation

struct CrewDayCalendarsDTO: Decodable, Hashable {
    struct Provider: Decodable, Hashable, Identifiable {
        let key: String
        let label: String
        let open: Bool
        let text: String
        var id: String {
            key
        }
    }

    struct Team: Decodable, Hashable, Identifiable {
        let id: String
        let name: String
    }

    struct MayConnect: Decodable, Hashable {
        let myself: Bool
        let teams: [Team]
    }

    struct Connection: Decodable, Hashable, Identifiable {
        struct Actions: Decodable, Hashable {
            let refresh: Bool
            let connectAgain: Bool
            let disconnect: Bool

            private enum CodingKeys: String, CodingKey {
                case refresh, disconnect
                case connectAgain = "connect_again"
            }
        }

        struct PersonOrTeam: Decodable, Hashable {
            let id: String
            let kind: String
            let name: String
        }

        let id: String
        let provider: String
        let label: String
        let owner: PersonOrTeam
        let mine: Bool
        let state: String
        let title: String
        let text: String
        let readText: String
        let can: Actions

        private enum CodingKeys: String, CodingKey {
            case id, provider, label, mine, state, title, text, can
            case owner = "for"
            case readText = "read_text"
        }
    }

    let on: Bool
    let businessId: String?
    let canEdit: Bool?
    let privacyText: String?
    let mayConnect: MayConnect?
    let providers: [Provider]?
    let calendars: [Connection]?

    private enum CodingKeys: String, CodingKey {
        case on, calendars, providers
        case canEdit = "can_edit"
        case businessId = "business_id"
        case privacyText = "privacy_text"
        case mayConnect = "may_connect"
    }

    func showsCalendars(for business: String) -> Bool {
        on && businessId == business && canEdit != nil && providers != nil && calendars != nil && mayConnect != nil
    }

    var visible: [Connection] {
        (calendars ?? []).filter { canEdit == true || $0.mine }
    }
}

struct CrewDayCalendarStart: Decodable {
    let authorizeURL: String

    private enum CodingKeys: String, CodingKey {
        case authorizeURL = "authorize_url"
    }
}
