//
//  ChatMediaURLTests.swift
//  PantopusTests
//

import XCTest
@testable import Pantopus

@MainActor
final class ChatMediaURLTests: XCTestCase {
    /// The token rides the download's Authorization header, never the address.
    func testResolveChatFileProxyLeavesTokenOut() throws {
        let base = try XCTUnwrap(URL(string: "http://192.168.0.176:8000"))
        let resolved = ChatMediaURL.resolve(
            raw: "/api/chat/files/abc-123",
            baseURL: base
        )
        XCTAssertEqual(
            resolved?.absoluteString,
            "http://192.168.0.176:8000/api/chat/files/abc-123"
        )
    }

    func testResolveHttpsPassthroughWithoutToken() throws {
        let resolved = try ChatMediaURL.resolve(
            raw: "https://cdn.example.com/photo.jpg",
            baseURL: XCTUnwrap(URL(string: "http://192.168.0.176:8000"))
        )
        XCTAssertEqual(resolved?.absoluteString, "https://cdn.example.com/photo.jpg")
    }
}
