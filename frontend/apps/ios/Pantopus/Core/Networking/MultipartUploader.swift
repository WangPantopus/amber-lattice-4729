//
//  MultipartUploader.swift
//  Pantopus
//
//  Single-file multipart/form-data upload helper. Builds the body
//  manually (no extra dependencies) and posts via `URLSession.upload`.
//  Used by P20 to push claim-ownership evidence to
//  `POST /api/files/upload` (`backend/routes/files.js:781`) before
//  registering the resulting URL via the evidence endpoint.
//

// swiftlint:disable file_length type_body_length

import Foundation
import Logging

/// One file part inside a multipart body.
public struct MultipartFile: Sendable {
    public let fieldName: String
    public let filename: String
    public let mimeType: String
    public let data: Data

    public init(fieldName: String, filename: String, mimeType: String, data: Data) {
        self.fieldName = fieldName
        self.filename = filename
        self.mimeType = mimeType
        self.data = data
    }
}

/// Posts `multipart/form-data` to `POST /api/files/upload`. Lives
/// outside `APIClient` because the client is JSON-first; multipart
/// requires a different body assembly path.
public final class MultipartUploader: @unchecked Sendable {
    /// Singleton wired in tests via the same `URLSession` injection
    /// pattern as `APIClient`.
    public static let shared = MultipartUploader()

    private let session: URLSession
    /// For a file that may take minutes on a slow connection (a chat's photos and videos): it ends when nothing has
    /// moved for a while, not at a total time a 100 MB video can't meet below 7 Mbps.
    private let patientSession: URLSession
    private let environment: AppEnvironment
    private let logger = Logger(label: "app.pantopus.ios.MultipartUploader")

    var apiBaseURL: URL {
        environment.apiBaseURL
    }

    /// Mirrors `APIClient.authProvider`: injectable in tests, resolves to
    /// `AuthManager.shared` in the app.
    weak var authProvider: AuthManager?

    @MainActor
    private var auth: AuthManager {
        authProvider ?? AuthManager.shared
    }

    init(
        environment: AppEnvironment = .current,
        session: URLSession? = nil
    ) {
        self.environment = environment
        if let session {
            self.session = session
            patientSession = session
        } else {
            let patient = URLSessionConfiguration.ephemeral
            // Counts from the last byte that moved; the server also takes a moment with the finished file.
            patient.timeoutIntervalForRequest = 120
            patient.timeoutIntervalForResource = 60 * 60
            patientSession = URLSession(configuration: patient, delegate: APIRedirectGuard.shared, delegateQueue: nil)
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForRequest = 60
            config.timeoutIntervalForResource = 120
            // Redirects keep the credentials on the API's own origin (`APIRedirectGuard`).
            self.session = URLSession(configuration: config, delegate: APIRedirectGuard.shared, delegateQueue: nil)
        }
    }

    /// Send a multipart POST, transparently refreshing the access token and
    /// replaying once on a 401 (mirrors `APIClient`, including the proactive
    /// pre-flight refresh and the `X-Device-Id` header). Returns the raw
    /// body + HTTP response so each caller keeps its own status-code
    /// mapping. If a 401 survives the refresh, the user is signed out before
    /// returning so the caller's `case 401` maps to `.unauthorized` uniformly.
    @MainActor
    func performUpload(
        to url: URL,
        boundary: String,
        body: Data = Data(),
        bodyFile: URL? = nil,
        headers: [String: String] = [:],
        expectedSessionGeneration: Int? = nil,
        patient: Bool = false,
        dispatchGuard: (@MainActor @Sendable () throws -> Void)? = nil,
        progress: (@Sendable (Double) -> Void)? = nil
    ) async throws -> (Data, HTTPURLResponse) {
        let sessionOwner = auth
        let generation = sessionOwner.requestSessionGeneration
        if let expectedSessionGeneration, generation != expectedSessionGeneration { throw CancellationError() }
        let checkSession: @MainActor () throws -> Void = { [self] in
            guard auth === sessionOwner else { throw CancellationError() }
            try sessionOwner.requireRequestSession(generation)
        }
        func makeRequest(token: String?, deviceId: String?) -> URLRequest {
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            for (key, value) in headers {
                request.setValue(value, forHTTPHeaderField: key)
            }
            if let token {
                request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            }
            if let deviceId {
                request.setValue(deviceId, forHTTPHeaderField: APIClient.deviceIdHeader)
            }
            return request
        }

        // Proactive refresh (< 120 s left) so long uploads don't start with a
        // token that expires mid-flight and cost a full replay.
        var didAttemptRefresh = false
        try checkSession()
        // A photo or document for Pantopus AI waits for its notice, as every request to it does.
        _ = try await AINotice.shared.admit(method: "POST", path: url.path)
        try checkSession()
        if sessionOwner.isAccessTokenExpiringSoon {
            let outcome = await sessionOwner.refreshIfPossible()
            try checkSession()
            if outcome == .authRejected {
                await sessionOwner.handleUnauthorized()
                throw APIError.unauthorized
            }
            // A blip (offline, auth busy) keeps the old token; its 401
            // refreshes once more below instead of signing out.
            didAttemptRefresh = outcome == .rotated
        }

        let deviceId = sessionOwner.deviceId
        let token = sessionOwner.accessToken
        // Asked after every wait, right before the bytes leave, as an endpoint's `dispatchGuard` is.
        try dispatchGuard?()
        var (data, response) = try await uploadPayload(
            makeRequest(token: token, deviceId: deviceId), body: body, file: bodyFile, patient: patient, progress: progress
        )
        try checkSession()
        guard var http = response as? HTTPURLResponse else { throw APIError.invalidResponse }

        if http.statusCode == 401, !didAttemptRefresh {
            let outcome = await sessionOwner.refreshIfPossible()
            try checkSession()
            switch outcome {
            case .rotated:
                let refreshed = sessionOwner.accessToken
                try dispatchGuard?()
                (data, response) = try await uploadPayload(
                    makeRequest(token: refreshed, deviceId: deviceId), body: body, file: bodyFile, patient: patient, progress: progress
                )
                try checkSession()
                guard let retryHTTP = response as? HTTPURLResponse else { throw APIError.invalidResponse }
                http = retryHTTP
                // If the replay still 401s, the just-rotated token is rejected.
                if http.statusCode == 401 {
                    await sessionOwner.handleUnauthorized()
                }
            case .authRejected:
                await sessionOwner.handleUnauthorized()
            case .transient:
                // Network/server blip during refresh — don't sign out. Surface a
                // transport error (parity with APIClient) instead of a
                // misleading "session expired" 401, so the caller can retry.
                throw APIError.transport(underlying: URLError(.networkConnectionLost))
            }
        } else if http.statusCode == 401 {
            // Pre-flight refresh already rotated the token and the server
            // still refused it — the session is gone.
            await sessionOwner.handleUnauthorized()
        }
        return (data, http)
    }

    private func uploadPayload(
        _ request: URLRequest, body: Data, file: URL?, patient: Bool, progress: (@Sendable (Double) -> Void)? = nil
    ) async throws -> (Data, URLResponse) {
        let session = patient ? patientSession : session
        let delegate = progress.map { UploadProgressDelegate(onProgress: $0) }
        if let file { return try await session.upload(for: request, fromFile: file, delegate: delegate) }
        return try await session.upload(for: request, from: body, delegate: delegate)
    }

    /// Upload a single file to `POST /api/files/upload`. Optional form
    /// fields are sent alongside the file. Token is read from
    /// `AuthManager.shared`; if nil, the request goes out without an
    /// `Authorization` header so the server's 401 path can handle it
    /// uniformly with the rest of the client.
    public func uploadFile(
        _ file: MultipartFile,
        formFields: [String: String] = [:]
    ) async throws -> FileUploadResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/files/upload")
        let body = Self.buildBody(boundary: boundary, file: file, fields: formFields)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            do {
                let decoder = JSONDecoder()
                return try decoder.decode(FileUploadResponse.self, from: data)
            } catch {
                logger.error("Multipart upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 413:
            throw APIError.clientError(status: 413, message: "File is too large.")
        case 415:
            throw APIError.clientError(status: 415, message: "Unsupported file type.")
        case 400..<500:
            let message = String(data: data, encoding: .utf8)
            throw APIError.clientError(status: http.statusCode, message: message)
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Private claim evidence uses a stable identity and the opening server
    /// session on every upload attempt, including a token-refresh replay.
    func uploadClaimEvidence(
        scope: PrivateClaimEvidenceSession,
        uploadId: String,
        evidenceType: String,
        file: MultipartFile,
        readByPerson: Bool = false
    ) async throws -> PrivateClaimEvidenceEnvelope {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/ownership-evidence/\(scope.homeId)/\(scope.claimId)")
        let filename = file.filename.replacingOccurrences(of: "[\\\"\\\\\\r\\n]", with: "_", options: .regularExpression)
        let part = MultipartFile(fieldName: "file", filename: filename, mimeType: file.mimeType, data: file.data)
        var fields = ["upload_id": uploadId, "evidence_type": evidenceType]
        // "Keeping your address private" (VERIFY2): the server never reads this one automatically.
        if readByPerson { fields["read_by"] = "person" }
        let body = Self.buildBody(
            boundary: boundary,
            file: part,
            fields: fields,
            extendedFilenames: true
        )
        let (data, http) = try await performUpload(
            to: url,
            boundary: boundary,
            body: body,
            headers: ["X-Pantopus-Session-Scope": scope.sessionScope]
        )
        switch http.statusCode {
        case 200..<300: return try JSONDecoder().decode(PrivateClaimEvidenceEnvelope.self, from: data)
        case 401: throw APIError.unauthorized
        case 400..<500: throw APIError.clientError(status: http.statusCode, message: String(data: data, encoding: .utf8))
        default: throw APIError.server(status: http.statusCode, body: "The upload is unconfirmed. Retry the same file.")
        }
    }

    /// The original task upload ID, private bytes and session header survive a
    /// refresh replay; no generic File URL is created or accepted.
    func uploadHomeTaskMedia(
        homeId: String,
        taskId: String,
        uploadId: String,
        headers: [String: String],
        file: MultipartFile
    ) async throws -> HomeTaskMediaUpload {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/home-task-media/\(homeId)/\(taskId)")
        let body = Self.buildBody(boundary: boundary, file: file, fields: ["upload_id": uploadId], extendedFilenames: true)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body, headers: headers)
        switch http.statusCode {
        case 200..<300: return try JSONDecoder().decode(HomeTaskMediaUpload.self, from: data)
        case 401: throw APIError.unauthorized
        case 400..<500: throw APIError.clientError(status: http.statusCode, message: String(data: data, encoding: .utf8))
        default: throw APIError.server(status: http.statusCode, body: "The upload is unconfirmed. Retry the same file.")
        }
    }

    /// A Christmas card's own photo or voice greeting (`POST /api/mailbox/cards/media`, `backend/routes/mailbox.js:2182`,
    /// launch key `holiday_card_memories`): `kind` goes first, then `file`. A refusal keeps the server's `{ error, code }`
    /// in the thrown error's body, which the card flow reads.
    func uploadHolidayCardMedia(
        kind: String,
        file: MultipartFile,
        progress: (@Sendable (Double) -> Void)? = nil
    ) async throws -> HolidayCardMediaUpload {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/mailbox/cards/media")
        let body = Self.buildBody(boundary: boundary, file: file, fields: ["kind": kind])
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body, progress: progress)
        let text = String(data: data, encoding: .utf8)
        switch http.statusCode {
        case 200..<300: return try JSONDecoder().decode(HolidayCardMediaUpload.self, from: data)
        case 401: throw APIError.unauthorized
        case 400..<500: throw APIError.clientError(status: http.statusCode, message: text)
        default: throw APIError.server(status: http.statusCode, body: text ?? "")
        }
    }

    /// Reuses private multipart delivery while binding every retry to the opening lease session.
    func uploadLeaseFile(
        scope: TenantLeaseFileSession,
        uploadId: String,
        context: TenantRequestContext,
        file: MultipartFile
    ) async throws -> TenantLeaseFileResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/v1/tenant/home/\(scope.homeId)/lease-files")
        let contextData = try JSONEncoder().encode(context)
        guard let encodedContext = String(data: contextData, encoding: .utf8) else { throw APIError.invalidResponse }
        let body = Self.buildBody(
            boundary: boundary,
            file: file,
            fields: ["upload_id": uploadId, "request_context": encodedContext],
            extendedFilenames: true
        )
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body, headers: scope.headers)
        switch http.statusCode {
        case 200..<300: return try JSONDecoder().decode(TenantLeaseFileResponse.self, from: data)
        case 401: throw APIError.unauthorized
        case 400..<500:
            let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            throw APIError.clientError(status: http.statusCode, message: payload?["error"] as? String ?? "Couldn't upload this lease file.")
        default: throw APIError.server(status: http.statusCode, body: "The upload is unconfirmed. Retry the same file.")
        }
    }

    /// Upload private Home document bytes under a stable retry identifier.
    public func uploadHomeDocument(
        homeId: String,
        uploadId: String,
        file: MultipartFile,
        metadata: CreateDocumentRequest
    ) async throws -> CreateDocumentResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/homes/\(homeId)/documents/upload")
        let details = try JSONEncoder().encode(metadata.details ?? [:])
        let fields = [
            "upload_id": uploadId,
            "doc_type": metadata.docType,
            "title": metadata.title,
            "visibility": metadata.visibility ?? "members",
            "details": String(data: details, encoding: .utf8) ?? "{}"
        ]
        let filename = file.filename.replacingOccurrences(of: "[\\\"\\\\\\r\\n]", with: "_", options: .regularExpression)
        let part = MultipartFile(fieldName: "file", filename: filename, mimeType: file.mimeType, data: file.data)
        let body = Self.buildBody(boundary: boundary, file: part, fields: fields)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            return try JSONDecoder().decode(CreateDocumentResponse.self, from: data)
        case 401:
            throw APIError.unauthorized
        case 400..<500:
            let payload = try? JSONSerialization.jsonObject(with: data) as? [String: String]
            throw APIError.clientError(status: http.statusCode, message: payload?["error"] ?? "Couldn't upload this document.")
        default:
            throw APIError.server(status: http.statusCode, body: "Couldn't upload this document. Try again.")
        }
    }

    /// Replace private bytes — route `backend/routes/homeDocumentReplacement.js:62`.
    public func replaceHomeDocument(
        homeId: String,
        documentId: String,
        uploadId: String,
        expectedVersion: String,
        file: MultipartFile
    ) async throws -> CreateDocumentResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/homes/\(homeId)/documents/\(documentId)/replace")
        let fields = ["upload_id": uploadId, "expected_version": expectedVersion]
        let filename = file.filename.replacingOccurrences(of: "[\\\"\\\\\\r\\n]", with: "_", options: .regularExpression)
        let part = MultipartFile(fieldName: "file", filename: filename, mimeType: file.mimeType, data: file.data)
        let body = Self.buildBody(boundary: boundary, file: part, fields: fields)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            return try JSONDecoder().decode(CreateDocumentResponse.self, from: data)
        case 401:
            throw APIError.unauthorized
        case 400..<500:
            let payload = try? JSONSerialization.jsonObject(with: data) as? [String: String]
            throw APIError.clientError(status: http.statusCode, message: payload?["error"] ?? "Couldn't replace this file.")
        default:
            throw APIError.server(status: http.statusCode, body: "Couldn't replace this file. Try again.")
        }
    }

    /// Upload one or more files to `POST /api/upload/post-media/:postId`.
    /// Each part uses the field name `files`, matching the web client.
    public func uploadPostMedia(
        postId: String,
        files: [MultipartFile],
        media: String? = nil
    ) async throws -> PostMediaUploadResponse {
        guard !files.isEmpty else {
            throw APIError.clientError(status: 400, message: "No files provided")
        }
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/post-media/\(postId)")
        let body = Self.buildBody(boundary: boundary, files: files, fields: media.map { ["media": $0] } ?? [:])
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            do {
                let decoder = JSONDecoder()
                return try decoder.decode(PostMediaUploadResponse.self, from: data)
            } catch {
                logger.error("Post media upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 413:
            throw APIError.clientError(status: 413, message: "File is too large.")
        case 415:
            throw APIError.clientError(status: 415, message: "Unsupported file type.")
        case 400..<500:
            let message = String(data: data, encoding: .utf8)
            throw APIError.clientError(status: http.statusCode, message: message)
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Upload listing photos to `POST /api/upload/listing-media/:listingId`
    /// (`backend/routes/upload.js:1049`). Each part uses the field name
    /// `files`, matching the backend multer route. Owner-only — the
    /// route verifies the listing belongs to the caller.
    public func uploadListingMedia(
        listingId: String,
        files: [MultipartFile]
    ) async throws -> ListingMediaUploadResponse {
        guard !files.isEmpty else {
            throw APIError.clientError(status: 400, message: "No files provided")
        }
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/listing-media/\(listingId)")
        let body = Self.buildBody(boundary: boundary, files: files)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            do {
                return try JSONDecoder().decode(ListingMediaUploadResponse.self, from: data)
            } catch {
                logger.error("Listing media upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 413:
            throw APIError.clientError(status: 413, message: "File is too large.")
        case 415:
            throw APIError.clientError(status: 415, message: "Unsupported file type.")
        case 400..<500:
            let message = String(data: data, encoding: .utf8)
            throw APIError.clientError(status: http.statusCode, message: message)
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Upload chat attachments to `POST /api/upload/chat-media/:roomId`.
    /// Each part uses the field name `files`, matching the backend multer route.
    public func uploadChatMedia(
        roomId: String,
        files: [MultipartFile],
        clientRequestId: String? = nil,
        media: String? = nil
    ) async throws -> ChatMediaUploadResponse {
        guard !files.isEmpty else {
            throw APIError.clientError(status: 400, message: "No files provided")
        }
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/chat-media/\(roomId)")
        var fields = clientRequestId.map { ["client_request_id": $0] } ?? [:]
        if let media { fields["media"] = media }
        let body = Self.buildBody(
            boundary: boundary,
            files: files,
            fields: fields
        )
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        return try decodeChatMedia(data, response: http)
    }

    func uploadChatMedia(
        roomId: String, prepared: ChatOutboxUpload, expectedSessionGeneration: Int, progress: (@Sendable (Double) -> Void)? = nil
    ) async throws -> ChatMediaUploadResponse {
        defer { try? FileManager.default.removeItem(at: prepared.url) }
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/chat-media/\(roomId)")
        let (data, http) = try await performUpload(
            to: url,
            boundary: prepared.boundary,
            bodyFile: prepared.url,
            expectedSessionGeneration: expectedSessionGeneration,
            patient: true,
            progress: progress
        )
        return try decodeChatMedia(data, response: http)
    }

    private func decodeChatMedia(_ data: Data, response http: HTTPURLResponse) throws -> ChatMediaUploadResponse {
        switch http.statusCode {
        case 200..<300:
            do {
                let decoder = JSONDecoder()
                return try decoder.decode(ChatMediaUploadResponse.self, from: data)
            } catch {
                logger.error("Chat media upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 413:
            throw APIError.clientError(status: 413, message: "File is too large.")
        case 415:
            throw APIError.clientError(status: 415, message: "Unsupported file type.")
        case 400..<500:
            let message = String(data: data, encoding: .utf8)
            throw APIError.clientError(status: http.statusCode, message: message)
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Replace the signed-in user's avatar via
    /// `POST /api/upload/profile-picture` (`backend/routes/upload.js:236`).
    /// Single file, field name `file`; the server resizes to 800×800 webp,
    /// writes `User.profile_picture_url`, and echoes the new URL back.
    /// Mirrors RN `api.upload.uploadProfilePicture`.
    public func uploadProfilePicture(_ file: MultipartFile) async throws -> ProfilePictureUploadResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/profile-picture")
        let body = Self.buildBody(boundary: boundary, file: file)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            do {
                return try JSONDecoder().decode(ProfilePictureUploadResponse.self, from: data)
            } catch {
                logger.error("Profile picture upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 413:
            throw APIError.clientError(status: 413, message: "That photo is too large.")
        case 415:
            throw APIError.clientError(status: 415, message: "Profile picture must be an image.")
        case 400..<500:
            let message = String(data: data, encoding: .utf8)
            throw APIError.clientError(status: http.statusCode, message: message)
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Set the picture at the top of the signed-in person's profile via `POST /api/upload/profile-cover`
    /// (`backend/routes/upload.js`): the whole picture as a JPEG (field `file`) and the part of it that shows there
    /// (field `frame`, JSON).
    public func uploadProfileCover(_ jpeg: Data, frame: ProfileCoverFrameDTO) async throws -> ProfileCoverAnswerDTO {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/profile-cover")
        let part = try String(bytes: JSONEncoder().encode(frame), encoding: .utf8) ?? ""
        let body = Self.buildBody(
            boundary: boundary,
            file: MultipartFile(fieldName: "file", filename: "cover.jpg", mimeType: "image/jpeg", data: jpeg),
            fields: ["frame": part]
        )
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            do {
                return try JSONDecoder().decode(ProfileCoverAnswerDTO.self, from: data)
            } catch {
                logger.error("Profile cover upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 400..<500:
            throw APIError.clientError(status: http.statusCode, message: String(data: data, encoding: .utf8))
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Set the photo neighbors see (How neighbors see you) via
    /// `POST /api/upload/local-profile-picture` (`backend/routes/upload.js:343`).
    /// Single file, field name `file`; it goes on the Local Profile only,
    /// never the account. Answers like `LocalProfileEndpoints.me`.
    public func uploadLocalProfilePicture(_ file: MultipartFile) async throws -> OwnLocalProfileResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/local-profile-picture")
        let body = Self.buildBody(boundary: boundary, file: file)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            do {
                return try JSONDecoder().decode(OwnLocalProfileResponse.self, from: data)
            } catch {
                logger.error("Local profile picture upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 413:
            throw APIError.clientError(status: 413, message: "That photo is too large.")
        case 415:
            throw APIError.clientError(status: 415, message: "Profile picture must be an image.")
        case 400..<500:
            let message = String(data: data, encoding: .utf8)
            throw APIError.clientError(status: http.statusCode, message: message)
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Add one portfolio item via `POST /api/files/portfolio`
    /// (`backend/routes/files.js:362`). Single file, field name `file`;
    /// `category` / `title` / `description` ride alongside as form fields
    /// and land in `File.file_context` + `File.metadata`. Mirrors RN's
    /// `api.files.uploadPortfolio`
    /// (`packages/api/src/endpoints/files.ts:29`).
    public func uploadPortfolio(
        file: MultipartFile,
        title: String,
        description: String?,
        category: String?,
        clientRequestId: String? = nil
    ) async throws -> PortfolioUploadResponse {
        var fields: [String: String] = ["title": title]
        if let clientRequestId { fields["client_request_id"] = clientRequestId }
        if let description, !description.isEmpty { fields["description"] = description }
        if let category, !category.isEmpty { fields["category"] = category }
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/files/portfolio")
        let body = Self.buildBody(boundary: boundary, file: file, fields: fields)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            do {
                return try JSONDecoder().decode(PortfolioUploadResponse.self, from: data)
            } catch {
                logger.error("Portfolio upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 413:
            throw APIError.clientError(status: 413, message: "That file is too large.")
        case 415:
            throw APIError.clientError(status: 415, message: "That file type isn't supported.")
        case 400..<500:
            let message = String(data: data, encoding: .utf8)
            throw APIError.clientError(status: http.statusCode, message: message)
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Upload a Beacon avatar or banner via
    /// `POST /api/upload/persona-media/:personaId?type=avatar|banner`
    /// (`backend/routes/upload.js:312`). Single file, field name `file`,
    /// images only — the route resizes (800×800 for avatars, 1600×600 for
    /// banners), writes `avatar_url` / `banner_url` on the persona row and
    /// echoes the new URL. Owner-only: 403 when the Beacon isn't yours.
    /// Mirrors RN `api.upload.uploadPersonaMedia`.
    public func uploadPersonaMedia(
        personaId: String,
        kind: PersonaMediaKind,
        file: MultipartFile
    ) async throws -> PersonaMediaUploadResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        var components = URLComponents(
            url: environment.apiBaseURL.appendingPathComponent("/api/upload/persona-media/\(personaId)"),
            resolvingAgainstBaseURL: false
        )
        components?.queryItems = [URLQueryItem(name: "type", value: kind.rawValue)]
        guard let url = components?.url else { throw APIError.invalidResponse }
        // The route also accepts `type` as a form field; send both so a
        // proxy that strips the query string still resolves the slot.
        let body = Self.buildBody(boundary: boundary, file: file, fields: ["type": kind.rawValue])
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            do {
                return try JSONDecoder().decode(PersonaMediaUploadResponse.self, from: data)
            } catch {
                logger.error("Beacon media upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 403:
            throw APIError.clientError(status: 403, message: "You do not have permission to edit this Beacon.")
        case 413:
            throw APIError.clientError(status: 413, message: "That image is too large.")
        case 415:
            throw APIError.clientError(status: 415, message: "Beacon media must be an image.")
        case 400..<500:
            throw APIError.clientError(status: http.statusCode, message: String(data: data, encoding: .utf8))
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Upload a business logo or banner via
    /// `POST /api/upload/business-media/:businessId?type=logo|banner`
    /// (`backend/routes/upload.js:1679`). Single file, field name `file`,
    /// images only — the route resizes (800×800 for logos, 1600×900 for
    /// banners), writes `BusinessProfile.logo_file_id` / `banner_file_id`
    /// plus the mirrored `User.profile_picture_url` / `cover_photo_url`,
    /// and echoes the new URL. Requires the `profile.edit` permission on
    /// the business (403 otherwise).
    /// Mirrors RN `api.upload.uploadBusinessMedia`
    /// (`packages/api/src/endpoints/upload.ts:498`).
    public func uploadBusinessMedia(
        businessId: String,
        kind: BusinessMediaKind,
        file: MultipartFile
    ) async throws -> BusinessMediaUploadResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        var components = URLComponents(
            url: environment.apiBaseURL.appendingPathComponent("/api/upload/business-media/\(businessId)"),
            resolvingAgainstBaseURL: false
        )
        components?.queryItems = [URLQueryItem(name: "type", value: kind.rawValue)]
        guard let url = components?.url else { throw APIError.invalidResponse }
        // The route reads `type` from the query string or the form body —
        // send both so a proxy that strips the query still resolves the slot.
        let body = Self.buildBody(boundary: boundary, file: file, fields: ["type": kind.rawValue])
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            do {
                return try JSONDecoder().decode(BusinessMediaUploadResponse.self, from: data)
            } catch {
                logger.error("Business media upload decode failed: \(error)")
                throw APIError.decoding(underlying: error)
            }
        case 401:
            throw APIError.unauthorized
        case 403:
            throw APIError.clientError(status: 403, message: "You do not have permission to edit this business profile.")
        case 413:
            throw APIError.clientError(status: 413, message: "That image is too large.")
        case 415:
            throw APIError.clientError(status: 415, message: "Business media must be an image.")
        case 400..<500:
            throw APIError.clientError(status: http.statusCode, message: String(data: data, encoding: .utf8))
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Upload images to `POST /api/upload/ai-media` for AI vision prompts.
    public func uploadAIMedia(files: [MultipartFile]) async throws -> AIMediaUploadResponse {
        guard !files.isEmpty else {
            throw APIError.clientError(status: 400, message: "No files provided")
        }
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/upload/ai-media")
        let body = Self.buildBody(boundary: boundary, files: files)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            return try JSONDecoder().decode(AIMediaUploadResponse.self, from: data)
        case 401:
            throw APIError.unauthorized
        case 400..<500:
            throw APIError.clientError(status: http.statusCode, message: String(data: data, encoding: .utf8))
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Read a home's radon result from one photo or PDF of the lab's report
    /// (`POST /api/ai/draft/radon-result`, field `file`; route
    /// `backend/routes/ai.js:281`). The server reads the report in memory and
    /// doesn't keep it; nothing is saved until the radon sheet's own Save.
    public func readRadonReport(file: MultipartFile) async throws -> AIRadonReportResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/ai/draft/radon-result")
        let body = Self.buildBody(boundary: boundary, file: file)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            return try JSONDecoder().decode(AIRadonReportResponse.self, from: data)
        case 401:
            throw APIError.unauthorized
        case 400..<500:
            throw APIError.clientError(status: http.statusCode, message: String(data: data, encoding: .utf8))
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// "Add from a document": a PDF of the home's inspection report, appraisal or listing sheet (field `file`;
    /// `POST /api/homes/:id/document-facts/read`, route `backend/routes/home.js`). The server reads it in memory and
    /// keeps nothing; the answer lists the facts it states for the household to check.
    public func readDocumentFacts(homeId: String, file: MultipartFile) async throws -> DocumentFactsAnswerDTO {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/homes/\(homeId)/document-facts/read")
        let body = Self.buildBody(boundary: boundary, file: file)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            return try JSONDecoder().decode(DocumentFactsAnswerDTO.self, from: data)
        case 401:
            throw APIError.unauthorized
        case 400..<500:
            throw APIError.clientError(status: http.statusCode, message: String(data: data, encoding: .utf8))
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// The whole post suggested from the person's photos (JPEGs, field `photos`,
    /// up to 4) and the composer's fields (`postType`, what they've written, the
    /// place) (`POST /api/ai/draft/post-suggestion`; route `backend/routes/ai.js:333`).
    /// The server reads the photos in memory and doesn't keep them; nothing is posted.
    public func suggestPost(photos: [MultipartFile], fields: [String: String]) async throws -> AIPostSuggestionResponse {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let url = environment.apiBaseURL.appendingPathComponent("/api/ai/draft/post-suggestion")
        let body = Self.buildBody(boundary: boundary, files: photos, fields: fields)
        let (data, http) = try await performUpload(to: url, boundary: boundary, body: body)
        switch http.statusCode {
        case 200..<300:
            return try JSONDecoder().decode(AIPostSuggestionResponse.self, from: data)
        case 401:
            throw APIError.unauthorized
        case 400..<500:
            throw APIError.clientError(status: http.statusCode, message: String(data: data, encoding: .utf8))
        default:
            throw APIError.server(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
    }

    /// Assemble a `multipart/form-data` body. Internal so tests can
    /// assert the exact byte layout without making a network call.
    static func buildBody(
        boundary: String,
        file: MultipartFile,
        fields: [String: String] = [:],
        extendedFilenames: Bool = false
    ) -> Data {
        buildBody(boundary: boundary, files: [file], fields: fields, extendedFilenames: extendedFilenames)
    }

    static func buildBody(
        boundary: String,
        files: [MultipartFile],
        fields: [String: String] = [:],
        extendedFilenames: Bool = false
    ) -> Data {
        var body = Data()
        for (name, value) in fields.sorted(by: { $0.key < $1.key }) {
            body.append(Data("--\(boundary)\r\n".utf8))
            body.append(Data("Content-Disposition: form-data; name=\"\(name)\"\r\n\r\n".utf8))
            body.append(Data("\(value)\r\n".utf8))
        }
        for file in files.map(\.labelledByItsBytes) {
            body.append(Data("--\(boundary)\r\n".utf8))
            let name = file.filename.addingPercentEncoding(withAllowedCharacters: CharacterSet(
                charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$&+-.^_`|~"
            )) ?? "document"
            let extended = extendedFilenames ? "; filename*=UTF-8''\(name)" : ""
            body.append(
                Data("Content-Disposition: form-data; name=\"\(file.fieldName)\"; filename=\"\(file.filename)\"\(extended)\r\n".utf8)
            )
            body.append(Data("Content-Type: \(file.mimeType)\r\n\r\n".utf8))
            body.append(file.data)
            body.append(Data("\r\n".utf8))
        }
        body.append(Data("--\(boundary)--\r\n".utf8))
        return body
    }
}

/// Hands a request body's sending progress (0 to 1) to an upload's caller.
private final class UploadProgressDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let onProgress: @Sendable (Double) -> Void

    init(onProgress: @escaping @Sendable (Double) -> Void) {
        self.onProgress = onProgress
    }

    func urlSession(
        _: URLSession,
        task _: URLSessionTask,
        didSendBodyData _: Int64,
        totalBytesSent: Int64,
        totalBytesExpectedToSend: Int64
    ) {
        guard totalBytesExpectedToSend > 0 else { return }
        onProgress(min(1, Double(totalBytesSent) / Double(totalBytesExpectedToSend)))
    }
}
