//
//  BusinessNeedsYouModel.swift
//  Pantopus
//
//  "What needs you" on Business Mode's Home: reads the server's list and keeps the last one while it is read again. A
//  failed read is never shown as nothing. A person who lost their role sees the rows go at the next read.
//

import Foundation
import Observation

@Observable
@MainActor
final class BusinessNeedsYouModel {
    /// The last list read. One that couldn't be read again stays, and a line under it says so.
    private(set) var list: BusinessNeedsYouDTO?
    private(set) var isReading = false
    private(set) var hasFailed = false
    /// There is no list: the server is older than this app, or the read failed. The counted lines stand in its place.
    private(set) var isMissing = false
    /// Nothing has answered yet.
    private(set) var isFirstRead = true

    private var readNumber = 0
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func read(businessId: String) async {
        readNumber += 1
        let number = readNumber
        isReading = true
        defer { if number == readNumber { isReading = false } }
        do {
            let answer: BusinessNeedsYouDTO = try await api.request(BusinessesEndpoints.needsYou(businessId: businessId))
            guard number == readNumber, !Task.isCancelled else { return }
            list = answer
            hasFailed = false
            isMissing = false
        } catch {
            guard number == readNumber, !Task.isCancelled else { return }
            switch error as? APIError {
            case .forbidden:
                list = nil
                hasFailed = false
                isMissing = false
            case .notFound:
                // A server without the list: as it was before.
                hasFailed = false
                isMissing = list == nil
            default:
                hasFailed = true
                isMissing = list == nil
            }
        }
        isFirstRead = false
    }
}
