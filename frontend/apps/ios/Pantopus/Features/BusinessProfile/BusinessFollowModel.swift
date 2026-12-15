//
//  BusinessFollowModel.swift
//  Pantopus
//
//  Following a business from its public page: whether the person follows it and how many people do, read beside the
//  page (a failed read shows "Follow", which the server takes twice without harm), and the button's two calls.
//

import Foundation
import Observation

@Observable
@MainActor
final class BusinessFollowModel {
    private(set) var isFollowing = false
    /// How many follow it, the person included; nil until the server has said.
    private(set) var followers: Int?
    private(set) var isSaving = false

    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func read(businessId: String) async {
        let endpoint = BusinessesEndpoints.followStatus(businessId: businessId)
        guard let status = try? await api.request(endpoint, as: BusinessFollowStatusResponse.self), !isSaving else { return }
        isFollowing = status.following
        followers = status.followerCount
    }

    /// Follows, or stops following. Returns what to tell the person when it didn't work.
    func toggle(businessId: String) async -> String? {
        guard !isSaving else { return nil }
        isSaving = true
        defer { isSaving = false }
        let was = isFollowing
        do {
            let answer: BusinessFollowResponse = try await api.request(
                was ? BusinessesEndpoints.unfollow(businessId: businessId) : BusinessesEndpoints.follow(businessId: businessId)
            )
            isFollowing = answer.following
            if answer.following != was { followers = followers.map { max(0, $0 + (answer.following ? 1 : -1)) } }
            return nil
        } catch {
            return was ? "Couldn't unfollow. Try again." : "Couldn't follow. Try again."
        }
    }
}
