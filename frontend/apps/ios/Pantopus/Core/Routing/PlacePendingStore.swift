import Foundation

/// A device-local draft, never a Home or a membership. Reads do not consume it.
/// Expired/legacy drafts and drafts belonging to another account are discarded.
enum PlacePendingStore {
    static let key = "pantopus_pending_place"
    static let lifetime: TimeInterval = 24 * 60 * 60

    struct Pending: Codable, Equatable, Identifiable {
        let id: String
        let label: String
        /// Nil for a typed address whose preview didn't say where it is: it is looked up when the person saves it.
        let latitude: Double?
        let longitude: Double?
        let expiresAt: Date
        var userId: String?
    }

    @discardableResult
    static func stash(_ suggestion: GeoSuggestion, defaults: UserDefaults = .standard, now: Date = Date()) -> Bool {
        clear(defaults: defaults)
        guard isPoint(suggestion.latitude, suggestion.longitude) else { return false }
        return stash(
            label: suggestion.label,
            latitude: suggestion.latitude,
            longitude: suggestion.longitude,
            defaults: defaults,
            now: now
        )
    }

    /// A typed address, with its preview's point where the preview gave one.
    @discardableResult
    static func stash(
        label: String,
        latitude: Double?,
        longitude: Double?,
        defaults: UserDefaults = .standard,
        now: Date = Date()
    ) -> Bool {
        clear(defaults: defaults)
        guard !label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        let hasPoint = isPoint(latitude, longitude)
        let draft = Pending(
            id: UUID().uuidString,
            label: label,
            latitude: hasPoint ? latitude : nil,
            longitude: hasPoint ? longitude : nil,
            expiresAt: now.addingTimeInterval(lifetime)
        )
        return write(draft, defaults: defaults)
    }

    private static func isPoint(_ latitude: Double?, _ longitude: Double?) -> Bool {
        guard let latitude, let longitude else { return false }
        return latitude.isFinite && longitude.isFinite && (-90...90).contains(latitude) && (-180...180).contains(longitude)
    }

    static func read(defaults: UserDefaults = .standard, now: Date = Date()) -> Pending? {
        guard let data = defaults.data(forKey: key),
              let draft = try? JSONDecoder().decode(Pending.self, from: data),
              draft.expiresAt > now, draft.expiresAt.timeIntervalSince(now) <= lifetime,
              !draft.id.isEmpty, !draft.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              isPoint(draft.latitude, draft.longitude) || (draft.latitude == nil && draft.longitude == nil) else {
            clear(defaults: defaults)
            return nil
        }
        return draft
    }

    @discardableResult
    static func bind(to userId: String, defaults: UserDefaults = .standard, now: Date = Date()) -> Pending? {
        guard !userId.isEmpty, var draft = read(defaults: defaults, now: now) else { return nil }
        guard draft.userId == nil || draft.userId == userId else {
            clear(defaults: defaults)
            return nil
        }
        draft.userId = userId
        return write(draft, defaults: defaults) ? draft : nil
    }

    static func clear(id: String? = nil, defaults: UserDefaults = .standard) {
        if let id {
            guard let data = defaults.data(forKey: key),
                  let draft = try? JSONDecoder().decode(Pending.self, from: data), draft.id == id else { return }
        }
        defaults.removeObject(forKey: key)
    }

    private static func write(_ draft: Pending, defaults: UserDefaults) -> Bool {
        guard let data = try? JSONEncoder().encode(draft) else { return false }
        defaults.set(data, forKey: key)
        return defaults.data(forKey: key) == data
    }
}
