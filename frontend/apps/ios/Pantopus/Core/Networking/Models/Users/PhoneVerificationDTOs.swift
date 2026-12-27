//
//  PhoneVerificationDTOs.swift
//  Pantopus
//
//  The account's phone number and whether it is proven (Phase C1). The server shows the number masked; the app sends
//  what was typed and the server reads it.
//

import Foundation

/// How the code gets there.
public enum PhoneCodeChannel: String, Codable, Sendable, Hashable {
    case sms
    case call
}

public struct PhoneStartBody: Encodable, Sendable, Hashable {
    public let phone: String
    public let channel: PhoneCodeChannel
}

public struct PhoneVerifyBody: Encodable, Sendable, Hashable {
    public let phone: String
    public let code: String
}

public struct PhoneStartResponse: Decodable, Sendable, Hashable {
    /// "+1 (***) ***-0123".
    public let maskedPhone: String?
    public let expiresInSeconds: Int?

    private enum CodingKeys: String, CodingKey {
        case maskedPhone = "masked_phone"
        case expiresInSeconds = "expires_in_seconds"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        maskedPhone = c.lenient(String.self, forKey: .maskedPhone)
        expiresInSeconds = c.lenient(Int.self, forKey: .expiresInSeconds)
    }
}

public struct PhoneVerifyResponse: Decodable, Sendable, Hashable {
    public let verified: Bool
    public let maskedPhone: String?

    private enum CodingKeys: String, CodingKey {
        case verified
        case maskedPhone = "masked_phone"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        verified = c.lenient(Bool.self, forKey: .verified) ?? false
        maskedPhone = c.lenient(String.self, forKey: .maskedPhone)
    }
}

/// Where the phone number on the person's own account stands, beside their profile.
public struct AccountPhoneDTO: Sendable, Hashable {
    /// When it was proven; nil while it isn't.
    public let verifiedAt: String?
    /// "+1 (***) ***-0123", proven or not; nil with no number on the account.
    public let maskedPhone: String?
    /// The number as it is on the account, to start from when it isn't proven yet.
    public let number: String?
    /// This server can send codes now.
    public let canVerify: Bool

    public var isVerified: Bool {
        verifiedAt != nil
    }

    private enum CodingKeys: String, CodingKey {
        case verifiedAt = "phone_verified_at"
        case maskedPhone = "masked_phone"
        case number = "phoneNumber"
        case canVerify = "phone_verify_available"
    }

    /// Nil from a server that can't verify a number: it sends neither key, so nothing about it is drawn.
    init?(in profile: KeyedDecodingContainer<ProfileKey>) {
        guard let user = try? profile.nestedContainer(keyedBy: CodingKeys.self, forKey: .user),
              user.contains(.verifiedAt) else { return nil }
        verifiedAt = user.lenient(String.self, forKey: .verifiedAt)
        maskedPhone = user.lenient(String.self, forKey: .maskedPhone)
        number = user.lenient(String.self, forKey: .number)
        canVerify = user.lenient(Bool.self, forKey: .canVerify) ?? false
    }

    enum ProfileKey: String, CodingKey {
        case user
    }
}
