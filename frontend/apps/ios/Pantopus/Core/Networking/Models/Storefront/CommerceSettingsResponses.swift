//
//  CommerceSettingsResponses.swift
//  Pantopus
//
//  What the server answers when a shop's settings, or what people can order there, were changed.
//

import Foundation

/// `{ updated, commerce_settings }` from `POST …/catalog/items/orderable`.
public struct ItemsMadeOrderableResponse: Decodable, Sendable, Hashable {
    public let updated: Int
    public let settings: CommerceSettingsDTO

    private enum CodingKeys: String, CodingKey {
        case updated
        case settings = "commerce_settings"
    }
}

/// `{ commerce_settings }` from `PATCH …/commerce-settings`.
public struct CommerceSettingsResponse: Decodable, Sendable, Hashable {
    public let settings: CommerceSettingsDTO

    private enum CodingKeys: String, CodingKey {
        case settings = "commerce_settings"
    }
}
