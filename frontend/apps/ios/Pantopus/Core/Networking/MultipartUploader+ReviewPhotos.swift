//
//  MultipartUploader+ReviewPhotos.swift
//  Pantopus
//
//  Photos on a review (business Wave C): all of them in one call to
//  `POST /api/upload/review-media/:reviewId` (field `files`, up to 5 on a
//  review in all), once the review is saved. Sending the same bytes again
//  adds nothing twice. Route backend/routes/upload.js (`/review-media/:reviewId`).
//

import Foundation

extension MultipartUploader {
    @MainActor
    func uploadReviewPhotos(reviewId: String, jpegs: [Data]) async throws {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = apiBaseURL.appendingPathComponent("/api/upload/review-media/\(reviewId)")
        let files = jpegs.enumerated().map { index, jpeg in
            MultipartFile(fieldName: "files", filename: "photo-\(index + 1).jpg", mimeType: "image/jpeg", data: jpeg)
        }
        let body = Self.buildBody(boundary: boundary, files: files)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        let text = String(data: data, encoding: .utf8)
        switch http.statusCode {
        case 200..<300: return
        case 401: throw APIError.unauthorized
        case 400..<500: throw APIError.clientError(status: http.statusCode, message: text)
        default: throw APIError.server(status: http.statusCode, body: text ?? "")
        }
    }
}
