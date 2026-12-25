//
//  BusinessMapSuggestView.swift
//  Pantopus
//
//  Autocomplete dropdown overlay and located-address pill for `BusinessMapView`.
//

import SwiftUI

struct BusinessMapSuggestOverlay: View {
    let model: BusinessMapSuggestModel
    let query: String
    /// How far down the card may reach on a big screen, where it is as tall as its rows; nil keeps the phone's card.
    var room: CGFloat?
    let onPickItem: (BusinessMapSuggestItem) -> Void
    let onPickRecent: (BusinessMapRecentSearch) -> Void
    let onSubmit: () -> Void

    var body: some View {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.count < 2 {
            if !model.recents.isEmpty {
                card { recentsBody }
            }
        } else {
            card { suggestionsBody(query: trimmed) }
        }
    }

    private func card(@ViewBuilder _ content: () -> some View) -> some View {
        ViewThatFits(in: .vertical) {
            VStack(alignment: .leading, spacing: 0) {
                content()
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    content()
                }
            }
            .scrollDismissesKeyboard(.never)
            .frame(height: room == nil ? 310 : nil)
        }
        .background(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).fill(Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .shadow(color: .black.opacity(0.18), radius: 12, y: 6)
        .padding(.horizontal, Spacing.s3)
        .accessibilityIdentifier("businessMap.suggest")
        .frame(height: room, alignment: .top)
    }

    private var recentsBody: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("RECENT")
                    .pulseFont(sized: 11, weight: .bold)
                    .foregroundStyle(Theme.Color.appTextMuted)
                Spacer()
                Button { model.clearRecents() } label: {
                    Text("Clear")
                        .pulseFont(sized: 12, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryTint)
                        .pointerHighlightsWords()
                        .hitAreaOnBigScreens(horizontal: 12, vertical: 14)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s1)

            ForEach(model.recents) { item in
                Button { onPickRecent(item) } label: {
                    HStack(spacing: Spacing.s3) {
                        iconCircle(.clock, tint: Theme.Color.appTextSecondary, bg: Theme.Color.appSurfaceSunken)
                            .frame(width: 44)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.label)
                                .pulseFont(sized: 14, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                            Text(item.kind == "address" ? "Address" : item.kind == "place" ? "Area" : "Search")
                                .pulseFont(sized: 12)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer(minLength: 0)
                        Icon(.arrowUpRight, size: 15, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, Spacing.s2)
                    .contentShape(Rectangle())
                    .pointerRowHover()
                }
                .buttonStyle(.plain)
                Divider().padding(.leading, 68)
            }
        }
    }

    private func suggestionsBody(query: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if model.notFound {
                Text("Couldn\u{2019}t find that place. Try again.")
                    .pulseFont(sized: 13, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
                    .accessibilityIdentifier("businessMap.suggest.notFound")
            }
            ForEach(model.items) { item in
                Button { onPickItem(item) } label: {
                    suggestRow(item, query: query)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("businessMap.suggest.row")
                Divider().padding(.leading, 68)
            }
            Button(action: onSubmit) {
                HStack(spacing: Spacing.s3) {
                    iconCircle(.search, tint: Theme.Color.primaryTint, bg: Theme.Color.primary50)
                        .frame(width: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Search for \u{201C}\(query)\u{201D}")
                            .pulseFont(sized: 14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        Text(model.loading ? "Finding matches\u{2026}" : "Show all results on the map")
                            .pulseFont(sized: 12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s3)
                .contentShape(Rectangle())
                .pointerRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("businessMap.suggest.submit")
        }
    }

    private func suggestRow(_ item: BusinessMapSuggestItem, query: String) -> some View {
        let meta = rowStyle(for: item)
        return HStack(spacing: Spacing.s3) {
            VStack(spacing: 2) {
                iconCircle(meta.icon, tint: meta.tint, bg: meta.bg)
                if let dist = meta.distance {
                    Text(dist)
                        .pulseFont(sized: 10.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
            }
            .frame(width: 44)

            VStack(alignment: .leading, spacing: 2) {
                Text(Self.highlighted(item.title, query: query))
                    .pulseFont(sized: 14.5)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                if let sub = item.subtitle, !sub.isEmpty {
                    Text(sub)
                        .pulseFont(sized: 12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                }
            }

            Spacer(minLength: Spacing.s2)

            if let badge = meta.badge {
                Text(badge)
                    .pulseFont(sized: 11, weight: .bold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(Theme.Color.primary50))
            } else {
                Icon(.arrowUpRight, size: 15, color: Theme.Color.appTextMuted)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .contentShape(Rectangle())
        .pointerRowHover()
    }

    private struct RowMeta {
        let icon: PantopusIcon
        let tint: Color
        let bg: Color
        let distance: String?
        let badge: String?
    }

    private func rowStyle(for item: BusinessMapSuggestItem) -> RowMeta {
        switch item {
        case let .localPlace(place):
            return RowMeta(
                icon: place.isAddress ? .navigation : .mapPin,
                tint: Theme.Color.primaryInk,
                bg: Theme.Color.primary50,
                distance: nil,
                badge: nil
            )
        case let .remote(s):
            let dist = s.distanceM.map { BusinessMapWords.distance(meters: $0) }
            switch s.kind {
            case "address":
                return RowMeta(icon: .navigation, tint: Theme.Color.primaryInk, bg: Theme.Color.primary50, distance: dist, badge: nil)
            case "place":
                return RowMeta(icon: .mapPin, tint: Theme.Color.primaryInk, bg: Theme.Color.primary50, distance: dist, badge: nil)
            case "category":
                return RowMeta(icon: .tag, tint: Theme.Color.appText, bg: Theme.Color.appSurfaceSunken, distance: nil, badge: nil)
            case "business":
                return RowMeta(
                    icon: .store,
                    tint: .white,
                    bg: Theme.Color.primarySolid,
                    distance: dist,
                    badge: s.verified ? "Verified" : "On Pantopus"
                )
            default:
                return RowMeta(icon: .store, tint: Theme.Color.appText, bg: Theme.Color.appSurfaceSunken, distance: dist, badge: nil)
            }
        }
    }

    private func iconCircle(_ icon: PantopusIcon, tint: Color, bg: Color) -> some View {
        Icon(icon, size: 15, strokeWidth: 2.1, color: tint)
            .frame(width: 30, height: 30)
            .background(Circle().fill(bg))
    }

    private static func highlighted(_ title: String, query: String) -> AttributedString {
        var attr = AttributedString(title)
        if let range = attr.range(of: query, options: [.caseInsensitive, .diacriticInsensitive]) {
            attr[range].font = .system(size: 14.5, weight: .bold)
        }
        return attr
    }
}

/// Clearable `"Near <address> ✕"` capsule shown beneath the chips while an address or city is active.
struct BusinessMapAddressPill: View {
    let address: BusinessMapSearchedAddress
    let onClear: () -> Void

    var body: some View {
        HStack(spacing: 6) {
            Icon(address.isAddress ? .navigation : .mapPin, size: 13, strokeWidth: 2.2, color: Theme.Color.primaryInk)
            Text("Near \(address.shortLabel)")
                .pulseFont(sized: 13, weight: .bold)
                .foregroundStyle(Theme.Color.primaryInk)
                .lineLimit(WideLayout.isBigScreen ? 2 : 1)
            Button(action: onClear) {
                Icon(.x, size: 13, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                    .frame(width: 24, height: 24)
                    .background(Circle().fill(Theme.Color.primary50))
                    .pointerLift(cornerRadius: Radii.pill)
                    .hitAreaOnBigScreens(horizontal: 10, vertical: 10)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Clear \(address.label)")
            .accessibilityIdentifier("businessMap.addressPill.clear")
        }
        .padding(.leading, 12)
        .padding(.trailing, 6)
        .frame(minHeight: 34)
        .background(Capsule().fill(Theme.Color.appSurface))
        .overlay(Capsule().stroke(Theme.Color.primarySolid, lineWidth: 1))
        .shadow(color: .black.opacity(0.14), radius: 5, y: 2)
        .accessibilityIdentifier("businessMap.addressPill")
    }
}
