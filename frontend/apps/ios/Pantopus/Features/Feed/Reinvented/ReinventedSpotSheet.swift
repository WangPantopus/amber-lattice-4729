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

    func body(content: Content) -> some View {
        content.sheet(item: $spotGroup) { group in
            ReinventedSpotSheet(
                group: group,
                momentRun: ReinventedPinGroup.run(of: group.items) { model.isMine($0) },
                onWatchMoments: onWatchMoments,
                onPick: onPick
            ) {
                spotGroup = nil
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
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
                        Button {
                            onClose()
                            onWatchMoments(run)
                        } label: {
                            HStack(spacing: Spacing.s2) {
                                Icon(.play, size: 14, strokeWidth: 2.4, color: .white)
                                Text("Watch all \(run.count) Moments")
                                    .pulseFont(14, weight: .semibold)
                                    .foregroundStyle(.white)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.Color.primarySolid))
                        }
                        .buttonStyle(.plain)
                    }
                    ForEach(group.items) { item in
                        Button {
                            onClose()
                            onPick(item)
                        } label: {
                            ReinventedSpotRow(item: item)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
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
            return kept.moment.placeLabel ?? "Moment"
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
