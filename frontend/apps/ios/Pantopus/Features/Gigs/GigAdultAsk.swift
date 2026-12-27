//
//  GigAdultAsk.swift
//  Pantopus
//
//  Posting, bidding on and taking a task are for people 18 and older. When the server has no answer yet it refuses with
//  403 `ADULT_CONFIRM_NEEDED`; this asks once ("Are you 18 or older?"), saves the answer (the one Pulse, Moments and
//  money between people use) and sends the request again. "Not now", and any other refusal, is thrown as before. The
//  web asks the same, in the same words (`askingAdult.ts`).
//

import UIKit

@MainActor
enum GigAdultAsk {
    /// Sends `endpoint`, asking "Are you 18 or older?" first where the server needs it.
    static func send<Response: Decodable>(
        _ endpoint: Endpoint, api: APIClient, as type: Response.Type = Response.self
    ) async throws -> Response {
        // The client's 403 error keeps the refusal's sentence and drops its code, so the answer is read here.
        let reply = try await api.requestDataResponse(endpoint, includingForbidden: true)
        guard reply.response.statusCode == 403 else {
            do {
                let decoder = JSONDecoder()
                decoder.dateDecodingStrategy = .iso8601
                return try decoder.decode(type, from: reply.data)
            } catch {
                throw APIError.decoding(underlying: error)
            }
        }
        let refusal = APIError.forbidden(message: APIError.readableForbiddenMessage(reply.data))
        guard APIError.code(in: String(data: reply.data, encoding: .utf8)) == "ADULT_CONFIRM_NEEDED",
              await confirmed(refusal.errorDescription) else { throw refusal }
        _ = try await api.request(MoneyEndpoints.adultConfirm(), as: JSONValue.self)
        return try await api.request(endpoint, as: type)
    }

    /// Asks, and keeps a yes, for an answer that said so itself instead of refusing. True once the server has it.
    static func confirm(_ message: String?, api: APIClient) async throws -> Bool {
        guard await confirmed(message) else { return false }
        _ = try await api.request(MoneyEndpoints.adultConfirm(), as: JSONValue.self)
        return true
    }

    /// The question, over whatever is on screen (the bid sheet is itself a sheet). False when nothing can present it.
    private static func confirmed(_ message: String?) async -> Bool {
        guard let top = topViewController() else { return false }
        return await withCheckedContinuation { answer in
            let alert = UIAlertController(title: "Are you 18 or older?", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Not now", style: .cancel) { _ in answer.resume(returning: false) })
            let yes = UIAlertAction(title: "I'm 18 or older", style: .default) { _ in answer.resume(returning: true) }
            alert.addAction(yes)
            alert.preferredAction = yes
            top.present(alert, animated: true)
        }
    }

    private static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        var top = (scene?.windows.first(where: \.isKeyWindow) ?? scene?.windows.first)?.rootViewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }
}
