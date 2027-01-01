//
//  BusinessEndorsementModel.swift
//  Pantopus
//
//  Endorsing a business for what it does, from its page: what homes nearby endorse it for, what the person's own home
//  already does, and the two calls behind the checklist. The server decides who may (a home verified for two weeks,
//  never the business's own team) and its sentence is shown. Parity: the web's `EndorsementSummary` and
//  `EndorsementButton`.
//

import Foundation
import Observation

@Observable
@MainActor
final class BusinessEndorsementModel {
    private(set) var summary: BusinessEndorsementsDTO?
    /// What this person's home endorses it for, as the server keeps them (lowercase).
    private(set) var mine: Set<String> = []
    private(set) var changing: String?
    private(set) var problem: String?

    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func read(businessId: String) async {
        async let nearby = try? api.request(
            BusinessEndorsementsEndpoints.summary(businessId: businessId),
            as: BusinessEndorsementsDTO.self
        )
        async let own = try? api.request(
            BusinessEndorsementsEndpoints.mine(businessId: businessId),
            as: MyBusinessEndorsementsDTO.self
        )
        if let answer = await nearby { summary = answer }
        if let answer = await own, changing == nil { mine = Set(answer.endorsedCategories.map { $0.lowercased() }) }
    }

    func endorses(_ category: String) -> Bool {
        mine.contains(Self.key(category))
    }

    /// Endorses it for `category`, or takes that back. Only the server's yes changes the mark.
    func toggle(_ category: String, businessId: String) async {
        guard changing == nil else { return }
        let key = Self.key(category)
        let was = mine.contains(key)
        changing = category
        problem = nil
        defer { changing = nil }
        do {
            _ = try await api.request(
                was ? BusinessEndorsementsEndpoints.retract(businessId: businessId, category: key)
                    : BusinessEndorsementsEndpoints.endorse(businessId: businessId, category: key),
                as: EmptyResponse.self
            )
            if was { mine.remove(key) } else { mine.insert(key) }
        } catch let APIError.forbidden(message?) {
            problem = message
            return
        } catch {
            problem = MoneyErrorBody.message(for: error, fallback: "Couldn't save your endorsement. Try again.")
            return
        }
        if let answer = try? await api.request(
            BusinessEndorsementsEndpoints.summary(businessId: businessId),
            as: BusinessEndorsementsDTO.self
        ) { summary = answer }
    }

    func clearProblem() {
        problem = nil
    }

    private static func key(_ category: String) -> String {
        category.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
}
