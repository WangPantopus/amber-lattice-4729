//
//  ProfileWallDTOs.swift
//  Pantopus
//
//  "On Maria's wall" (backend/services/profilePage/wall.js): what this viewer may see anyway, hung at the front of the
//  first tab. Sent only to an app that names `wall` in X-Pantopus-Profile-Parts, and empty only to the owner.
//

import Foundation

public struct ProfileWallDTO: Decodable, Sendable, Hashable {
    /// dawn | day | evening | night: the time over the person's city, where this viewer sees the city; else day.
    public let light: String
    public let frames: [ProfileWallFrameDTO]
    /// "All 9 pieces", opening Work.
    public let more: ProfilePageMoreDTO?
    /// The owner alone: how the wall hangs, and the words in the empty place.
    public let note: String?
    public let add: String?

    enum CodingKeys: String, CodingKey {
        case light, frames, more, note, add
    }

    public init(from decoder: any Decoder) throws {
        struct Add: Decodable { let text: String }
        let c = try decoder.container(keyedBy: CodingKeys.self)
        light = (try? c.decode(String.self, forKey: .light)) ?? "day"
        frames = ((try? c.decodeIfPresent([Lossy<ProfileWallFrameDTO>].self, forKey: .frames)) ?? []).compactMap(\.value)
        more = try? c.decodeIfPresent(ProfilePageMoreDTO.self, forKey: .more)
        note = try? c.decodeIfPresent(String.self, forKey: .note)
        add = (try? c.decodeIfPresent(Add.self, forKey: .add))?.text
    }
}

public struct ProfileWallFrameDTO: Decodable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Decodable, Sendable, Hashable {
        case picture, letter, certificate, rings
    }

    public let id: String
    /// A kind this app doesn't know isn't decoded, so its frame isn't hung.
    public let kind: Kind
    public let ink: String
    public let title: String
    /// Under the ink's word on the label: "A paid job, signed by Dan Reyes".
    public let how: String?
    /// The year, after the title.
    public let when: String?
    public let pictureURL: URL?
    /// A letter's words, "Good through April 2028", "Since 2023".
    public let text: String?
    /// A letter's writer.
    public let who: ProfilePageWhoDTO?
    public let link: ProfilePageLinkDTO?

    enum CodingKeys: String, CodingKey {
        case id, kind, ink, title, how, when, text, who, link
        case pictureURL = "picture_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decode(Kind.self, forKey: .kind)
        ink = (try? c.decode(String.self, forKey: .ink)) ?? "said"
        title = try c.decode(String.self, forKey: .title)
        how = try? c.decodeIfPresent(String.self, forKey: .how)
        when = try? c.decodeIfPresent(String.self, forKey: .when)
        pictureURL = (try? c.decodeIfPresent(String.self, forKey: .pictureURL)).flatMap { $0.flatMap(URL.init(string:)) }
        text = try? c.decodeIfPresent(String.self, forKey: .text)
        who = try? c.decodeIfPresent(ProfilePageWhoDTO.self, forKey: .who)
        link = try? c.decodeIfPresent(ProfilePageLinkDTO.self, forKey: .link)
    }
}
