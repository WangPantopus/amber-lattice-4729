//
//  APIRedirectGuard.swift
//  Pantopus
//
//  How a request that carries the person's credentials follows a redirect
//  (`APIClient`, `MultipartUploader`, the assistant's stream, chat files).
//  A redirect never goes from https to http. One that leaves the origin the
//  request started at keeps only the headers that describe the request, so
//  the access token, the device's proof, a step-up, the device id and the
//  app's own headers stay with the API. A redirect within the origin keeps
//  every header, as before. Background sessions follow redirects without
//  asking their delegate, so this applies to foreground sessions only.
//

import Foundation

final class APIRedirectGuard: NSObject, URLSessionTaskDelegate, Sendable {
    static let shared = APIRedirectGuard()

    /// The headers a redirect to another origin keeps (compared lowercased).
    private static let portableHeaders: Set<String> = [
        "accept", "accept-encoding", "accept-language", "cache-control", "content-type", "user-agent"
    ]

    func urlSession(
        _: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection _: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        Self.redirect(request, from: task.originalRequest?.url, via: task.currentRequest?.url)
    }

    /// `request` as it may follow a redirect of a request that started at `origin` and is now at `current`, or nil
    /// to stop at the redirect (the caller then sees the 3xx answer).
    static func redirect(_ request: URLRequest, from origin: URL?, via current: URL?) -> URLRequest? {
        guard let origin, let target = request.url else { return nil }
        let wasSecure = [origin, current].contains { $0?.scheme?.lowercased() == "https" }
        if wasSecure, target.scheme?.lowercased() != "https" { return nil }
        if isSameOrigin(target, origin) { return request }
        var portable = request
        for name in (request.allHTTPHeaderFields ?? [:]).keys where !portableHeaders.contains(name.lowercased()) {
            portable.setValue(nil, forHTTPHeaderField: name)
        }
        return portable
    }

    /// Same scheme, host and port (a missing port is the scheme's default).
    static func isSameOrigin(_ url: URL, _ other: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased(), !host.isEmpty,
              scheme == other.scheme?.lowercased(), host == other.host?.lowercased()
        else { return false }
        return port(url) == port(other)
    }

    private static func port(_ url: URL) -> Int {
        url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80)
    }
}
