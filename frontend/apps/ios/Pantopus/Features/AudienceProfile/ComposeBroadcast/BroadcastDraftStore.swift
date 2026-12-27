//
//  BroadcastDraftStore.swift
//  Pantopus
//
//  "Save draft" on a broadcast: its words and who they are for, on this phone, one for each Beacon. Photos and videos
//  aren't kept. Gone once the broadcast is sent, and on sign-out (`AuthManager.clearLocalSession`).
//

import Foundation

enum BroadcastDraftStore {
    private static let key = "app.pantopus.broadcast-drafts"

    private struct Kept: Codable {
        var body: String
        var audience: String
    }

    static func save(_ draft: ComposeBroadcastDraft, personaId: String) {
        var all = read()
        all[personaId] = Kept(body: draft.body, audience: draft.audience.rawValue)
        write(all)
    }

    static func draft(personaId: String) -> ComposeBroadcastDraft? {
        guard let kept = read()[personaId] else { return nil }
        let audience = BroadcastAudience(rawValue: kept.audience).flatMap { BroadcastAudience.offered.contains($0) ? $0 : nil }
        return ComposeBroadcastDraft(body: kept.body, audience: audience ?? .allBeacons)
    }

    static func clear(personaId: String) {
        var all = read()
        all[personaId] = nil
        write(all)
    }

    static func clearAll() {
        UserDefaults.standard.removeObject(forKey: key)
    }

    private static func read() -> [String: Kept] {
        guard let data = UserDefaults.standard.data(forKey: key) else { return [:] }
        return (try? JSONDecoder().decode([String: Kept].self, from: data)) ?? [:]
    }

    private static func write(_ all: [String: Kept]) {
        guard !all.isEmpty, let data = try? JSONEncoder().encode(all) else { return clearAll() }
        UserDefaults.standard.set(data, forKey: key)
    }
}
