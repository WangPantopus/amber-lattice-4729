//
//  PickupProof.swift
//  Pantopus
//
//  What lets someone pay at pickup (Phase C1): a verified home, or a verified phone where the server can verify one.
//

import Foundation

struct PickupProof: Equatable {
    /// This server takes a verified phone, and can send the code for one.
    var offersPhone = false
    /// The number on the account, to start from.
    var phoneNumber: String?
    /// They have a home here, so verifying it is the way they already started on.
    var hasHome = false

    /// Read when the server says one of them is needed, and which it takes (`ways`). The home always is one.
    @MainActor
    static func read(ways: [String], api: APIClient = .shared) async -> PickupProof {
        let store = ScreenStore.store(for: api)
        async let profile = try? store.load(
            UsersEndpoints.profile(), as: ProfileResponse.self, kind: .you, topics: [ScreenTopic.profileMe]
        ).value
        async let homes = try? HomesStoreReads.myHomes(store: store).value.homes
        let phone = await profile?.phone
        return await PickupProof(
            offersPhone: ways.contains("phone"),
            phoneNumber: phone?.number,
            hasHome: homes?.isEmpty == false
        )
    }
}
