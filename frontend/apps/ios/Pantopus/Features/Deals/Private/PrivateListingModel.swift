//
//  PrivateListingModel.swift
//  Pantopus
//
//  Something for sale put up as a private match (`docs/product/deal-agent/08-private-matches-contract.md`, section 7): who can see it,
//  what is left of an amount, and the review before it goes up. The button does the server's steps in order; the same steps again finish
//  what stopped and never make two. What a press began and nobody could confirm is looked up before anything new is read.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class PrivateListingModel {
    /// A press of the button until its end is known.
    private struct Begun {
        let steps: [OfferSend]
        var id: String?
    }

    enum Stage: Equatable {
        case doing(String), ready, failed(String)
    }

    /// As many as a private match has.
    static let mostPhotos = 6

    // MARK: Who can see it

    private(set) var choices: AudienceChoices?
    /// The switch went off while somebody was choosing.
    private(set) var isOff = false
    /// What can be chosen couldn't be read.
    private(set) var isUnread = false

    // MARK: What is left of the price and of the least

    private(set) var sums: PrivateFormReview.Sums?
    /// They are about what stands in the fields now.
    private(set) var areSumsSettled = false

    // MARK: The review

    private(set) var stage = Stage.doing("Reading it back\u{2026}")
    private(set) var review: PrivateFormReview?
    /// It is about the form as it stands now, so the button may do what it says.
    private(set) var isSettled = false
    var allowsRunner = false
    /// Why it didn't go up.
    private(set) var problem: String?
    private(set) var isSending = false
    /// Read once more, after a clear no or by hand.
    private(set) var round = 0
    @ObservationIgnored private var begun: Begun?
    /// Each photo is added once, however often the review is opened.
    @ObservationIgnored private var photoIds: [UUID: String] = [:]
    @ObservationIgnored private var number = 0
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let uploader: MultipartUploader

    init(api: APIClient = .shared, uploader: MultipartUploader = .shared) {
        self.api = api
        self.uploader = uploader
    }

    func readChoices(category: String?, isFree: Bool) async {
        do {
            let fresh: AudienceChoices = try await api.request(ListingItemEndpoints.audiences(category: category, isFree: isFree))
            guard !Task.isCancelled else { return }
            choices = fresh
            (isOff, isUnread) = (false, false)
        } catch {
            guard !Task.isCancelled else { return }
            guard case APIError.notFound = error else {
                isUnread = choices == nil
                return
            }
            (isOff, isUnread) = (true, false)
            choices = nil
            await DealPrivateFlags.shared.recheck()
        }
    }

    /// Why a private match can't be had, where it is chosen. It stays chosen.
    var blocked: AudienceBlocked? {
        if isOff { return .off }
        guard let one = choices?.audiences.first(where: { $0.value == "private" }), !one.offered else { return nil }
        return one.blocked ?? .off
    }

    /// A moment after the amounts were typed. Nothing is stored by it.
    func readSums(of body: PrivateFormBody?) async {
        areSumsSettled = false
        guard let body else {
            sums = nil
            return
        }
        try? await Task.sleep(for: .milliseconds(600))
        guard !Task.isCancelled,
              let read: PrivateFormReview = try? await api.request(ListingItemEndpoints.previewPrivate(body)),
              !Task.isCancelled else { return }
        sums = read.sums
        areSumsSettled = true
    }

    // MARK: Reading it back

    /// The id of what went up, where an earlier press turns out to have done it.
    func read(photos: [ListingComposePhoto], form: (_ photoIds: [String]) -> PrivateFormBody) async -> String? {
        number += 1
        let read = number
        isSettled = false
        if begun != nil { stage = .doing("Checking what went up\u{2026}") }
        switch await settle() {
        case let .isUp(id): return id
        case .unknown:
            fail(DealWords.unsure, in: read)
            return nil
        case .nothing: break
        }
        guard isCurrent(read) else { return nil }
        let chosen = Array(photos.prefix(Self.mostPhotos))
        let isAdding = chosen.contains { photoIds[$0.id] == nil }
        if review == nil || isAdding { stage = .doing(isAdding ? "Adding your photos\u{2026}" : "Reading it back\u{2026}") }
        do {
            for photo in chosen {
                try await add(photo)
            }
        } catch {
            fail(DealWords.refused(error) == nil ? "One photo couldn\u{2019}t be added." : DealWords.words(for: error), in: read)
            return nil
        }
        if isCurrent(read) { await lookAt(form(chosen.compactMap { photoIds[$0.id] }), in: read) }
        return nil
    }

    /// The server's reading of the form. Nothing is stored by it.
    private func lookAt(_ body: PrivateFormBody, in read: Int) async {
        do {
            let fresh: PrivateFormReview = try await api.request(ListingItemEndpoints.previewPrivate(body))
            guard isCurrent(read) else { return }
            (review, isSettled, stage) = (fresh, true, .ready)
        } catch APIError.notFound {
            if isCurrent(read) { isOff = true }
            fail(AudienceBlocked.off.title, in: read)
        } catch {
            fail(DealWords.reading(error), in: read)
        }
    }

    /// Nothing newer was asked meanwhile, and the page is still there.
    private func isCurrent(_ read: Int) -> Bool {
        read == number && !Task.isCancelled
    }

    private func fail(_ words: String, in read: Int) {
        if isCurrent(read) { stage = .failed(words) }
    }

    private func add(_ photo: ListingComposePhoto) async throws {
        guard photoIds[photo.id] == nil, let data = photo.localImageData else { return }
        let file = MultipartFile(fieldName: "file", filename: "photo.jpg", mimeType: "image/jpeg", data: data)
        photoIds[photo.id] = try await uploader.uploadFile(file, formFields: ["file_type": "dispatch_photo"]).file.id
    }

    func readAgain() {
        round += 1
    }

    enum Settled: Equatable {
        case nothing, isUp(String), unknown
    }

    /// Before anything is posted for everybody: what an unconfirmed press became. The same thing never stands in both places.
    func settle() async -> Settled {
        guard let begun else { return .nothing }
        do {
            let up = try await end(of: begun)
            self.begun = nil
            return up.map(Settled.isUp) ?? .nothing
        } catch {
            return .unknown
        }
    }

    /// What was said about the last press no longer fits what stands here.
    func forgetProblem() {
        problem = nil
    }

    // MARK: Putting it up

    var canPutUp: Bool {
        isSettled && review?.steps.isEmpty == false
    }

    /// The id of what went up; nil where it didn't, or nobody knows yet.
    func putUp() async -> String? {
        guard let review, canPutUp, !isSending else { return nil }
        problem = nil
        guard NetworkMonitor.shared.isOnline else {
            problem = DealWords.offline
            return nil
        }
        isSending = true
        defer { isSending = false }
        var now = Begun(steps: review.steps, id: begun?.id)
        begun = now
        do {
            let id = try await make(now.steps)
            now.id = id
            begun = now
            for step in now.steps.dropFirst() {
                guard let endpoint = step.endpoint(for: id) else { throw APIError.invalidResponse }
                _ = try await api.request(endpoint, as: EmptyResponse.self)
            }
            begun = nil
            return id
        } catch {
            guard Self.isNo(error) else {
                // Without an answer the same press again finishes it.
                problem = DealWords.unsure
                return nil
            }
            if case APIError.notFound = error { problem = AudienceBlocked.off.line } else { problem = DealWords.words(for: error) }
            // What it had begun is taken away, and the review is read once more.
            if now.id == nil { begun = nil }
            round += 1
            return nil
        }
    }

    /// The first step makes the thing, unseen. The same request again answers with what it made the first time.
    private func make(_ steps: [OfferSend]) async throws -> String {
        guard let create = steps.first?.endpoint(for: nil) else { throw APIError.invalidResponse }
        let answer: PrivateStepAnswer = try await api.request(create)
        guard let id = answer.dispatch?.id else { throw APIError.invalidResponse }
        return id
    }

    /// How a press ended: what is up, or nil when nothing of it is left. Throws while that can't be read.
    private func end(of begun: Begun) async throws -> String? {
        let id: String
        do {
            if let known = begun.id { id = known } else { id = try await make(begun.steps) }
        } catch {
            if Self.isNo(error) { return nil }
            throw error
        }
        let now: PrivateStepAnswer = try await api.request(DispatchGoodsEndpoints.item(id: id))
        switch now.dispatch?.status {
        case "cancelled":
            return nil
        case "drafting":
            // Nobody saw it, so the unfinished one goes.
            _ = try await api.request(DispatchGoodsEndpoints.unpublish(id: id), as: EmptyResponse.self)
            return nil
        default:
            return id
        }
    }

    /// The server said no: nothing happened.
    private static func isNo(_ error: any Error) -> Bool {
        if case APIError.notFound = error { return true }
        return DealWords.refused(error) != nil
    }
}

extension AudienceBlocked {
    /// The server has no word for it any more, so these are the app's own.
    static let off = AudienceBlocked(
        title: "Private matches are off right now",
        line: "Nothing was posted, and it isn\u{2019}t public.",
        note: "Your photos and answers stay here.",
        buttons: [Way(kind: "public", label: "Review as a public listing")]
    )

    /// Wanted, or for rent.
    static let notForSale = AudienceBlocked(
        title: "Only something you sell or give away can be a private match",
        line: "Nothing was posted, and it isn\u{2019}t public. Choose what to do.",
        note: "Your photos and answers stay here.",
        buttons: [Way(kind: "category", label: "Choose another category"), Way(kind: "public", label: "Review as a public listing")]
    )
}
