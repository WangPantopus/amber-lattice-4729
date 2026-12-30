//
//  ShownMarks.swift
//  Pantopus
//
//  The server's word that it showed this person a shop: a signed mark in every answer that lists shops, wherever it
//  stands in it (backend saleOrigin.js, web shownMarks.ts). They are picked up here as the answers come, so that no
//  screen has to hand them on, and are gone with the app. A bag keeps the ones of its own way in (StorefrontBag), and
//  its order sends them. They change no price or answer a customer sees.
//

import Foundation
import os

enum ShownMarks {
    /// What a mark says of itself. Only the server can tell whether it is genuine.
    struct Said {
        let businessId: String
        /// The way it was shown, as an order says it ("search", "business_map").
        let way: String
        /// Where; the shop's places for one shown by its name.
        let place: String
    }

    /// Of one shop and way: one a place, the newest first.
    static let mostPlaces = 5
    private static let mostShops = 2000
    /// The answers that show shops.
    private static let answers = ["/api/businesses/", "/api/identity/search", "/api/moments", "/api/posts/"]
    private static let word = Data("\"origin_mark".utf8)
    private static let seen = OSAllocatedUnfairLock(initialState: [String: [String]]())

    /// Hands each answer on as it is. Its marks are noted only while the sign-in it was asked in is still the same (`sameSignIn`), also for
    /// a request that needs none: one that comes after a sign-out is no word about who comes next.
    static func noted<Answer>(_ answer: Answer, data: Data, path: String, sameSignIn: Bool) -> Answer {
        if sameSignIn { note(path: path, data: data) }
        return answer
    }

    /// An answer without a mark costs a look for the word, and nothing else.
    static func note(path: String, data: Data) {
        guard answers.contains(where: path.hasPrefix), data.range(of: word) != nil else { return }
        let marks = found(in: data)
        guard !marks.isEmpty else { return }
        seen.withLock { seen in
            if seen.count > mostShops { seen = [:] }
            for mark in marks {
                guard let said = said(mark) else { continue }
                let key = key(said.businessId, said.way)
                seen[key] = newest([mark] + (seen[key] ?? []))
            }
        }
    }

    /// The marks of this shop from this way, the newest first; none when it wasn't shown there since the app was opened.
    static func of(_ businessId: String, way: String) -> [String] {
        seen.withLock { $0[key(businessId, way)] ?? [] }
    }

    /// Somebody signed out: what was shown to them is no word about the next one.
    static func forget() {
        seen.withLock { $0 = [:] }
    }

    /// One a place, in the order they come.
    static func newest(_ marks: [String]) -> [String] {
        var places = Set<String>()
        return Array(marks.filter { mark in said(mark).map { places.insert($0.place).inserted } ?? false }.prefix(mostPlaces))
    }

    static func said(_ mark: String) -> Said? {
        var body = String(mark.prefix { $0 != "." }).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        body += String(repeating: "=", count: (4 - body.count % 4) % 4)
        guard let data = Data(base64Encoded: body),
              let said = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let businessId = said["b"] as? String, let way = said["c"] as? String else { return nil }
        let places = said["l"] as? [String] ?? [said["l"] as? String].compactMap(\.self)
        return Said(businessId: businessId, way: way, place: places.joined(separator: ","))
    }

    private static func key(_ businessId: String, _ way: String) -> String {
        "\(businessId.lowercased()):\(way)"
    }

    /// `"origin_mark":"…"` and `"origin_marks":["…","…"]`, read off the answer as it came.
    private static func found(in data: Data) -> [String] {
        let quote = UInt8(ascii: "\"")
        var marks: [String] = []
        var from = data.startIndex
        while let hit = data.range(of: word, in: from..<data.endIndex) {
            // Past the key's own closing quote; then every quoted text up to the end of the value or the list.
            guard var at = data[hit.upperBound...].firstIndex(of: quote).map({ data.index(after: $0) }) else { break }
            var isList = false
            scan: while at < data.endIndex {
                switch data[at] {
                case UInt8(ascii: "["): isList = true
                case UInt8(ascii: ","), UInt8(ascii: ":"), UInt8(ascii: " "): break
                case quote:
                    let start = data.index(after: at)
                    guard let end = data[start...].firstIndex(of: quote) else { return marks }
                    if let mark = String(data: data[start..<end], encoding: .utf8) { marks.append(mark) }
                    at = end
                    if !isList { break scan }
                default: break scan
                }
                at = data.index(after: at)
            }
            from = min(at, data.endIndex)
        }
        return marks
    }
}
