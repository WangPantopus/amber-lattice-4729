//
//  MultipartUploader+CatalogItemPhoto.swift
//  Pantopus
//
//  A photo of something a business sells: `POST /api/upload/catalog-item-media/:businessId` (field `file`), for whoever
//  may edit the catalog. It changes no item by itself: the answer's address goes on the item when the item is saved.
//  Route backend/routes/upload.js.
//

import Foundation

extension MultipartUploader {
    @MainActor
    func uploadCatalogItemPhoto(businessId: String, jpeg: Data) async throws -> CatalogItemPhotoDTO {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = apiBaseURL.appendingPathComponent("/api/upload/catalog-item-media/\(businessId)")
        let file = MultipartFile(fieldName: "file", filename: "item-photo.jpg", mimeType: "image/jpeg", data: jpeg)
        let body = Self.buildBody(boundary: boundary, file: file, fields: [:])
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        let text = String(data: data, encoding: .utf8)
        switch http.statusCode {
        case 200..<300: return try JSONDecoder().decode(CatalogItemPhotoDTO.self, from: data)
        case 401: throw APIError.unauthorized
        case 403: throw APIError.forbidden()
        case 404: throw APIError.notFound
        case 400..<500, 503: throw APIError.clientError(status: http.statusCode, message: text)
        default: throw APIError.server(status: http.statusCode, body: text ?? "")
        }
    }
}
