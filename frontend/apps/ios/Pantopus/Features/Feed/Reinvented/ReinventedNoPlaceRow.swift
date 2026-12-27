//
//  ReinventedNoPlaceRow.swift
//  Pantopus
//
//  Posts and Moments without a place (CONTRACT 11b; the founder, 2026-11-29): instead of the small "No place" switch in
//  the sheet's header, one row at the end of Around me's list (after the last placed item, once there is no next page)
//  and in its empty state, saying how many the reader's people have: "2 from your people, without a place ›". A tap opens
//  them in place under "Without a place", and they stay open for the visit. No row when there are none, or on a server
//  that doesn't count them. The count is the first page's `no_place_count` ("N+" past its cap).
//

import SwiftUI

struct ReinventedNoPlaceRow: View {
    let model: ReinventedPulseModel

    var body: some View {
        if model.reach == "around", !model.noPlace,
           let words = Self.words(count: model.noPlaceCount, more: model.noPlaceCountMore) {
            Button {
                Task { await model.show(noPlace: true) }
            } label: {
                HStack(spacing: Spacing.s2) {
                    Text(words)
                        .pulseFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.chevronRight, size: 18, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
                }
                .padding(.leading, 14)
                .padding(.trailing, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .frame(minHeight: 48)
                .background(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).fill(Theme.Color.appSurface))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerLift(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(words)
            .accessibilityHint("Shows them in this list")
            .accessibilityIdentifier("reinventedPulse.noPlaceRow")
        }
    }

    /// "2 from your people, without a place", "1 from your people, …", "50+ …" past the cap; nil when there are none.
    static func words(count: Int, more: Bool) -> String? {
        guard count > 0 else { return nil }
        return "\(count)\(more ? "+" : "") from your people, without a place"
    }
}

/// Recovery actions inside Pulse's empty state so a quiet area or narrow time window is never a dead end.
struct ReinventedEmptyActions: View {
    let model: ReinventedPulseModel
    let map: ReinventedMapModel?
    let onClearFilters: () -> Void
    let onWiden: () -> Void
    /// "Post here": what it asks hangs from it on a big screen.
    @State private var postHere = UUID()

    var body: some View {
        let following = model.box != nil
        let nextTime = model.reach == "around" ? Self.nextTime(from: map?.time) : nil
        if model.reach == "around" || model.narrowed {
            HStack(spacing: Spacing.s2) {
                if model.reach == "around", following, let map {
                    pill("Zoom out", primary: true, id: "reinventedPulse.empty.zoomOut") {
                        map.lookMoved()
                        map.zoomOut()
                    }
                }
                if let next = nextTime, let map {
                    pill(next.title, primary: !following, id: "reinventedPulse.empty.widenTime") {
                        map.lookMoved()
                        map.pick(time: next.key)
                    }
                }
                if model.narrowed {
                    pill("Clear filters", primary: false, id: "reinventedPulse.empty.clearFilters", action: onClearFilters)
                    if !following {
                        pill("Look wider", primary: false, id: "reinventedPulse.empty.wider", action: onWiden)
                    }
                } else if model.reach == "around" {
                    pill("Post here", primary: false, id: "reinventedPulse.empty.post") {
                        ReinventedCreateSwitch.shared.ask(at: postHere)
                    }
                    .holdsCreateQuestion(askedAt: postHere)
                }
            }
            .padding(.top, Spacing.s1)
        }
    }

    private func pill(_ title: String, primary: Bool, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .pulseFont(13.5, weight: .semibold)
                .foregroundStyle(primary ? Theme.Color.primary600 : Theme.Color.appText)
                .lineLimit(1)
                .minimumScaleFactor(0.85)
                .padding(.horizontal, Spacing.s3)
                .frame(height: 36)
                .background(Capsule().fill(primary ? Theme.Color.primary50 : Theme.Color.appSurface))
                .overlay(Capsule().stroke(primary ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                .pointerLift(cornerRadius: Radii.pill)
                .frame(minHeight: 44)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    private static func nextTime(from current: String?) -> (key: String, title: String)? {
        switch current {
        case "live", "today": ("week", "This week")
        case "week": ("all", "All time")
        default: nil
        }
    }
}
