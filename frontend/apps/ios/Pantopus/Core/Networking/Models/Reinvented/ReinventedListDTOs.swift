//
//  ReinventedListDTOs.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 1, the one Pulse tab (CONTRACT 6a): `GET /api/reinvented/list` mixes the Moments and posts
//  a reader may see, by reach, chip and cursor, with the distance bands. Only for a reader whose switch is on (else
//  `403 PULSE_REINVENTED_OFF`); an older server answers 404, and the app goes back to today's Pulse.
//

import Foundation

/// One page of the list.
public struct ReinventedListResponse: Decodable, Sendable {
    public let reach: String
    public let miles: Int?
    /// The town's name, to the reader only ("Camas").
    public let placeLabel: String?
    /// The chips this reach and place have something for, `all` first; nil on later pages.
    public let chips: [String]?
    public let bands: [ReinventedBandDTO]
    public let items: [ReinventedListItemDTO]
    public let nextCursor: String?
    /// "Caught up on your circle. Keep exploring?" on the last page.
    public let end: String?
    /// Around me with no place at all: ask for one, as today's Pulse does.
    public let needsPlace: Bool
    /// With the map's box (CONTRACT 11a), first page: how many things the box holds; nil otherwise or on an older server.
    public let count: Int?
    /// The map's cap was reached: more are there than it draws.
    public let countMore: Bool
    /// Around me's first page (2026-11-29): how many posts and Moments without a place the reader's people have for them;
    /// nil on later pages, other reaches or an older server. `noPlaceCountMore` when the count stopped at its cap.
    public let noPlaceCount: Int?
    public let noPlaceCountMore: Bool

    private enum CodingKeys: String, CodingKey {
        case reach, miles, place, chips, bands, items, end, count
        case nextCursor = "next_cursor"
        case needsPlace = "needs_place"
        case countMore = "count_more"
        case noPlaceCount = "no_place_count"
        case noPlaceCountMore = "no_place_count_more"
    }

    private enum PlaceKeys: String, CodingKey { case label }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        reach = (try? c.decodeIfPresent(String.self, forKey: .reach)) ?? "around"
        miles = try? c.decodeIfPresent(Int.self, forKey: .miles)
        placeLabel = (try? c.nestedContainer(keyedBy: PlaceKeys.self, forKey: .place))
            .flatMap { try? $0.decodeIfPresent(String.self, forKey: .label) }
        chips = try? c.decodeIfPresent([String].self, forKey: .chips)
        bands = (try? c.decodeIfPresent(LossyList<ReinventedBandDTO>.self, forKey: .bands))?.items ?? []
        items = (try? c.decodeIfPresent(LossyList<ReinventedListItemDTO>.self, forKey: .items))?.items ?? []
        nextCursor = try? c.decodeIfPresent(String.self, forKey: .nextCursor)
        end = try? c.decodeIfPresent(String.self, forKey: .end)
        needsPlace = (try? c.decodeIfPresent(Bool.self, forKey: .needsPlace)) ?? false
        count = try? c.decodeIfPresent(Int.self, forKey: .count)
        countMore = (try? c.decodeIfPresent(Bool.self, forKey: .countMore)) ?? false
        noPlaceCount = try? c.decodeIfPresent(Int.self, forKey: .noPlaceCount)
        noPlaceCountMore = (try? c.decodeIfPresent(Bool.self, forKey: .noPlaceCountMore)) ?? false
    }
}

/// `GET /api/reinvented/nearest` (2026-11-29): a box fitting the nearest group of things the reader's map would show,
/// and a round distance to the nearest (`within` the 25 or 100 miles looked in); `box` nil when there are none.
public struct ReinventedNearestResponse: Decodable, Sendable {
    public struct Box: Decodable, Sendable, Hashable {
        public let south: Double
        public let west: Double
        public let north: Double
        public let east: Double
    }

    public let box: Box?
    public let miles: Int?
    public let within: Int?
    /// Set when the server widened time (`week` or `all`) from a quiet Live view before flying farther away.
    public let time: String?
}

/// A distance band: `{ "band": "town", "label": "Camas" }`.
public struct ReinventedBandDTO: Decodable, Sendable, Hashable {
    public let band: String
    public let label: String
}

/// One item: a Moment that fades, or a post that stays, each as today's screens already decode it.
public struct ReinventedListItemDTO: Decodable, Sendable, Identifiable {
    public enum Content: Sendable {
        case moment(MomentDTO)
        case post(FeedPostDTO)
    }

    public let id: String
    public let band: String?
    public let content: Content
    /// A Moment its author kept ("Keep this?", CONTRACT 6d): drawn as a post that stays.
    public let kept: Bool
    /// A post's travel (CONTRACT 8f): passed on, carried here, an Eyes-on Ask's window; whose it is.
    public let travel: ReinventedTravelDTO?
    /// A post with a stamp, playable items or dots placed in the Studio (switch on): they belong to its first photo.
    public let placed: Bool

    private enum CodingKeys: String, CodingKey {
        case type, id, band, moment, post, kept
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        band = try? c.decodeIfPresent(String.self, forKey: .band)
        kept = (try? c.decodeIfPresent(Bool.self, forKey: .kept)) ?? false
        travel = try? c.decodeIfPresent(ReinventedTravelDTO.self, forKey: .post)
        placed = (try? c.decodeIfPresent(ReinventedPostPlacedDTO.self, forKey: .post))?.any ?? false
        switch try c.decode(String.self, forKey: .type) {
        case "moment": content = try .moment(c.decode(MomentDTO.self, forKey: .moment))
        case "post": content = try .post(c.decode(FeedPostDTO.self, forKey: .post))
        default: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "Unknown item type")
        }
    }
}
