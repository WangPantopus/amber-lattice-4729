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
    /// What can be reviewed now; nil when it couldn't be read, which isn't the same as nothing.
    static func read(businessId: String, api: APIClient = .shared) async -> [EligibleReviewDTO]? {
        let answer: EligibleReviewsResponse? = try? await api.request(ReviewsEndpoints.eligible(businessId: businessId))
        return answer?.eligible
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
    private static var keptAccount: String?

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

    /// What was written and not posted is one account's: signing out, or in as someone else, drops it.
    static func signedIn(account: String?) {
        guard account != keptAccount else { return }
        keptAccount = account
        kept = [:]
    }

    // MARK: - Photos

    /// How many more photos it can have.
    var photoRoom: Int {
        max(0, 5 - photos.count)
    }

    /// `count` is how many were picked: any that couldn't be read are named, not left out silently.
    func addPhotos(of count: Int, _ read: @MainActor () async -> [ReviewPhoto]) async {
        guard !isReadingPhotos else { return }
        isReadingPhotos = true
        error = nil
        let picked = await read()
        photos += picked.prefix(photoRoom)
        isReadingPhotos = false
        let missing = count - picked.count
        if missing == 1 {
            error = "\(count == 1 ? "That photo" : "One photo") couldn't be added. Try another."
        } else if missing > 1 {
            error = "\(missing) photos couldn't be added. Try others."
        }
    }

    func removePhoto(_ id: UUID) {
        photos.removeAll { $0.id == id }
        // Posted, and no photo is left to send: nothing is wrong any more.
        if posted != nil, photos.isEmpty { error = nil }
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
            guard let message = Self.refusal(error) else {
                // The words stay for another try.
                self.error = MoneyErrorBody.message(for: error, fallback: "Couldn't post your review. Try again.")
                return .stay
            }
            // It will never post: nothing of it is kept.
            Self.kept[ask.id] = nil
            // Already there, with other words (an answer that was lost, then a change): the photos go on that review.
            guard MoneyErrorBody.from(error)?.code == "ALREADY_REVIEWED", !photos.isEmpty else {
                return .closed(message: message)
            }
            guard let saved = Self.savedReview(in: error) else {
                return .closed(message: "\(message) Your photos weren't added.")
            }
            // Photos that didn't go keep the sheet open for another try, as after any post.
            posted = saved
            if case .stay = await sendPhotos(of: saved) { return .stay }
            return .closed(message: message)
        }
    }

    /// The sentence for a refusal nothing will change (it can't be reviewed, or not any more); nil for one worth
    /// another try. A 403 and a 404 keep no code (`APIClient`): they are OWN_BUSINESS or REVIEW_NOT_ALLOWED, and
    /// REVIEW_NOT_FOUND.
    private static func refusal(_ error: any Error) -> String? {
        switch error as? APIError {
        case let .forbidden(message):
            return message ?? "You can't review this business."
        case .notFound:
            return "This can't be reviewed any more."
        default:
            let over = ["ALREADY_REVIEWED", "REVIEWED_RECENTLY", "NOT_PAID", "NOT_COMPLETED", "REFUNDED", "DISPUTED", "REVIEW_CLOSED"]
            guard let code = MoneyErrorBody.from(error)?.code, over.contains(code) else { return nil }
            return MoneyErrorBody.message(for: error, fallback: "This can't be reviewed any more.")
        }
    }

    /// The saved review a 409 names; nil when it names none.
    private static func savedReview(in error: any Error) -> BusinessReviewPostedResponse? {
        guard let data = MoneyErrorBody.rawBody(of: error)?.data(using: .utf8),
              let saved = try? JSONDecoder().decode(BusinessReviewPostedResponse.self, from: data),
              saved.reviewId != nil else { return nil }
        return saved
    }

    /// The review is there either way; photos that didn't go can be sent again, the same ones.
    private func sendPhotos(of answer: BusinessReviewPostedResponse) async -> Outcome {
        guard !photos.isEmpty, let reviewId = answer.reviewId else { return .posted(answer) }
        guard let error = await upload(to: reviewId) else { return .posted(answer) }
        let code = MoneyErrorBody.from(error)
        self.error = code?.code == "TOO_MANY_REVIEW_FILES"
            ? MoneyErrorBody.message(for: error, fallback: "A review can have up to 5 photos.")
            : "Your review is posted, but its photos didn't upload."
        return .stay
    }

    /// Sends the photos; nil when they went. They wait on the phone only while this runs, so an app closed before
    /// the answer sends them at its next opening (`ReviewPhotoOutbox`); once it has answered, the sheet is there to
    /// try again.
    private func upload(to reviewId: String) async -> (any Error)? {
        let jpegs = photos.map(\.jpeg)
        if case let .signedIn(user) = AuthManager.shared.state {
            await ReviewPhotoOutbox.keep(reviewId: reviewId, account: user.id, jpegs: jpegs)
        }
        defer { ReviewPhotoOutbox.clear(reviewId: reviewId) }
        do {
            try await MultipartUploader.shared.uploadReviewPhotos(reviewId: reviewId, jpegs: jpegs)
            return nil
        } catch {
            return error
        }
    }
}
