//
//  SchedulingClient.swift
//  Pantopus
//
//  Foundation (I0b) — an optional thin convenience over `APIClient` that maps a
//  thrown `APIError` to the typed `SchedulingError` (so callers get parsed 409
//  `alternatives` / validation `details` / first-class states for free).
//  Feature streams may use this or call `APIClient` directly. Internal because
//  it wraps the internal `APIClient`.
//

import Foundation

/// Convenience wrapper that re-maps `APIError` to `SchedulingError`. Owner
/// context is supplied by the endpoint builders (`SchedulingEndpoints`), so this
/// only needs to fold error handling.
struct SchedulingClient {
    static let shared = SchedulingClient(client: .shared)

    private let client: APIClient

    init(client: APIClient) {
        self.client = client
    }

    /// Perform a request and decode `Response`, re-mapping failures to
    /// `SchedulingError`.
    func request<Response: Decodable>(
        _ endpoint: Endpoint,
        as _: Response.Type = Response.self
    ) async throws -> Response {
        do {
            return try await client.request(endpoint)
        } catch let error as APIError {
            throw SchedulingError.from(error)
        }
    }

    /// Like `request`, with a refusal's body kept beside its error (`SchedulingRefusal`), for an answer that carries
    /// more than its sentence (a quote's visit's choices, decision 1).
    func requestKeepingBody<Response: Decodable>(
        _ endpoint: Endpoint,
        as _: Response.Type = Response.self
    ) async throws -> Response {
        do {
            return try await client.request(endpoint)
        } catch let error as APIError {
            let body: String? = switch error {
            case let .clientError(_, message): message
            case let .server(_, text): text
            default: nil
            }
            throw SchedulingRefusal(error: SchedulingError.from(error), body: body)
        }
    }

    /// What a booking link answers: its times, or what else its business offers for the service while it can't be booked.
    enum LinkAnswer {
        case times(PublicSlotsResponse)
        case otherWays(OtherWays)
    }

    /// A link's times. Switched off (404) or paused, the server says beside the answer older apps know what else can be
    /// done; without that, or with nothing this build can open, it reads as it always has.
    @MainActor
    func link(_ endpoint: Endpoint) async throws -> LinkAnswer {
        do {
            let answer = try await client.requestDataResponse(endpoint, includingNotFound: true)
            let decoder = JSONDecoder()
            if let said = (try? decoder.decode(OtherWaysAnswer.self, from: answer.data))?.otherWays, let other = OtherWays(said) {
                return .otherWays(other)
            }
            guard answer.response.statusCode != 404 else { throw SchedulingError.from(.notFound, data: answer.data) }
            guard let times = try? decoder.decode(PublicSlotsResponse.self, from: answer.data) else { throw SchedulingError.decoding }
            return .times(times)
        } catch let error as APIError {
            throw SchedulingError.from(error)
        }
    }

    /// Perform a no-body request, re-mapping failures to `SchedulingError`.
    @discardableResult
    func send(_ endpoint: Endpoint) async throws -> EmptyResponse {
        do {
            return try await client.request(endpoint)
        } catch let error as APIError {
            throw SchedulingError.from(error)
        }
    }

    /// Fetch a raw artifact (e.g. an `.ics`), re-mapping failures.
    func data(_ endpoint: Endpoint) async throws -> Data {
        do {
            return try await client.requestData(endpoint)
        } catch let error as APIError {
            throw SchedulingError.from(error)
        }
    }
}

/// A refusal with its body, from `requestKeepingBody`.
struct SchedulingRefusal: Error {
    let error: SchedulingError
    let body: String?
}
