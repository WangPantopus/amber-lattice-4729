//
//  MultipartUploader+CatalogImport.swift
//  Pantopus
//
//  A menu, price list or catalog file sent to be read (Wave D): photos or one PDF in field `files` to
//  `POST …/catalog/import/photos`, a spreadsheet in field `file` to `…/csv`. The server reads them in memory and keeps
//  none of them. Route `backend/routes/businessCatalogImport.js`.
//

import Foundation

extension MultipartUploader {
    enum CatalogUpload {
        /// One to six photos, already made smaller.
        case photos([Data])
        case pdf(Data, name: String)
        case csv(Data, name: String)
    }

    /// A file's name as it can stand in the part's header.
    private static func headerSafe(_ name: String) -> String {
        name.replacingOccurrences(of: "[\"\\\\\\r\\n]", with: "_", options: .regularExpression)
    }

    /// Throws a `StorefrontFailure`.
    @MainActor
    func importCatalog(businessId: String, _ upload: CatalogUpload) async throws -> CatalogImportJobResponse {
        let files: [MultipartFile]
        let lane: String
        switch upload {
        case let .photos(jpegs):
            lane = "photos"
            files = jpegs.enumerated().map { index, jpeg in
                MultipartFile(fieldName: "files", filename: "photo-\(index + 1).jpg", mimeType: "image/jpeg", data: jpeg)
            }
        case let .pdf(data, name):
            lane = "photos"
            files = [MultipartFile(fieldName: "files", filename: Self.headerSafe(name), mimeType: "application/pdf", data: data)]
        case let .csv(data, name):
            lane = "csv"
            files = [MultipartFile(fieldName: "file", filename: Self.headerSafe(name), mimeType: "text/csv", data: data)]
        }
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = apiBaseURL.appendingPathComponent("\(CatalogImportEndpoints.base(businessId))/\(lane)")
        let body = Self.buildBody(boundary: boundary, files: files)
        do {
            let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
            guard (200..<300).contains(http.statusCode) else {
                throw StorefrontFailure.refused(StorefrontAPI.refusal(status: http.statusCode, body: data))
            }
            return try StorefrontAPI.decode(data)
        } catch let error as APIError {
            throw StorefrontAPI.failure(from: error)
        } catch is URLError {
            throw StorefrontFailure.unanswered(message: "Can't reach Pantopus. Check your connection.")
        }
    }
}
