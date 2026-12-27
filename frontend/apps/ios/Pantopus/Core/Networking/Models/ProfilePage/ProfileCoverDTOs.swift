//
//  ProfileCoverDTOs.swift
//  Pantopus
//
//  The picture a person puts at the top of their profile, in the place of the sky (`header.cover`): the whole picture,
//  and the part of it they chose for the top.
//

import Foundation

public struct ProfileCoverDTO: Decodable, Sendable, Hashable, Identifiable {
    /// The whole picture.
    public let url: URL
    public let width: Double
    public let height: Double
    /// The part chosen for the top, in shares of the picture's width and height.
    public let frame: ProfileCoverFrameDTO

    public var id: URL {
        url
    }
}

public struct ProfileCoverFrameDTO: Codable, Sendable, Hashable {
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double
}

/// `{ "cover": … }`: what setting, moving and removing it answer.
public struct ProfileCoverAnswerDTO: Decodable, Sendable, Hashable {
    public let cover: ProfileCoverDTO?
}

struct ProfileCoverMoveBody: Encodable {
    let frame: ProfileCoverFrameDTO
}
