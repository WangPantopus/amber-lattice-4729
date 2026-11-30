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
