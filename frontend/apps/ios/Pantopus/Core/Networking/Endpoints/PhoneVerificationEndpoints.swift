//
//  PhoneVerificationEndpoints.swift
//  Pantopus
//
//  Proving the account's phone number with a six-digit code, by text or a call (Phase C1). Send them through
//  `StorefrontAPI.send`, which keeps the code of every refusal.
//

import Foundation

public enum PhoneVerificationEndpoints {
    /// `POST /api/users/me/phone/start { phone, channel }` — sends a code; asking again is the same call. Route
    /// `backend/routes/userPhone.js`.
    public static func start(phone: String, channel: PhoneCodeChannel) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/users/me/phone/start",
            body: PhoneStartBody(phone: phone, channel: channel),
            timeout: 30
        )
    }

    /// `POST /api/users/me/phone/verify { phone, code }` — the code proves the number, which becomes the account's.
    /// Route `backend/routes/userPhone.js`.
    public static func verify(phone: String, code: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/users/me/phone/verify",
            body: PhoneVerifyBody(phone: phone, code: code),
            timeout: 30
        )
    }
}
