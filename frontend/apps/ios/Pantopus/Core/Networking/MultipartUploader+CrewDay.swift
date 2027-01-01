//
//  MultipartUploader+CrewDay.swift
//  Pantopus
//
//  A Crew Day's photos, one a call (field `photo`, up to 10 MB): a household's for its price or its report
//  (`POST /api/crew-days/visits/:id/uploads`, `purpose`), and the crew's of the finished work
//  (`POST /api/crew-days/homes/:id/uploads`). The answer is the path a later step names. Routes
//  backend/routes/crewDays.js:116 and :171.
//

import Foundation

/// Whose photo it is, and what for.
enum CrewDayPhotoPlace: Hashable {
    case price(visitId: String)
    case report(visitId: String)
    case work(homeId: String)
    /// What the crew found, beside extra work it proposes.
    case extra(homeId: String)
    /// The crew's side of a report.
    case answer(homeId: String)
}

extension MultipartUploader {
    @MainActor
    func uploadCrewDayPhoto(
        _ jpeg: Data,
        to place: CrewDayPhotoPlace,
        dispatchGuard: (@MainActor @Sendable () throws -> Void)? = nil
    ) async throws -> String {
        let (path, fields): (String, [String: String]) = switch place {
        case let .price(id): ("/api/crew-days/visits/\(id)/uploads", ["purpose": "request"])
        case let .report(id): ("/api/crew-days/visits/\(id)/uploads", ["purpose": "problem"])
        case let .work(id): ("/api/crew-days/homes/\(id)/uploads", [:])
        case let .extra(id): ("/api/crew-days/homes/\(id)/uploads", ["purpose": "extra"])
        case let .answer(id): ("/api/crew-days/homes/\(id)/uploads", ["purpose": "answer"])
        }
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let file = MultipartFile(fieldName: "photo", filename: "photo.jpg", mimeType: "image/jpeg", data: jpeg)
        let body = Self.buildBody(boundary: boundary, file: file, fields: fields)
        let (data, http) = try await performUpload(
            to: apiBaseURL.appendingPathComponent(path), boundary: boundary, body: body, dispatchGuard: dispatchGuard
        )
        let text = String(data: data, encoding: .utf8)
        switch http.statusCode {
        case 200..<300: return try JSONDecoder().decode(CrewDayMadeDTO.self, from: data).path
        case 401: throw APIError.unauthorized
        // The same words for "not yours any more" as every other call: a kept report closes its address on them.
        case 403: throw APIError.forbidden(message: APIError.readableForbiddenMessage(data))
        case 404: throw APIError.notFound
        case 400..<500: throw APIError.clientError(status: http.statusCode, message: text)
        default: throw APIError.server(status: http.statusCode, body: text ?? "")
        }
    }
}
