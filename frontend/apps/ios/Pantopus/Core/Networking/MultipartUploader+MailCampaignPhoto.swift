//
//  MultipartUploader+MailCampaignPhoto.swift
//  Pantopus
//
//  A photo for one of a business's mail campaigns (Wave E): `POST /api/upload/mail-campaign-media/:businessId` (field
//  `file`), for a team member who may write campaigns. The server crops it to 16:9 and answers its `url`, which goes
//  in a draft's `creative.hero_image_url`. Route backend/routes/upload.js.
//

import Foundation

extension MultipartUploader {
    @MainActor
    func uploadMailCampaignPhoto(businessId: String, jpeg: Data) async throws -> MailCampaignPhotoDTO {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = apiBaseURL.appendingPathComponent("/api/upload/mail-campaign-media/\(businessId)")
        let file = MultipartFile(fieldName: "file", filename: "campaign-photo.jpg", mimeType: "image/jpeg", data: jpeg)
        let body = Self.buildBody(boundary: boundary, file: file, fields: [:])
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        let text = String(data: data, encoding: .utf8)
        switch http.statusCode {
        case 200..<300: return try JSONDecoder().decode(MailCampaignPhotoDTO.self, from: data)
        case 401: throw APIError.unauthorized
        case 404: throw APIError.notFound
        case 400..<500, 503: throw APIError.clientError(status: http.statusCode, message: text)
        default: throw APIError.server(status: http.statusCode, body: text ?? "")
        }
    }
}
