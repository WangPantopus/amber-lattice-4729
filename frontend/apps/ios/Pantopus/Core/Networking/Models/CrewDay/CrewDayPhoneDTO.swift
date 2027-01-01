//
//  CrewDayPhoneDTO.swift
//  Pantopus
//
//  The number on the business's own page, for the people on the route and nobody else (`manager_phone`).
//

import Foundation

/// Shown as `text`, dialed as `number`.
struct CrewDayPhoneDTO: Codable, Hashable {
    let text: String
    let number: String
}
