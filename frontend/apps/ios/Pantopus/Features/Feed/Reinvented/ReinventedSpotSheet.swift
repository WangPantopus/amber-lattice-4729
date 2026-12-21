//
//  ReinventedSpotSheet.swift
//  Pantopus
//
//  Sheet for co-located pins at one spot (e.g., regular Posts or mixed Posts + Moments sharing an approximate-area
//  cell or venue that can never split by zooming in), so every item in the stack is one tap away.
//

import SwiftUI

struct ReinventedSpotGroup: Identifiable {
    let id = UUID()
    let items: [ReinventedMapModel.Item]
}

struct ReinventedSpotSheetModifier: ViewModifier {
    @Binding var spotGroup: ReinventedSpotGroup?
    let model: ReinventedPulseModel
    let onWatchMoments: ([MomentRingDTO]) -> Void
    let onPick: (ReinventedMapModel.Item) -> Void

    @State private var pendingPick: ReinventedMapModel.Item?
    @State private var pendingRun: [MomentRingDTO]?

    func body(content: Content) -> some View {
        content.sheet(item: $spotGroup, onDismiss: performPending) { group in
            ReinventedSpotSheet(
                group: group,
                momentRun: Self.playableMoments(in: group.items) { model.isMine($0) },
                onWatchMoments: { run in
                    pendingRun = run
                    spotGroup = nil
                },
                onPick: { item in
                    pendingPick = item
                    spotGroup = nil
                },
                onClose: {
                    spotGroup = nil
                }
            )
            // On an iPad a card; its navigation stack gives it no height of its own, so it is given one.
            .frame(idealHeight: 480)
            .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        }
    }

    private func performPending() {
        if let run = pendingRun {
            pendingRun = nil
            onWatchMoments(run)
        } else if let item = pendingPick {
            pendingPick = nil
            onPick(item)
        }
    }

    /// True when a co-located stack contains any non-live-Moment item (a Post, Plan, or ended/special kept Moment).
    @MainActor static func needsSpotSheet(_ pins: [ReinventedMapModel.Item]) -> Bool {
        guard pins.count > 1 else { return false }
        let now = Date()
        return pins.contains { pin in
            switch pin {
            case let .ring(ring): return ring.moments.isEmpty
            case let .kept(kept):
                let m = kept.moment, t = m.together
                if let end = m.expiresAtDate, end <= now { return true }
                return t.retake != nil || t.convergence != nil || t.pinboard != nil
            case .mark, .ticket: return true
            }
        }
    }

    @MainActor private static func playableMoments(
        in pins: [ReinventedMapModel.Item],
        isMine: (MomentDTO) -> Bool
    ) -> [MomentRingDTO]? {
        var played = Set<String>()
        let now = Date()
        let rings: [MomentRingDTO] = pins.compactMap { pin in
            let candidate: MomentRingDTO?
            switch pin {
            case let .ring(ring):
                candidate = ring.moments.isEmpty ? nil : ring
            case let .kept(kept):
                let m = kept.moment, t = m.together
                if let end = m.expiresAtDate, end <= now { return nil }
                guard t.retake == nil, t.convergence == nil, t.pinboard == nil else { return nil }
                candidate = MomentRingDTO(moment: m, mine: isMine(m))
            case .mark, .ticket:
                return nil
            }
            guard var ring = candidate else { return nil }
            ring.moments = ring.moments.filter { played.insert($0.id).inserted }
            return ring.moments.isEmpty ? nil : ring
        }
        return rings.count > 1 ? rings : nil
    }
}

struct ReinventedSpotSheet: View {
    let group: ReinventedSpotGroup
    let momentRun: [MomentRingDTO]?
    let onWatchMoments: ([MomentRingDTO]) -> Void
    let onPick: (ReinventedMapModel.Item) -> Void
    let onClose: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if let run = momentRun, run.count > 1 {
                        let totalMoments = run.reduce(0) { $0 + $1.moments.count }
                        Button {
                            onWatchMoments(run)
                        } label: {
                            HStack(spacing: Spacing.s2) {
                                Icon(.play, size: 14, strokeWidth: 2.4, color: .white)
                                Text("Watch all \(totalMoments) Moments")
                                    .pulseFont(14, weight: .semibold)
                                    .foregroundStyle(.white)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.Color.primarySolid))
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("reinventedPulse.spotSheet.watchAll")
                    }
                    ForEach(group.items) { item in
                        Button {
                            onPick(item)
                        } label: {
                            ReinventedSpotRow(item: item)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("reinventedPulse.spotSheet.row.\(item.id)")
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("reinventedPulse.spotSheet")
            }
            .background(Theme.Color.appBg)
            .navigationTitle("\(group.items.count) at this spot")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { onClose() } label: {
                        Icon(.x, size: 18, strokeWidth: 2.2, color: Theme.Color.appText)
                    }
                    .accessibilityLabel("Close")
                }
            }
        }
    }
}

private struct ReinventedSpotRow: View {
    let item: ReinventedMapModel.Item

    var body: some View {
        HStack(spacing: Spacing.s3) {
            ReinventedMapPin(item: item, focused: false, pictures: true, clustered: true)
                .frame(width: 48, height: 48)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(kindLabel)
                        .pulseFont(11, weight: .semibold)
                        .foregroundStyle(isHeadsUp ? .white : Theme.Color.appText)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(isHeadsUp ? Theme.Color.error : Theme.Color.appSurfaceRaised))
                    Text(authorName)
                        .pulseFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    if let when = relativeTime {
                        Text(when)
                            .pulseFont(11, weight: .medium)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                Text(snippet)
                    .pulseFont(13, weight: .regular)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
            }
            Icon(.chevronRight, size: 14, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
        }
        .padding(Spacing.s3)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.Color.appSurface))
    }

    private var isHeadsUp: Bool {
        ReinventedMapModel.isHeadsUp(item)
    }

    private var kindLabel: String {
        switch item {
        case let .ring(ring): ring.moments.count > 1 ? "\(ring.moments.count) Moments" : "Moment"
        case let .mark(mark): mark.headsUp ? "Heads-up" : "Post"
        case let .kept(kept): kept.moment.state == .live ? "Moment" : "Kept Moment"
        case .ticket: "Plan"
        }
    }

    private var authorName: String {
        switch item {
        case let .ring(ring): ring.author.name
        case let .mark(mark): mark.post.author?.displayName ?? mark.post.creator?.displayName ?? "Neighbor"
        case let .kept(kept): kept.moment.author.name
        case let .ticket(ticket): ticket.title
        }
    }

    private var snippet: String {
        switch item {
        case let .ring(ring):
            return ring.placeLabel.isEmpty ? "Live Moment" : ring.placeLabel
        case let .mark(mark):
            let title = mark.post.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let body = mark.post.content.trimmingCharacters(in: .whitespacesAndNewlines)
            if !title.isEmpty { return title }
            if !body.isEmpty { return body }
            return mark.post.locationName ?? "Post"
        case let .kept(kept):
            if let text = kept.moment.text, !text.isEmpty { return text }
            if let caption = kept.moment.caption, !caption.isEmpty { return caption }
            return kept.moment.placeLabel.isEmpty ? "Moment" : kept.moment.placeLabel
        case let .ticket(ticket):
            return ticket.areaLabel ?? "Local plan"
        }
    }

    private var relativeTime: String? {
        let date = item.newest
        guard date > .distantPast else { return nil }
        let mins = max(0, Int(Date().timeIntervalSince(date) / 60))
        if mins < 1 { return "Just now" }
        if mins < 60 { return "\(mins)m ago" }
        let hrs = mins / 60
        if hrs < 24 { return "\(hrs)h ago" }
        return "\(hrs / 24)d ago"
    }
}
