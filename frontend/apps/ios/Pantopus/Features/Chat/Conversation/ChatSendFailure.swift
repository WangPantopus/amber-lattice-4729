import Foundation

/// What a failed try says about a message waiting to be sent: try again, when, or give up.
enum ChatSendFailure {
    /// The server won't take it from this person; sending it again can't succeed.
    static func isRefused(_ error: any Error) -> Bool {
        if case ChatReplyScopeError.differentAudience = error { return true }
        if case APIError.forbidden = error { return true }
        if case let APIError.clientError(status, _) = error { return status == 403 }
        return false
    }

    /// Nothing is known to be wrong with the message itself: it goes again, on its own.
    static func isTransient(_ error: any Error) -> Bool {
        if let error = error as? APIError { return isTransient(error) }
        // Storage: the phone locked, or its disk is full. A file that is gone stays gone.
        if let error = error as? CocoaError { return ![.fileReadNoSuchFile, .fileNoSuchFile].contains(error.code) }
        if error is POSIXError { return true }
        return (error as? URLError).map { $0.code != .cancelled } ?? false
    }

    private static func isTransient(_ error: APIError) -> Bool {
        if error.isTransient { return true }
        switch error {
        // No answer came at all: a hotel's sign-in page, cellular data off, a dropped line. It says nothing about the
        // message, whatever the exact reason; only taking it back stops it.
        case let .transport(underlying): return underlying.code != .cancelled
        case .retriesExhausted: return true
        case let .clientError(status, body): return status == 429 && APIError.code(in: body) != "PRE_BID_LIMIT"
        default: return false
        }
    }

    private struct RetryDelay: Decodable {
        let retryAfter: TimeInterval?
    }

    static func serverRetryDelay(_ error: any Error) -> TimeInterval {
        guard case let APIError.clientError(status, body) = error, status == 429,
              let data = body?.data(using: .utf8),
              let value = try? JSONDecoder().decode(RetryDelay.self, from: data).retryAfter,
              value.isFinite, value > 0 else { return 0 }
        // Bound malformed upstream delays: the chat limiter asks for at most a minute, and Retry is
        // unavailable while a cooldown runs, so a bad value must not strand the message for long.
        return min(value.rounded(.up), 600)
    }
}
