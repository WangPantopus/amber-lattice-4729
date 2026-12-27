//
//  CallPushRegistry.swift
//  Pantopus
//
//  Call pushes (PushKit). One starts the app when it is closed, and must be
//  reported to CallKit as a call every time, before this returns
//  (`CallCenter.heardPush`). The token is this phone's own for calls; no other
//  notice is sent to it (`backend/services/calls/callPush.js`).
//

import Foundation
import PushKit

/// What a call push says (`callPush.ring`).
struct CallPush {
    let callId: UUID?
    let callerId: String
    let callerName: String
    let callerPhotoURL: String?
    let recipientId: String?

    init(_ payload: [AnyHashable: Any]) {
        callId = (payload["call_id"] as? String).flatMap(UUID.init(uuidString:))
        callerId = payload["caller_id"] as? String ?? ""
        callerName = payload["caller_name"] as? String ?? "Pantopus"
        callerPhotoURL = payload["caller_photo_url"] as? String
        recipientId = payload["recipient_user_id"] as? String
    }
}

@MainActor
final class CallPushRegistry: NSObject {
    private let registry = PKPushRegistry(queue: .main)
    private(set) var token: String?
    /// Whose token the server has been told of.
    private var registeredFor: String?

    /// At launch, before anything else is known: a push that started the app is waiting to be delivered.
    func start() {
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
    }

    /// Who is signed in, or nobody: a phone with nobody on it takes no calls.
    func signedIn(as userId: String?) {
        guard let userId else {
            registeredFor = nil
            token = nil
            registry.desiredPushTypes = []
            return
        }
        if registry.desiredPushTypes?.contains(.voIP) != true { registry.desiredPushTypes = [.voIP] }
        token = token ?? registry.pushToken(for: .voIP).map(Self.hex)
        guard let token, registeredFor != userId else { return }
        registeredFor = userId
        Task {
            do {
                try await APIClient.shared.request(CallsEndpoints.registerDevice(token: token))
            } catch {
                // The next launch or sign-in tells it again.
                if registeredFor == userId { registeredFor = nil }
            }
        }
    }

    private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}

/// The registry's queue is the main one.
extension CallPushRegistry: PKPushRegistryDelegate {
    nonisolated func pushRegistry(_: PKPushRegistry, didUpdate credentials: PKPushCredentials, for _: PKPushType) {
        let data = credentials.token
        MainActor.assumeIsolated {
            token = Self.hex(data)
            registeredFor = nil
            // At launch nobody is known yet, which isn't the same as nobody signed in: that would give the token back while
            // the push that started the app waits.
            if let userId = CallCenter.shared.signedInUserId { signedIn(as: userId) }
        }
    }

    nonisolated func pushRegistry(_: PKPushRegistry, didInvalidatePushTokenFor _: PKPushType) {
        MainActor.assumeIsolated { token = nil }
    }

    nonisolated func pushRegistry(
        _: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for _: PKPushType,
        completion: @escaping () -> Void
    ) {
        let push = CallPush(payload.dictionaryPayload)
        nonisolated(unsafe) let completion = completion
        MainActor.assumeIsolated { CallCenter.shared.heardPush(push) { completion() } }
    }
}
