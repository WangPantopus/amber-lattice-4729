//
//  ReinventedPulseFilters.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 5 piece B and phase 6 (PHASE-5 §2 B, PHASE-6 §2 A2; CONTRACT 10a), as the web's
//  (`filters.tsx`): the filters of the new Pulse, the same on the list and the map. What (kinds, several at once),
//  When (the map's time row: one setting for both), From (everyone or connections only), Posted to (all, or posted to
//  connections only: founder, 2026-11-30) and State (unanswered questions,
//  plans with room, new since your last visit). The choice is kept on this phone for this person, with the time they
//  last opened Pulse here ("new since your last visit" sends it as `since`). A Heads-up is a post like any other: What and
//  the time narrow it too (founder, 2026-11-30). The list sends the map's time row as `time`, so it lists what the map
//  draws. Only read while `pulse_reinvented` is on.
//

import Foundation
import Observation
import SwiftUI

struct ReinventedPulseFilters: Codable, Equatable {
    var kinds: [String] = []
    /// `everyone` or `connections`.
    var from = "everyone"
    /// Posted to: nil (all) or `connections` (posted to connections only). Optional, so a choice kept before it existed
    /// still reads.
    var shared: String?
    /// `unanswered`, `room`.
    var state: [String] = []
    /// New since your last visit.
    var fresh = false

    static let none = ReinventedPulseFilters()
    /// `posts` is the original Pulse beside Moments: every post that stays, and no Moment.
    static let kinds = ["live", "posts", "ask", "spots", "learn", "plans", "sports"]
    /// Moments (they fade) and Posts (they stay) lead What, side by side, whatever was used most.
    static let leadKinds = ["live", "posts"]

    /// Whether Moments can be in what the filters show (no kind picked, or Moments among them): the "Alive right now"
    /// strip shows only then.
    var showsMoments: Bool {
        kinds.isEmpty || kinds.contains("live")
    }
}

@Observable
@MainActor
final class ReinventedPulseFilterStore {
    static let shared = ReinventedPulseFilterStore()

    /// The account signed out (or another signed in): nothing of the last one's stays here for the next.
    func signedOut() {
        // What each account chose is kept on the phone under its own id (`read` brings it back); only what is in memory goes.
        account = nil
        filters = .none
        since = nil
        time = ReinventedMapModel.defaultTime
        kindTaps = [:]
    }

    private(set) var filters = ReinventedPulseFilters.none
    /// The last visit before this one, or nil the first time.
    private(set) var since: String?
    /// Counts the changes to what Pulse leaves out (deals, safety alerts, politics, muted topics): it is read again on each.
    var leftOutChanges = 0
    /// The kept When (the map's time row); All time until the person picks one.
    private(set) var time = ReinventedMapModel.defaultTime
    /// How often this person turned each kind on (PHASE-5 B's quick kinds, LEAD-8 10:2x): kept on this phone, per person.
    @ObservationIgnored private var kindTaps: [String: Int] = [:]
    @ObservationIgnored private var account: String?

    /// The When of the sheet: the map's time row, the same six (the list follows it too).
    static var whens: [(time: String, title: String)] {
        ReinventedMapModel.times.map { (time: $0.key, title: $0.title) }
    }

    /// Reads this person's kept choice (once per person) and keeps this visit as the next one's "last visit".
    func read() {
        var viewer: String?
        if case let .signedIn(user) = AuthManager.shared.state { viewer = user.id }
        guard let viewer, viewer != account else { return }
        account = viewer
        let defaults = UserDefaults.standard
        let last = defaults.string(forKey: Self.visitKey(viewer))
        since = last.flatMap { Self.iso.date(from: $0) == nil ? nil : $0 }
        defaults.set(Self.iso.string(from: Date()), forKey: Self.visitKey(viewer))
        var kept = ReinventedPulseFilters.none
        var keptTime: String?
        if let data = defaults.data(forKey: Self.filtersKey(viewer)),
           let saved = try? JSONDecoder().decode(Kept.self, from: data) {
            kept.kinds = saved.filters.kinds.filter(ReinventedPulseFilters.kinds.contains)
            kept.from = saved.filters.from == "connections" ? "connections" : "everyone"
            kept.shared = saved.filters.shared == "connections" ? "connections" : nil
            kept.state = saved.filters.state.filter { $0 == "unanswered" || $0 == "room" }
            kept.fresh = saved.filters.fresh && since != nil
            if ReinventedMapModel.times.contains(where: { $0.key == saved.when }) { keptTime = saved.when }
        }
        filters = kept
        time = keptTime ?? ReinventedMapModel.defaultTime
        kindTaps = (defaults.dictionary(forKey: Self.tapsKey(viewer)) as? [String: Int]) ?? [:]
    }

    /// The kinds, most used first (the person's own taps), the brief's order among equals and until there is a count.
    var kindsByUse: [String] {
        let lead = ReinventedPulseFilters.leadKinds
        let order = ReinventedPulseFilters.kinds.filter { !lead.contains($0) }
        return lead + order.sorted { first, second in
            let firstTaps = kindTaps[first] ?? 0
            let secondTaps = kindTaps[second] ?? 0
            if firstTaps != secondTaps { return firstTaps > secondTaps }
            return (order.firstIndex(of: first) ?? 0) < (order.firstIndex(of: second) ?? 0)
        }
    }

    /// A kind turned on in the Filters card: counted for the order next time.
    func tapped(kind: String) {
        guard let account else { return }
        kindTaps[kind, default: 0] += 1
        UserDefaults.standard.set(kindTaps, forKey: Self.tapsKey(account))
    }

    func set(_ filters: ReinventedPulseFilters) {
        self.filters = filters
        keep()
    }

    /// The map's time row moved (or the sheet's When): kept with the filters.
    func set(time: String) {
        guard time != self.time else { return }
        self.time = time
        keep()
    }

    func clear() {
        filters = .none
        keep()
    }

    /// How many are on, the When included when it isn't the default (All time).
    func count(time: String) -> Int {
        filters.kinds.count + (filters.from == "connections" ? 1 : 0) + (filters.shared == "connections" ? 1 : 0)
            + filters.state.count + (filters.fresh ? 1 : 0) + (time == ReinventedMapModel.defaultTime ? 0 : 1)
    }

    /// CONTRACT 10a's fields for the list (the map's `time` too) or the map (its time row is its own `time`). Nil when
    /// nothing is on for the map, so its request is today's. The list always sends the time row (founder, 2026-11-30:
    /// the list keeps what the map draws), and `when` beside it for a server that doesn't read `time` yet.
    func params(time: String, forList: Bool) -> [String: String]? {
        var query: [String: String] = [:]
        if !filters.kinds.isEmpty { query["kinds"] = filters.kinds.joined(separator: ",") }
        if forList {
            query["time"] = time
            if ["today", "tonight", "weekend"].contains(time) { query["when"] = time }
        }
        if filters.from == "connections" { query["from"] = "connections" }
        if filters.shared == "connections" { query["shared"] = "connections" }
        if !filters.state.isEmpty { query["state"] = filters.state.joined(separator: ",") }
        if filters.fresh, let since { query["since"] = since }
        return query.isEmpty ? nil : query
    }

    /// The one plain line that says what is on: "Questions · Tonight".
    func words(time: String) -> String {
        var parts: [String] = []
        if !filters.kinds.isEmpty { parts.append(filters.kinds.map(Self.kindTitle).joined(separator: ", ")) }
        if time != ReinventedMapModel.defaultTime { parts.append(ReinventedMapModel.times.first { $0.key == time }?.title ?? time) }
        if filters.from == "connections" { parts.append("Connections only") }
        if filters.shared == "connections" { parts.append("Posted to connections") }
        if filters.state.contains("unanswered") { parts.append("Unanswered questions") }
        if filters.state.contains("room") { parts.append("Plans with room") }
        if filters.fresh { parts.append("New since your last visit") }
        return parts.joined(separator: " · ")
    }

    static func kindTitle(_ kind: String) -> String {
        switch kind {
        case "live": "Moments"
        case "posts": "Posts"
        case "learn": "Learn"
        case "spots": "Spots"
        case "ask": "Questions"
        case "plans": "Events & plans"
        case "sports": "Sports"
        default: kind.capitalized
        }
    }

    /// The When is kept as `when` since All time became the default (2026-12-03). The `time` kept before is not read: a
    /// "live" there was most often only the old default, and would have held the person on Live.
    private struct Kept: Codable {
        let filters: ReinventedPulseFilters
        let when: String?
    }

    private func keep() {
        guard let account, let data = try? JSONEncoder().encode(Kept(filters: filters, when: time)) else { return }
        UserDefaults.standard.set(data, forKey: Self.filtersKey(account))
    }

    private static func filtersKey(_ account: String) -> String {
        "pantopus.pulse.filters.\(account)"
    }

    private static func tapsKey(_ account: String) -> String {
        "pantopus.pulse.kindTaps.\(account)"
    }

    private static func visitKey(_ account: String) -> String {
        "pantopus.pulse.visit.\(account)"
    }

    private static let iso: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
}

/// The Filters sheet from the bottom: What, When, From, Posted to, State; Clear and Done. Side by side (PHASE-6 §8 N) the same
/// groups sit in a card over the map with a bar of their own (`inCard`): a navigation bar there would join the Pulse
/// tab's own, and Clear and Done would not show.
struct ReinventedPulseFiltersSheet: View {
    let map: ReinventedMapModel
    var inCard = false
    let onDone: () -> Void
    private let store = ReinventedPulseFilterStore.shared
    @State private var picked = ReinventedPulseFilters.none
    @State private var time = ReinventedMapModel.defaultTime
    @State private var whatOrder = ReinventedPulseFilters.kinds
    @State private var showsLeftOut = false

    var body: some View {
        Group {
            if inCard {
                VStack(spacing: Spacing.s0) {
                    cardBar
                    Divider()
                    groups
                }
            } else {
                NavigationStack {
                    groups
                        .navigationTitle("Filters")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement: .topBarLeading) {
                                Button("Clear", action: clear)
                                    .accessibilityIdentifier("reinventedPulse.filters.clear")
                            }
                            ToolbarItem(placement: .topBarTrailing) {
                                Button("Done", action: done)
                                    .fontWeight(.semibold)
                                    .accessibilityIdentifier("reinventedPulse.filters.done")
                            }
                        }
                }
            }
        }
        .onAppear {
            whatOrder = store.kindsByUse
            picked = store.filters
            time = map.time
        }
        // Esc puts the sheet away as a swipe does; the card at the side has its own (`ReinventedPulseFiltersCard`).
        .dismissesOnEscape(enabled: !inCard)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .sheet(isPresented: $showsLeftOut) {
            FeedPreferencesSheet(onClose: { showsLeftOut = false }, onPrefsChanged: {
                store.leftOutChanges += 1
                map.reread()
            })
            .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        }
        .accessibilityIdentifier("reinventedPulse.filters")
    }

    private func clear() {
        picked = .none
        time = ReinventedMapModel.defaultTime
    }

    private func done() {
        store.set(picked)
        map.apply(filters: store.params(time: time, forList: false), time: time)
        onDone()
    }

    /// The card's own bar: Clear, the title, Done.
    private var cardBar: some View {
        HStack {
            Button("Clear", action: clear)
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityIdentifier("reinventedPulse.filters.clear")
            Spacer(minLength: Spacing.s2)
            Text("Filters")
                .pulseFont(sized: 15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s2)
            Button("Done", action: done)
                .fontWeight(.semibold)
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityIdentifier("reinventedPulse.filters.done")
        }
        .padding(.horizontal, Spacing.s4)
    }

    /// What, When, From, Posted to and State, in their own scroll.
    private var groups: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                group("What") {
                    // Most used first (the order is taken when the card opens, so nothing moves under the finger).
                    chips(
                        "what",
                        whatOrder,
                        title: ReinventedPulseFilterStore.kindTitle,
                        hint: kindHint,
                        on: picked.kinds.contains
                    ) { kind in
                        if !picked.kinds.contains(kind) { store.tapped(kind: kind) }
                        picked.kinds = flip(picked.kinds, kind)
                    }
                }
                group("When") {
                    chips(
                        "when",
                        ReinventedPulseFilterStore.whens.map(\.time),
                        title: whenTitle,
                        on: { $0 == time },
                        tap: { time = $0 }
                    )
                }
                group("From") {
                    chips(
                        "from",
                        ["everyone", "connections"],
                        title: { $0 == "everyone" ? "Everyone" : "Connections only" },
                        on: { $0 == picked.from },
                        tap: { picked.from = $0 }
                    )
                }
                group("Posted to") {
                    chips(
                        "shared",
                        ["everyone", "connections"],
                        title: { $0 == "everyone" ? "All" : "Connections only" },
                        on: { $0 == (picked.shared ?? "everyone") },
                        tap: { picked.shared = $0 == "connections" ? "connections" : nil }
                    )
                }
                group("State") {
                    toggle("Unanswered questions", on: picked.state.contains("unanswered"), id: "unanswered") {
                        picked.state = flip(picked.state, "unanswered")
                    }
                    toggle("Plans with room", on: picked.state.contains("room"), id: "room") {
                        picked.state = flip(picked.state, "room")
                    }
                    toggle(
                        store.since == nil ? "New since your last visit (after your next visit)" : "New since your last visit",
                        on: picked.fresh,
                        id: "fresh"
                    ) { picked.fresh.toggle() }
                        .disabled(store.since == nil)
                }
                leftOutRow
            }
            .padding(Spacing.s4)
        }
    }

    /// The way to the choices that hold every day, not only for this look at the map.
    private var leftOutRow: some View {
        Button { showsLeftOut = true } label: {
            HStack(spacing: Spacing.s2) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("What Pulse leaves out")
                        .pulseFont(sized: 14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("Deals, safety alerts, politics and muted topics")
                        .pulseFont(sized: 12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: 0)
                Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("reinventedPulse.filters.leftOut")
    }

    private func whenTitle(_ time: String) -> String {
        ReinventedPulseFilterStore.whens.first { $0.time == time }?.title ?? time
    }

    private func flip(_ list: [String], _ value: String) -> [String] {
        list.contains(value) ? list.filter { $0 != value } : list + [value]
    }

    private func group(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(title)
                .pulseFont(sized: 13, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            content()
        }
    }

    /// The quiet second word in a What chip: Moments fade, Posts stay.
    private func kindHint(_ kind: String) -> String? {
        switch kind {
        case "live": "fade"
        case "posts": "stay"
        default: nil
        }
    }

    private func chips(
        _ group: String,
        _ keys: [String],
        title: @escaping (String) -> String,
        hint: @escaping (String) -> String? = { _ in nil },
        on: @escaping (String) -> Bool,
        tap: @escaping (String) -> Void
    ) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(keys, id: \.self) { key in
                    let lit = on(key)
                    let second = hint(key)
                    Button { tap(key) } label: {
                        HStack(spacing: Spacing.s1) {
                            Text(title(key))
                                .pulseFont(sized: 13, weight: .semibold)
                                .foregroundStyle(lit ? Color.white : Theme.Color.appText)
                            if let second {
                                Text(second)
                                    .pulseFont(sized: 11)
                                    .foregroundStyle(lit ? Color.white.opacity(0.75) : Theme.Color.appTextSecondary)
                            }
                        }
                        .padding(.horizontal, Spacing.s3)
                        .frame(height: 28)
                        .background(Capsule().fill(lit ? Theme.Color.primarySolid : Theme.Color.appSurface))
                        .overlay(Capsule().stroke(lit ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                        .pointerLift(cornerRadius: Radii.pill)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(second.map { "\(title(key)), they \($0)" } ?? title(key))
                    .accessibilityAddTraits(lit ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("reinventedPulse.filters.\(group).\(key)")
                }
            }
        }
    }

    private func toggle(_ title: String, on: Bool, id: String, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: Spacing.s2) {
                Icon(
                    on ? .checkCircle : .circle,
                    size: 18,
                    strokeWidth: 2.2,
                    color: on ? Theme.Color.primaryTint : Theme.Color.appTextSecondary
                )
                Text(title)
                    .pulseFont(sized: 14)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("reinventedPulse.filters.\(id)")
    }
}

extension ReinventedPulseModel {
    /// Whether the list's filters narrow anything: the map's time row alone at the default (All time) does not.
    var narrowed: Bool {
        (filters ?? [:]).contains { $0.key != "time" || $0.value != ReinventedMapModel.defaultTime }
    }
}

struct ReinventedFilterSnapshot: Equatable {
    let filters: ReinventedPulseFilters
    let time: String
}
