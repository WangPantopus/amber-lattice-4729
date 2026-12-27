//
//  PlacePulseView.swift
//  Pantopus
//
//  C10 — Today's Pulse, the priority-ranked signal stream (GET
//  /api/ai/pulse). Reached from the dashboard hero. Renders the
//  all-clear summary when the block is quiet, else the ranked signals
//  bucketed into tiers (urgent → worth a look → around you → when you
//  have a minute), ported from the web `PulseStreamView` + `ranking.ts`.
//

import SwiftUI

@Observable
@MainActor
final class PlacePulseViewModel {
    enum State {
        case loading
        case loaded(PulsePayload)
        case error(message: String)
    }

    private(set) var state: State = .loading
    /// A pull to refresh failed while the pulse is on screen: it stays, and
    /// this shows as a toast. The view clears it after display.
    var refreshFailureMessage: String?
    let homeId: String
    private let api: APIClient

    init(homeId: String, api: APIClient = .shared) {
        self.homeId = homeId
        self.api = api
    }

    func load() async {
        if case .loaded = state { return }
        await fetch()
    }

    func refresh() async {
        await fetch()
    }

    private func fetch() async {
        do {
            let response: NeighborhoodPulse = try await api.request(AIEndpoints.pulse(homeId: homeId))
            state = .loaded(response.pulse)
        } catch {
            // Left before the answer: the next showing asks again.
            if Task.isCancelled { return }
            let message = (error as? APIError)?.errorDescription ?? "Couldn't load your pulse."
            if case .loaded = state {
                refreshFailureMessage = message
            } else {
                state = .error(message: message)
            }
        }
    }
}

struct PlacePulseView: View {
    @State private var viewModel: PlacePulseViewModel
    var onBack: () -> Void

    init(viewModel: PlacePulseViewModel, onBack: @escaping () -> Void) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: 0) {
            PlaceDetailHeader(title: "Your address today", address: subtitle, onBack: onBack)
            content
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .refreshFailureToast($viewModel.refreshFailureMessage)
        .task { await viewModel.load() }
    }

    private var subtitle: String {
        // The pulse's greeting follows the server's clock, not the viewer's; greet by the device clock.
        if case .loaded = viewModel.state { return Self.greeting() }
        return ""
    }

    static func greeting(at date: Date = Date()) -> String {
        switch Calendar.current.component(.hour, from: date) {
        case 5..<12: "Good morning"
        case 12..<17: "Good afternoon"
        case 17..<22: "Good evening"
        default: "Hello"
        }
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            PlaceDetailSkeleton()
        case let .loaded(pulse):
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if pulse.signals.isEmpty {
                        allClear(pulse)
                    } else {
                        tiers(pulse)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, Spacing.s10)
            }
            // Like the other Place pages: the pulse stays while it reads again.
            .refreshable { await viewModel.refresh() }
            // Its tiers in two columns where two fit, as the section pages: the window's width from there. The one
            // "No new signals" card keeps the reading column.
            .placeColumnsWiden(!pulse.signals.isEmpty)
        case let .error(message):
            ErrorState(message: message) { await viewModel.refresh() }
        }
    }

    private func allClear(_ pulse: PulsePayload) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            PlaceDetailSectionLabel(text: "Today")
            PlaceDetailCard {
                HStack(spacing: 12) {
                    ZStack {
                        Circle().fill(Theme.Color.homeBg)
                        Icon(.shieldCheck, size: 24, strokeWidth: 2, color: Theme.Color.home)
                    }
                    .frame(width: 48, height: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        // Only what was checked: no signals, not "all clear" (the summary says what).
                        Text("No new signals today")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        Text(pulse.summary)
                            .font(.system(size: 13.5))
                            .lineSpacing(2)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
    }

    private func tiers(_ pulse: PulsePayload) -> some View {
        let sorted = pulse.signals.sorted { $0.priority > $1.priority }
        let buckets: [(String, [PulseSignal])] = [
            ("Urgent", sorted.filter { Self.tier($0) == 0 }),
            ("Worth a look", sorted.filter { Self.tier($0) == 1 }),
            ("Around you", sorted.filter { Self.tier($0) == 2 }),
            ("When you have a minute", sorted.filter { Self.tier($0) == 3 })
        ]
        // One column on a phone; where two fit, the tiers side by side, each whole, in the shorter column so far
        // (`PlaceColumns(balanced:)`), Urgent first.
        return PlaceColumns(balanced: true) {
            ForEach(Array(buckets.enumerated()), id: \.element.0) { index, bucket in
                VStack(alignment: .leading, spacing: 0) {
                    if !bucket.1.isEmpty {
                        PlaceDetailSectionLabel(text: bucket.0)
                        VStack(spacing: 8) {
                            ForEach(Array(bucket.1.enumerated()), id: \.offset) { _, signal in
                                SignalCard(signal: signal)
                            }
                        }
                    }
                }
                .placeColumn(.leading, order: index)
            }
        }
    }
}

extension PlacePulseView {
    /// The web's tiers (`ranking.ts`): the server's `priority` is a 0–10 rank, so it orders signals inside a tier but
    /// can't choose one. A red or amber air or weather signal is urgent; the rest go by type.
    static func tier(_ signal: PulseSignal) -> Int {
        let urgent = ["red", "amber"].contains(signal.color.lowercased())
        switch signal.signalType {
        case "air_quality", "weather": return urgent ? 0 : 3
        case "community": return 2
        case "seasonal_suggestion", "local_services": return 1
        default: return urgent ? 0 : 1
        }
    }
}

private struct SignalCard: View {
    let signal: PulseSignal

    var body: some View {
        PlaceDetailCard(padding: 14) {
            HStack(alignment: .top, spacing: 11) {
                ZStack {
                    RoundedRectangle(cornerRadius: 10, style: .continuous).fill(tone.bg)
                    Icon(icon, size: 18, strokeWidth: 2, color: tone.fg)
                }
                .frame(width: 36, height: 36)
                VStack(alignment: .leading, spacing: 3) {
                    // The column takes the card's width before the trailing Spacer, at full height: a title measured
                    // wider than it was placed was cut to one line ("Fall is gutter season in the Pacific Nort…").
                    Text(signal.title)
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(signal.detail)
                        .font(.system(size: 13))
                        .lineSpacing(2)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if let action = signal.actions?.first {
                        Text(action.label)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.primaryInk)
                            .padding(.top, 2)
                    }
                }
                .layoutPriority(1)
                Spacer(minLength: 0)
            }
        }
    }

    private var icon: PantopusIcon {
        PantopusIcon(rawValue: signal.icon) ?? .mapPin
    }

    private var tone: (bg: Color, fg: Color) {
        switch signal.color.lowercased() {
        case "green", "home", "success": (Theme.Color.homeBg, Theme.Color.home)
        case "amber", "warning", "yellow", "orange": (Theme.Color.warningBg, Theme.Color.warning)
        case "red", "error": (Theme.Color.errorBg, Theme.Color.error)
        case "sky", "blue", "primary": (Theme.Color.primary100, Theme.Color.primary600)
        default: (Theme.Color.appSurfaceSunken, Theme.Color.appTextSecondary)
        }
    }
}
