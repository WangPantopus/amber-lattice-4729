//
//  APIClient.swift
//  Pantopus
//
//  Async/await HTTP client with typed errors, ETag-aware in-memory response
//  caching, and exponential-backoff retry for idempotent GETs. Every feature
//  accesses the backend through this — no direct `URLSession.shared` in
//  feature code.
//

// swiftlint:disable file_length type_body_length

import Foundation
import Logging

/// Pantopus's HTTP client. Owns a dedicated ephemeral `URLSession` whose
/// cache never touches disk; emits typed `APIError` values; retries
/// transient failures on idempotent methods.
@Observable
final class APIClient: @unchecked Sendable {
    /// Singleton for the live app. Unit tests construct their own
    /// instance. Under `UI_TESTS_STUB_API=1` the lazy initializer wires
    /// in `UITestStubProtocol` so XCUITests can drive the network surface
    /// without a real backend.
    static let shared: APIClient = {
        #if DEBUG
        if ProcessInfo.processInfo.environment["UI_TESTS_STUB_API"] == "1" {
            return APIClient.makeUITestStubbed()
        }
        #endif
        return APIClient()
    }()

    #if DEBUG
    /// Build an `APIClient` whose `URLSession` routes every request
    /// through `UITestStubProtocol`. Only used by UI-test launches.
    private static func makeUITestStubbed() -> APIClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [UITestStubProtocol.self]
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        return APIClient(
            session: URLSession(configuration: config),
            retryPolicy: .none
        )
    }
    #endif

    /// Header names pinned by docs/persistent-login/CONTRACT.md ("Headers").
    static let deviceIdHeader = "X-Device-Id"
    static let clientPlatformHeader = "X-Client-Platform"
    static let dpopHeader = "DPoP"
    static let stepUpHeader = "X-Step-Up"

    static var clientPlatformValue: String {
        "ios-\(Bundle.main.appVersion)"
    }

    private let session: URLSession
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder
    private let logger = Logger(label: "app.pantopus.ios.APIClient")
    private let environment: AppEnvironment
    private let retryPolicy: RetryPolicy

    /// The `AuthManager` this client asks for tokens, DPoP proofs, refreshes
    /// and step-up. `AuthManager.init` registers itself here, so a test that
    /// builds `AuthManager(store:apiClient:)` gets a fully wired pair; the
    /// live app resolves to `AuthManager.shared`. Weak: the manager owns the
    /// client, not the other way round.
    @ObservationIgnored
    weak var authProvider: AuthManager?

    @MainActor
    private var auth: AuthManager {
        authProvider ?? AuthManager.shared
    }

    /// The API origin (`https://api.pantopus.com`) — the `htu` prefix of
    /// every DPoP proof.
    var apiBaseURL: URL {
        environment.apiBaseURL
    }

    /// Absolute URL for `path` — used by `AuthManager` to build DPoP proofs
    /// for the endpoints whose proof needs `rth` (refresh / logout).
    func url(forPath path: String) -> URL {
        environment.apiBaseURL.appendingPathComponent(path)
    }

    /// - Parameters:
    ///   - environment: API target + base URL.
    ///   - session: Inject a custom session for tests. Defaults to an
    ///     ephemeral session whose response cache lives in memory only.
    ///   - retryPolicy: Retry configuration.
    init(
        environment: AppEnvironment = .current,
        session: URLSession? = nil,
        retryPolicy: RetryPolicy = .default
    ) {
        self.environment = environment
        self.retryPolicy = retryPolicy

        if let session {
            self.session = session
        } else {
            // Ephemeral: the cache, cookies and credentials stay in memory.
            // Replies carry door codes, medical cards, the wallet and the
            // profile, and a disk cache kept them while signed in (CFNetwork
            // stores a 200 GET that has no `Cache-Control`). In memory,
            // URLSession still honours Cache-Control, ETag and If-None-Match
            // when the policy allows it. Feature code can override
            // per-request via `Endpoint.cachePolicy`.
            let config = URLSessionConfiguration.ephemeral
            config.requestCachePolicy = .useProtocolCachePolicy
            config.timeoutIntervalForRequest = 20
            config.timeoutIntervalForResource = 60
            // Redirects keep the credentials on the API's own origin (`APIRedirectGuard`).
            self.session = URLSession(configuration: config, delegate: APIRedirectGuard.shared, delegateQueue: nil)
        }

        let decoder = JSONDecoder()
        // We do NOT set `convertFromSnakeCase` globally — many DTOs mix
        // snake_case and camelCase in the same response, so per-field
        // `CodingKeys` are the source of truth.
        decoder.dateDecodingStrategy = .iso8601
        self.decoder = decoder

        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        self.encoder = encoder
    }

    // MARK: - Public API

    /// Perform a request and decode the response body as `Response`.
    func request<Response: Decodable>(
        _ endpoint: Endpoint,
        as _: Response.Type = Response.self,
        expectedSessionGeneration: Int? = nil
    ) async throws -> Response {
        let data = try await executeWithRetry(endpoint, expectedSessionGeneration: expectedSessionGeneration).data
        if Response.self == EmptyResponse.self, data.isEmpty {
            // swiftlint:disable:next force_cast
            return EmptyResponse() as! Response
        }
        do {
            return try decoder.decode(Response.self, from: data)
        } catch {
            logger.error(
                "Decode error for \(endpoint.path)",
                metadata: ["error": .string("\(error)")]
            )
            await Observability.shared.capture(error)
            throw APIError.decoding(underlying: error)
        }
    }

    /// Void convenience. Throws on non-2xx; returns `EmptyResponse` otherwise.
    @discardableResult
    func request(_ endpoint: Endpoint) async throws -> EmptyResponse {
        try await request(endpoint, as: EmptyResponse.self)
    }

    /// Perform a request and return the raw response body — for binary
    /// artifacts (e.g. the residency-letter PDF), not JSON.
    func requestData(_ endpoint: Endpoint) async throws -> Data {
        try await executeWithRetry(endpoint).data
    }

    /// Binary artifacts may carry a receipt in their response headers. Keep
    /// the same authentication, refresh and cache handling as typed requests.
    func requestDataResponse(
        _ endpoint: Endpoint, includingForbidden: Bool = false, includingNotFound: Bool = false
    ) async throws -> DataResponse {
        try await executeWithRetry(endpoint, includingForbidden: includingForbidden, includingNotFound: includingNotFound)
    }

    struct DataResponse {
        let data: Data
        let response: HTTPURLResponse
    }

    /// `Result`-returning variant for call sites that prefer explicit
    /// handling over `try`.
    func perform<Response: Decodable>(
        _ endpoint: Endpoint,
        as type: Response.Type = Response.self
    ) async -> APIResult<Response> {
        do {
            return try await .success(request(endpoint, as: type))
        } catch let error as APIError {
            return .failure(error)
        } catch {
            return .failure(.decoding(underlying: error))
        }
    }

    // MARK: - Push token

    /// `POST /api/notifications/register` (`backend/routes/notifications.js`).
    /// Carries `deviceId` so the backend can link the APNs token to the
    /// `AuthDevice` row, and re-runs `/api/auth/devices/register` because a
    /// push-token change is one of the contract's re-register triggers.
    func registerPushToken(_ token: String, platform: String) async {
        // No session yet (fresh install, signed out): remember the token so
        // the device registration that follows sign-in carries it. Posting
        // it now would 401, and that 401 ends a session that never existed
        // ("Your session has expired" on first launch).
        guard case .signedIn = await auth.state else {
            await auth.pushTokenDidChange(token)
            return
        }
        let deviceId = await auth.deviceId
        var body: [String: String] = ["token": token, "platform": platform]
        if let deviceId {
            body["deviceId"] = deviceId
        }
        do {
            try await request(
                Endpoint(
                    method: .post,
                    path: "/api/notifications/register",
                    body: body
                )
            )
        } catch {
            logger.warning(
                "Push token registration failed",
                metadata: ["error": .string("\(error)")]
            )
        }
        await auth.pushTokenDidChange(token)
    }

    // MARK: - Raw send (no interceptors)

    /// Status + body of one request with **no** retry, refresh, DPoP or
    /// step-up interception. `AuthManager` uses it for `/refresh` and
    /// `/logout`, where it needs the 401 body (`{ error, code }`) that the
    /// typed path discards, and where the interceptors would recurse.
    /// Transport failures surface as `APIError.transport`.
    func sendRaw(_ endpoint: Endpoint) async throws -> RawResponse {
        let request = try await buildRequest(for: endpoint)
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch let error as URLError {
            throw APIError.transport(underlying: error)
        } catch {
            throw APIError.invalidResponse
        }
        guard let http = response as? HTTPURLResponse else {
            throw APIError.invalidResponse
        }
        logger.debug("API \(endpoint.method.rawValue) \(endpoint.path) -> \(http.statusCode) (raw)")
        return RawResponse(status: http.statusCode, data: data)
    }

    struct RawResponse {
        let status: Int
        let data: Data
    }

    /// Drop every cached HTTP response. Called on sign-out so the next
    /// account can never see the previous one's cached reads.
    func purgeCache() {
        session.configuration.urlCache?.removeAllCachedResponses()
    }

    /// Earlier builds kept replies in an on-disk `URLCache` ("pantopus-http",
    /// which CFNetwork places under Library/Caches/<bundle id>/) until
    /// sign-out. Delete what an update left behind; the ephemeral session
    /// never writes there. Called at launch, before the app lock.
    static func removeLegacyDiskCache() {
        DispatchQueue.global(qos: .utility).async {
            guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
                return
            }
            var folders = [caches]
            if let bundleID = Bundle.main.bundleIdentifier {
                folders.append(caches.appendingPathComponent(bundleID, isDirectory: true))
            }
            for folder in folders {
                try? FileManager.default.removeItem(at: folder.appendingPathComponent("pantopus-http", isDirectory: true))
            }
        }
    }

    // MARK: - Retry loop

    @MainActor
    // swiftlint:disable:next cyclomatic_complexity
    private func executeWithRetry(
        _ endpoint: Endpoint,
        includingForbidden: Bool = false,
        includingNotFound: Bool = false,
        expectedSessionGeneration: Int? = nil
    ) async throws -> DataResponse {
        let (sessionOwner, generation) = (auth, auth.requestSessionGeneration)
        if let expectedSessionGeneration, generation != expectedSessionGeneration { throw CancellationError() }
        let checkSession: @MainActor () throws -> Void = { [self] in
            guard endpoint.authenticated else { return }
            guard auth === sessionOwner else { throw CancellationError() }
            try sessionOwner.requireRequestSession(generation)
        }
        let shouldRetry = endpoint.method.isIdempotent && endpoint.retries
        var attempt = 0
        // One silent token refresh per request. On a 401 for an authenticated
        // call we ask AuthManager to refresh (single-flight) and replay once
        // with the new token; only if that fails do we sign out. Refresh is
        // attempted regardless of HTTP method — a 401 is rejected at the auth
        // middleware before any side effect, so replaying is safe.
        var didAttemptRefresh = false
        // One step-up round per request: a 403 `STEP_UP_REQUIRED` runs the
        // step-up provider and replays once with `X-Step-Up`.
        var didAttemptStepUp = false
        var stepUpToken: String?
        // Proactive refresh: when the access token is within 120 s of expiry
        // renew it *before* sending, so a cold start never pays the 401 tax.
        // Never for the refresh endpoint itself (single-flight recursion) and
        // never for unauthenticated calls.
        // Who runs Pantopus AI is told, and agreed to, before anything goes to it.
        let aiHeaders = try await AINotice.shared.admit(method: endpoint.method.rawValue, path: endpoint.path)
        try checkSession()
        if endpoint.authenticated, sessionOwner.isAccessTokenExpiringSoon {
            let outcome = await sessionOwner.refreshIfPossible()
            try checkSession()
            if outcome == .authRejected {
                // The session is dead server-side; the request would 401
                // anyway. End it now with the reason the refresh reported.
                await sessionOwner.handleUnauthorized()
                throw APIError.unauthorized
            }
            // Only a new token uses up the silent refresh. After a blip
            // (offline, auth busy) the old token goes out; if it has lapsed,
            // its 401 refreshes once more below and keeps the session when
            // auth is still busy, instead of signing out.
            didAttemptRefresh = outcome == .rotated
        }
        while true {
            try checkSession()
            let request = try await scopedRequest(endpoint, stepUpToken: stepUpToken, headers: aiHeaders, checkSession: checkSession)
            do {
                let response = try await executeOnce(
                    request, endpoint: endpoint, includingForbidden: includingForbidden, includingNotFound: includingNotFound
                )
                try checkSession()
                let same = auth === sessionOwner && sessionOwner.requestSessionGeneration == generation
                return ShownMarks.noted(response, data: response.data, path: endpoint.path, sameSignIn: same)
            } catch let signal as StepUpRequiredSignal {
                try checkSession()
                guard endpoint.authenticated, endpoint.asksForProofAgain, !didAttemptStepUp else { throw APIError.forbidden() }
                didAttemptStepUp = true
                let token = await sessionOwner.obtainStepUpToken(purpose: signal.purpose, methods: signal.methods)
                try checkSession()
                guard let token else {
                    throw APIError.forbidden()
                }
                stepUpToken = token
                continue
            } catch let error as APIError {
                try checkSession()
                switch error {
                case .unauthorized where endpoint.verifiesCredential:
                    // The *presented credential* (a password for step-up /
                    // reauthenticate) was refused — the session is fine.
                    // Never refresh-and-replay (it would resend the wrong
                    // password) and never sign out.
                    throw error
                case .unauthorized where endpoint.authenticated && !didAttemptRefresh:
                    didAttemptRefresh = true
                    let outcome = await sessionOwner.refreshIfPossible()
                    try checkSession()
                    switch outcome {
                    case .rotated:
                        continue
                    case .authRejected:
                        // Refresh token expired/revoked — end the session.
                        await sessionOwner.handleUnauthorized()
                        throw error
                    case .transient:
                        // Couldn't refresh due to a network/server blip. Do NOT
                        // sign out — surface a transport error so callers (and
                        // session restore) keep the session and can retry.
                        throw APIError.transport(underlying: URLError(.networkConnectionLost))
                    }
                case .unauthorized:
                    // Unauthenticated endpoint (login/refresh/…) or refresh
                    // already tried and the replay still 401'd.
                    if endpoint.authenticated {
                        await sessionOwner.handleUnauthorized()
                    }
                    throw error
                default:
                    if !shouldRetry || !error.isTransient || attempt >= retryPolicy.maxRetries {
                        throw error
                    }
                    attempt += 1
                    let delay = retryPolicy.delay(forAttempt: attempt)
                    logger.info(
                        "Retry \(attempt)/\(self.retryPolicy.maxRetries) after \(Int(delay * 1000))ms for \(endpoint.path)"
                    )
                    try await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
                }
            }
        }
    }

    /// Build each attempt with the rotated token, then recheck its opening session
    /// before dispatch. Auth decisions and their guards run on the same actor.
    @MainActor
    private func scopedRequest(
        _ endpoint: Endpoint, stepUpToken: String?, headers: [String: String], checkSession: @MainActor () throws -> Void
    ) async throws -> URLRequest {
        var extraHeaders = headers
        extraHeaders[Self.stepUpHeader] = stepUpToken
        let request = try await buildRequest(for: endpoint, extraHeaders: extraHeaders)
        try checkSession()
        if let dispatchGuard = endpoint.dispatchGuard {
            try dispatchGuard()
            if endpoint.authenticated {
                let currentAuthorization = auth.accessToken.map { "Bearer \($0)" }
                guard request.value(forHTTPHeaderField: "Authorization") == currentAuthorization else { throw CancellationError() }
            }
        }
        return request
    }

    /// Internal signal thrown by `executeOnce` for a 403 whose body is
    /// `{ code: "STEP_UP_REQUIRED", purpose, methods }`. `executeWithRetry`
    /// converts it into a step-up round or a plain `.forbidden`.
    private struct StepUpRequiredSignal: Error {
        let purpose: String?
        let methods: [String]
    }

    private func executeOnce(
        _ request: URLRequest, endpoint: Endpoint, includingForbidden: Bool, includingNotFound: Bool
    ) async throws -> DataResponse {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch let error as URLError {
            throw APIError.transport(underlying: error)
        } catch {
            throw APIError.invalidResponse
        }
        // An endpoint that opts out of the protocol cache must not leave a
        // copy behind either: `URLRequest.CachePolicy` only governs *reads*,
        // so CFNetwork still heuristically stores a 200 GET with no
        // `Cache-Control` in the session's in-memory cache. Sensitive
        // reads (e.g. the business private record — legal name, tax id) rely
        // on this purge, so the bytes never outlive the request.
        if endpoint.cachePolicy != .useProtocolCachePolicy {
            session.configuration.urlCache?.removeCachedResponse(for: request)
        }
        guard let http = response as? HTTPURLResponse else {
            throw APIError.invalidResponse
        }
        logger.debug("API \(endpoint.method.rawValue) \(endpoint.path) -> \(http.statusCode)")
        warnIfResponseExceedsBudget(path: endpoint.path, byteCount: data.count)

        switch http.statusCode {
        case 200..<300, 304:
            return DataResponse(data: data, response: http)
        case 401:
            // Refresh + sign-out decisions are made in executeWithRetry.
            throw unauthorizedError(data, endpoint: endpoint)
        case 403:
            // `STEP_UP_REQUIRED` is the one 403 the client can recover from
            // (CONTRACT "Client behaviour"): surface it as a signal so the
            // retry loop can run step-up and replay once.
            if let body = AuthErrorBody.decode(data), body.code == "STEP_UP_REQUIRED" {
                throw StepUpRequiredSignal(purpose: body.purpose, methods: body.methods ?? [])
            }
            // An explicit caller may inspect a denied application's context
            // (e.g. pending residency). Authentication/step-up still run above;
            // callers must inspect the status before interpreting any payload.
            if includingForbidden { return DataResponse(data: data, response: http) }
            throw APIError.forbidden(message: APIError.readableForbiddenMessage(data))
        case 404:
            // Atomic command recovery may carry a bound rejected receipt on
            // 404. Opt-in callers must validate its actor, Home and original
            // command; authentication and step-up retain their normal behavior.
            return try notFoundResponse(data, response: http, includeBody: includingNotFound)
        case 400..<500:
            let message = String(data: data, encoding: .utf8)
            throw APIError.clientError(status: http.statusCode, message: message)
        default:
            await reportServerError(endpoint, status: http.statusCode)
            let body = String(data: data, encoding: .utf8) ?? ""
            throw APIError.server(status: http.statusCode, body: body)
        }
    }

    private func reportServerError(_ endpoint: Endpoint, status: Int) async {
        guard endpoint.reportsServerErrors else { return }
        await Observability.shared.capture(
            message: "API \(endpoint.method.rawValue) \(endpoint.path) -> \(status)",
            level: .error
        )
    }

    private func unauthorizedError(_ data: Data, endpoint: Endpoint) -> APIError {
        // Credential-issuing requests can fail device proof even when
        // the password is correct. Preserve that cause for the auth UI.
        if !endpoint.authenticated, endpoint.requiresDPoP,
           let code = AuthErrorBody.decode(data)?.code,
           ["DPOP_REQUIRED", "DPOP_INVALID", "DPOP_REPLAY"].contains(code) {
            return .clientError(status: 401, message: String(data: data, encoding: .utf8))
        }
        return .unauthorized
    }

    private func notFoundResponse(_ data: Data, response: HTTPURLResponse, includeBody: Bool) throws -> DataResponse {
        guard includeBody else { throw APIError.notFound }
        return DataResponse(data: data, response: response)
    }

    // MARK: - Building requests

    /// The endpoint's path on the API's address, before its query.
    private func pathComponents(for endpoint: Endpoint) throws -> URLComponents {
        // `appendingPathComponent` encodes the path but keeps `.` and `..`
        // segments, which a proxy that normalizes paths resolves to another
        // route. No endpoint has one; only an id from a link or a payload can.
        // A segment an endpoint encoded itself ("%2E%2E", "%2F") is judged as what it stands for.
        guard endpoint.path.split(separator: "/").allSatisfy(Self.staysOneSegment) else {
            throw APIError.invalidURL
        }
        guard var components = URLComponents(
            url: environment.apiBaseURL.appendingPathComponent(endpoint.path),
            resolvingAgainstBaseURL: false
        ) else {
            throw APIError.invalidURL
        }
        // Many endpoints encode an id before putting it in their path, and `appendingPathComponent` then encodes the
        // "%" of that again ("%20" went out as "%2520", I-H12): the server read an id with "%20" in it and answered
        // not found. An escape the endpoint wrote is sent as written. Ids here are UUIDs and slugs, which hold no "%",
        // so nothing that worked changes. An escape of `/`, `\`, `.` or a control character stays encoded twice: the
        // server reads it as text, never as a separator or a dot segment.
        if endpoint.path.contains("%") {
            components.percentEncodedPath = components.percentEncodedPath.replacingOccurrences(
                of: "%25(?![01][0-9A-Fa-f]|2[EeFf]|5[Cc]|7[Ff])([0-9A-Fa-f]{2})", with: "%$1", options: .regularExpression
            )
        }
        return components
    }

    /// Whether `segment` of an endpoint's path, read as what it stands for with every layer of encoding undone,
    /// is still one segment: not `.` or `..`, and no `/` or `\` inside.
    private static func staysOneSegment(_ segment: Substring) -> Bool {
        var plain = String(segment)
        while true {
            if plain == "." || plain == ".." || plain.contains("/") || plain.contains("\\") { return false }
            // Each decoding shortens the text, so this ends; nil or no change means nothing is left to decode.
            guard let decoded = plain.removingPercentEncoding, decoded != plain else { return true }
            plain = decoded
        }
    }

    private func buildRequest(for endpoint: Endpoint, extraHeaders: [String: String] = [:]) async throws -> URLRequest {
        var components = try pathComponents(for: endpoint)
        if !endpoint.query.isEmpty {
            components.queryItems = endpoint.query
                .sorted { $0.key < $1.key }
                .map { URLQueryItem(name: $0.key, value: $0.value) }
            // URLComponents leaves "+" bare in query values (legal per RFC
            // 3986), but Express decodes bare "+" as a space — which
            // corrupts ISO-8601 cursor timestamps like "…+00:00". Encode
            // it explicitly so the backend sees the literal plus.
            components.percentEncodedQuery = components.percentEncodedQuery?
                .replacingOccurrences(of: "+", with: "%2B")
        }
        guard let url = components.url else { throw APIError.invalidURL }

        var request = URLRequest(url: url, cachePolicy: endpoint.cachePolicy)
        if let timeout = endpoint.timeout {
            request.timeoutInterval = timeout
        }
        request.httpMethod = endpoint.method.rawValue
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(
            Self.clientPlatformValue,
            forHTTPHeaderField: Self.clientPlatformHeader
        )
        // The endpoint's own headers, then what its path asks for: a profile page's parts, and the proof of a place
        // relic this reader opened (`RelicOpenProof`).
        let byPath = ProfilePageParts.headers(for: endpoint.path).merging(RelicOpenProof.headers(for: endpoint.path)) { own, _ in own }
        for (key, value) in endpoint.headers.merging(byPath, uniquingKeysWith: { own, _ in own }) {
            request.setValue(value, forHTTPHeaderField: key)
        }
        for (key, value) in extraHeaders {
            request.setValue(value, forHTTPHeaderField: key)
        }

        // Device identity travels on every request once it exists (CONTRACT
        // "Headers"): the backend uses it for push-token linkage and audit,
        // never as proof — proof is the DPoP signature.
        if endpoint.namesDevice, let deviceId = await auth.deviceId {
            request.setValue(deviceId, forHTTPHeaderField: Self.deviceIdHeader)
        }

        if endpoint.authenticated, let token = await auth.accessToken {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        // Proof-of-possession for the credential-issuing / key-bound routes.
        // Built per attempt: `jti` is single-use server-side, so a replayed
        // request must carry a fresh proof.
        if endpoint.requiresDPoP, request.value(forHTTPHeaderField: Self.dpopHeader) == nil,
           let proof = await auth.dpopProof(method: endpoint.method.rawValue, url: url) {
            request.setValue(proof, forHTTPHeaderField: Self.dpopHeader)
        }

        if let bodyData = endpoint.bodyData {
            request.httpBody = bodyData
        } else if let body = endpoint.body {
            request.httpBody = try encoder.encode(AnyEncodable(body))
        }

        return request
    }

    // MARK: - Response-size budgets (P13)

    /// Hot read endpoints whose response should stay under the
    /// per-request size budget. Anything larger trips a warn-level log
    /// and (when wired in P15) a Sentry breadcrumb so we catch
    /// regressions before they ship.
    private static let responseSizeWatchPaths: [String] = [
        "/api/hub",
        "/api/mailbox",
        "/api/homes/my-homes"
    ]

    /// Per-path size budget in bytes (500 KB).
    private static let responseSizeBudgetBytes: Int = 500_000

    /// Log a warning when a watched endpoint exceeds the size budget.
    /// Called from `executeOnce` after a successful 2xx so retries don't
    /// double-count.
    private func warnIfResponseExceedsBudget(path: String, byteCount: Int) {
        guard byteCount > Self.responseSizeBudgetBytes else { return }
        let watched = Self.responseSizeWatchPaths.contains { path.hasPrefix($0) }
        guard watched else { return }
        let kib = byteCount / 1024
        logger.warning(
            "API response size budget exceeded for \(path): \(kib) KB > 500 KB"
        )
    }
}

// MARK: - Endpoint

/// A fully-described outbound HTTP call. Prefer the feature-scoped helpers
/// in `Networking/Endpoints/` over constructing this by hand.
public struct Endpoint: Sendable {
    public enum Method: String, Sendable {
        case get = "GET"
        case post = "POST"
        case put = "PUT"
        case patch = "PATCH"
        case delete = "DELETE"

        /// Only idempotent methods are retried by the client.
        public var isIdempotent: Bool {
            self == .get || self == .put || self == .delete
        }
    }

    public let dispatchGuard: (@MainActor @Sendable () throws -> Void)?
    public let method: Method
    public let path: String
    public let query: [String: String]
    public let body: (any Encodable & Sendable)?
    /// Exact protected command bytes, retained before the first submission.
    public let bodyData: Data?
    public let headers: [String: String]
    public let authenticated: Bool
    public let cachePolicy: URLRequest.CachePolicy
    /// Per-request override of the session's 20s inactivity timeout.
    /// Use for slow single-shot endpoints (e.g. AI vision drafts allow
    /// 30s server-side).
    public let timeout: TimeInterval?
    /// Attach a `DPoP` proof signed by the device key (RFC 9449). Set on
    /// the credential-issuing routes (`/login`, `/oauth/*`) and the
    /// key-bound registry routes (`/api/auth/devices/register`, `/step-up`,
    /// `/step-up-key`). `/refresh` and `/logout` build their proof in
    /// `AuthManager` instead because it must carry `rth`.
    public let requiresDPoP: Bool
    /// A Bearer route whose 401 means "the credential in the body was
    /// wrong" (password step-up, reauthenticate) rather than "the session
    /// is dead". `APIClient` surfaces that 401 as `.unauthorized` without
    /// the silent refresh + replay (which would resend the wrong password)
    /// and without signing the user out. The pre-flight refresh still runs,
    /// so the Bearer itself is fresh when the call goes out.
    public let verifiesCredential: Bool
    /// Report a 5xx answer as an app error. Off where a 5xx is a routine
    /// answer: `/api/link-preview` answers 502 for every link whose page
    /// didn't load.
    public let reportsServerErrors: Bool
    /// Off for a quick check that must answer within its own budget (one try, no retry after a blip): the Around you
    /// check of a `/posts/<id>` link (AYM contract §3.6) opens the post page instead.
    public let retries: Bool
    /// False where the request brings a proof that is good once, and the caller looks first whether it counted already. Otherwise a refused
    /// proof is asked for again right here.
    public var asksForProofAgain = true
    /// Off, with `authenticated` off, for a plain count that says neither who sent it nor from which phone.
    public let namesDevice: Bool

    public init(
        method: Method,
        path: String,
        query: [String: String] = [:],
        body: (any Encodable & Sendable)? = nil,
        bodyData: Data? = nil,
        headers: [String: String] = [:],
        authenticated: Bool = true,
        cachePolicy: URLRequest.CachePolicy = .useProtocolCachePolicy,
        timeout: TimeInterval? = nil,
        requiresDPoP: Bool = false,
        verifiesCredential: Bool = false,
        reportsServerErrors: Bool = true,
        retries: Bool = true,
        namesDevice: Bool = true,
        dispatchGuard: (@MainActor @Sendable () throws -> Void)? = nil
    ) {
        self.dispatchGuard = dispatchGuard
        self.method = method
        self.path = path
        self.query = query
        self.body = body
        self.bodyData = bodyData
        self.headers = headers
        self.authenticated = authenticated
        self.cachePolicy = cachePolicy
        self.timeout = timeout
        self.requiresDPoP = requiresDPoP
        self.verifiesCredential = verifiesCredential
        self.reportsServerErrors = reportsServerErrors
        self.retries = retries
        self.namesDevice = namesDevice
    }
}

// MARK: - Retry policy

/// Exponential-backoff retry policy with jitter.
public struct RetryPolicy: Sendable {
    public let maxRetries: Int
    public let baseDelay: TimeInterval
    public let maxDelay: TimeInterval

    public init(maxRetries: Int, baseDelay: TimeInterval, maxDelay: TimeInterval) {
        self.maxRetries = maxRetries
        self.baseDelay = baseDelay
        self.maxDelay = maxDelay
    }

    /// 2 retries, 300ms base → ~300ms + 900ms (both with ±20% jitter).
    public static let `default` = RetryPolicy(
        maxRetries: 2,
        baseDelay: 0.300,
        maxDelay: 5.0
    )

    /// No retries; used from tests that want to assert single-shot behaviour.
    public static let none = RetryPolicy(maxRetries: 0, baseDelay: 0, maxDelay: 0)

    /// Compute the delay before attempt `attempt` (1-indexed).
    public func delay(forAttempt attempt: Int) -> TimeInterval {
        let exponential = baseDelay * pow(3.0, Double(attempt - 1))
        let capped = min(exponential, maxDelay)
        let jitter = Double.random(in: 0.8...1.2)
        return capped * jitter
    }
}

// MARK: - Helpers

/// Empty response sentinel for endpoints that return no body.
public struct EmptyResponse: Decodable, Sendable {
    public init() {}
}

/// Erases any `Encodable` into something JSONEncoder can handle when we
/// only know the concrete type at the call site.
struct AnyEncodable: Encodable, @unchecked Sendable {
    private let encodeClosure: (any Encoder) throws -> Void
    init(_ wrapped: some Encodable) {
        encodeClosure = wrapped.encode
    }

    func encode(to encoder: any Encoder) throws {
        try encodeClosure(encoder)
    }
}

private extension Bundle {
    var appVersion: String {
        (infoDictionary?["CFBundleShortVersionString"] as? String) ?? "0.0.0"
    }
}
