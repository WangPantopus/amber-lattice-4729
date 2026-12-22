//
//  ReinventedSpotSheet.swift
//  Pantopus
//
//  Sheet for co-located pins at one spot (e.g., regular Posts or mixed Posts + Moments sharing an approximate-area
//  cell or venue that can never split by zooming in), so every item in the stack is one tap away. On an iPad and the
//  open iPhone Duo it is a popover that points at the pin, with the map in view around it.
//

import MapKit
import SwiftUI

struct ReinventedSpotGroup: Identifiable {
    let id = UUID()
    let items: [ReinventedMapModel.Item]
}

/// Goes on the map itself: the popover is placed in the map's own points.
struct ReinventedSpotSheetModifier: ViewModifier {
    @Binding var spotGroup: ReinventedSpotGroup?
    let model: ReinventedPulseModel
    let onWatchMoments: ([MomentRingDTO]) -> Void
    let onPick: (ReinventedMapModel.Item) -> Void

    @State private var pendingPick: ReinventedMapModel.Item?
    @State private var pendingRun: [MomentRingDTO]?

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            MapReader { proxy in
                content.popover(item: open(atPin: true), attachmentAnchor: .rect(pin(on: proxy))) { group in
                    list(group, atPin: true)
                        .frame(idealWidth: 380)
                        .presentationBackground(Theme.Color.appBg)
                        // In an iPad window narrowed to a phone's width, the system shows it as a sheet.
                        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
                        // Gone, as the sheet's `onDismiss`: what was picked opens now.
                        .onDisappear(perform: performPending)
                }
            }
            .sheet(item: open(atPin: false), onDismiss: performPending) { sheet($0) }
        } else {
            content.sheet(item: $spotGroup, onDismiss: performPending) { sheet($0) }
        }
    }

    /// The popover on a big screen, the sheet on the closed Duo: folding or opening it moves the open list over.
    private func open(atPin: Bool) -> Binding<ReinventedSpotGroup?> {
        Binding(
            get: { WideLayout.isBigScreen == atPin ? spotGroup : nil },
            set: { group in if group == nil, WideLayout.isBigScreen == atPin { spotGroup = nil } }
        )
    }

    /// The tapped pin on the map (48 to 64 points across, its foot on the spot).
    private func pin(on proxy: MapProxy) -> Anchor<CGRect>.Source {
        guard let lead = spotGroup?.items.first, let foot = proxy.convert(lead.coordinate, to: .local) else { return .bounds }
        return .rect(CGRect(x: foot.x - 28, y: foot.y - 56, width: 56, height: 56))
    }

    private func sheet(_ group: ReinventedSpotGroup) -> some View {
        list(group, atPin: false)
            .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
    }

    private func list(_ group: ReinventedSpotGroup, atPin: Bool) -> some View {
        ReinventedSpotSheet(
            group: group,
            momentRun: Self.playableMoments(in: group.items) { model.isMine($0) },
            atPin: atPin,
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
    /// In a popover at the pin: as tall as its rows, under a title of its own (a navigation bar gives it no height).
    var atPin = false
    let onWatchMoments: ([MomentRingDTO]) -> Void
    let onPick: (ReinventedMapModel.Item) -> Void
    let onClose: () -> Void

    var body: some View {
        if atPin {
            VStack(spacing: Spacing.s0) {
                titleRow
                rows
            }
        } else {
            NavigationStack {
                rows
                    .background(Theme.Color.appBg)
                    .navigationTitle(title)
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

    private var title: String {
        "\(group.items.count) at this spot"
    }

    private var titleRow: some View {
        HStack(spacing: Spacing.s2) {
            Text(title)
                .pulseFont(sized: 17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
            Button(action: onClose) {
                Icon(.x, size: 18, strokeWidth: 2.2, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
        }
        .padding(.leading, Spacing.s4)
        .padding(.trailing, Spacing.s1)
        .padding(.top, Spacing.s1)
    }

    private var rows: some View {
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
                        .pointerLift(cornerRadius: 12)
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
        .pointerRowHover(cornerRadius: 14)
    }

    private var isHeadsUp: Bool {
        ReinventedMapModel.isHeadsUp(item)
    }

    private var kindLabel: String {
        switch item {
        case let .ring(ring): ring.moments.count > 1 ? "\(ring.moments.count) Moments" : "Moment"
        case let .mark(mark): ReinventedPostKind(mark.post).name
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
