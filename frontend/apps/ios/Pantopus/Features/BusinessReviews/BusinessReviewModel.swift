//
//  BusinessReviewModel.swift
//  Pantopus
//
//  Writing a review of a business someone paid (business Wave C): the stars,
//  the words, and posting them. The server says what can be reviewed
//  (`GET /api/reviews/eligible`); on any trouble there nothing is offered and
//  nothing is said.
//

import Foundation
import Observation

/// What someone can review at one business.
@MainActor
enum BusinessReviewAsk {
    /// What can be reviewed now; empty when nothing can, or it couldn't be read.
    static func eligible(businessId: String, api: APIClient = .shared) async -> [EligibleReviewDTO] {
        let answer: EligibleReviewsResponse? = try? await api.request(ReviewsEndpoints.eligible(businessId: businessId))
        return answer?.eligible ?? []
    }

    // MARK: - From a link

    private static var wanted: (business: String, at: Date)?

    /// "How was your visit?" was opened (`/b/:username?review=1`): the page opens the review once it has loaded.
    static func want(business: String) {
        wanted = (business.lowercased(), Date())
    }

    /// Whether this page was opened to write one; asked once, within a minute.
    static func takeWanted(for names: [String?]) -> Bool {
        guard let asked = wanted, Date().timeIntervalSince(asked.at) < 60 else {
            wanted = nil
            return false
        }
        guard names.contains(where: { $0?.lowercased() == asked.business }) else { return false }
        wanted = nil
        return true
    }
}

@Observable
@MainActor
final class BusinessReviewModel: Identifiable {
    enum Outcome {
        case posted(BusinessReviewPostedResponse)
        /// It can't be reviewed (any more): the sheet closes and says why.
        case closed(message: String)
        case stay
    }

    let businessName: String
    let ask: EligibleReviewDTO
    var rating: Int {
        didSet { keep() }
    }

    var comment: String {
        didSet { keep() }
    }

    /// Up to five on a review.
    private(set) var photos: [ReviewPhoto] {
        didSet { keep() }
    }

    private(set) var isReadingPhotos = false
    private(set) var isPosting = false
    private(set) var error: String?
    /// The review is posted; only its photos may be left to send.
    private(set) var posted: BusinessReviewPostedResponse?
    private let api: APIClient
    /// Written and not posted yet, by what it is about: closing the sheet loses nothing.
    private static var kept: [String: Draft] = [:]

    private struct Draft {
        let rating: Int
        let comment: String
        let photos: [ReviewPhoto]
    }

    /// `rating` is the star tapped to get here, if one was.
    init(ask: EligibleReviewDTO, businessName: String, rating: Int = 0, api: APIClient = .shared) {
        self.ask = ask
        self.businessName = businessName
        self.api = api
        let before = Self.kept[ask.id]
        self.rating = rating > 0 ? rating : before?.rating ?? 0
        comment = before?.comment ?? ""
        photos = before?.photos ?? []
    }

    private func keep() {
        guard posted == nil else { return }
        Self.kept[ask.id] = Draft(rating: rating, comment: comment, photos: photos)
    }

    // MARK: - Photos

    /// How many more photos it can have.
    var photoRoom: Int {
        max(0, 5 - photos.count)
    }

    func addPhotos(_ read: @MainActor () async -> [ReviewPhoto]) async {
        guard !isReadingPhotos else { return }
        isReadingPhotos = true
        error = nil
        let picked = await read()
        photos += picked.prefix(photoRoom)
        isReadingPhotos = false
        if picked.isEmpty { error = "That photo couldn't be added. Try another." }
    }

    func removePhoto(_ id: UUID) {
        photos.removeAll { $0.id == id }
    }

    // MARK: - Posting

    var title: String {
        ask.prompt ?? "How was \(businessName)?"
    }

    func post() async -> Outcome {
        guard (1...5).contains(rating), !isPosting, !isReadingPhotos else { return .stay }
        isPosting = true
        error = nil
        defer { isPosting = false }
        if let posted { return await sendPhotos(of: posted) }
        let words = comment.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let body = CreateBusinessReviewBody(
                post: ask.post,
                rating: rating,
                comment: words.isEmpty ? nil : String(words.prefix(2000))
            )
            let answer: BusinessReviewPostedResponse = try await api.request(ReviewsEndpoints.createForBusiness(body))
            Self.kept[ask.id] = nil
            posted = answer
            return await sendPhotos(of: answer)
        } catch {
            let message = MoneyErrorBody.message(for: error, fallback: "Couldn't post your review. Try again.")
            let over = [
                "OWN_BUSINESS", "REVIEW_NOT_ALLOWED", "REVIEW_NOT_FOUND", "ALREADY_REVIEWED", "REVIEWED_RECENTLY", "NOT_PAID",
                "NOT_COMPLETED",
                "REFUNDED", "DISPUTED", "REVIEW_CLOSED"
            ]
            if let code = MoneyErrorBody.from(error)?.code, over.contains(code) { return .closed(message: message) }
            // The words stay for another try.
            self.error = message
            return .stay
        }
    }

    /// The review is there either way; photos that didn't go can be sent again, the same ones.
    private func sendPhotos(of answer: BusinessReviewPostedResponse) async -> Outcome {
        guard !photos.isEmpty, let reviewId = answer.reviewId else { return .posted(answer) }
        do {
            try await MultipartUploader.shared.uploadReviewPhotos(reviewId: reviewId, jpegs: photos.map(\.jpeg))
            return .posted(answer)
        } catch {
            let code = MoneyErrorBody.from(error)
            self.error = code?.code == "TOO_MANY_REVIEW_FILES"
                ? MoneyErrorBody.message(for: error, fallback: "A review can have up to 5 photos.")
                : "Your review is posted, but its photos didn't upload."
            return .stay
        }
    }
}
