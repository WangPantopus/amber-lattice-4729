//
//  WhosFreeGrid.swift
//  Pantopus
//
//  Who's free's heat grid (members × time of day), its cells and its legend. A phone draws one grid for the day or the
//  week; a big screen draws one for each day of the week (`WhosFreeWeek`).
//

import SwiftUI

/// Members down the side, two-hour blocks across. A free block can be tapped.
struct WhosFreeGrid: View {
    let rows: [WhosFreeViewModel.GridRow]
    let columnLabels: [String]
    /// The day the grid is for, said before each cell's hour ("Tue, Dec 23"); nil for the phone's one grid.
    var dayLabel: String?
    /// A tapped free block, and where the tap was in the grid.
    let onTapFree: (_ member: FindATimeMember, _ bucketIndex: Int, _ location: CGPoint) -> Void

    @State private var space = UUID()

    var body: some View {
        Grid(alignment: .center, horizontalSpacing: 3, verticalSpacing: 3) {
            GridRow {
                Color.clear.frame(width: 58, height: 14)
                ForEach(Array(columnLabels.enumerated()), id: \.offset) { _, label in
                    Text(label)
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .frame(maxWidth: .infinity)
                }
            }
            ForEach(rows) { row in
                GridRow {
                    HStack(spacing: Spacing.s1) {
                        MemberAvatarBadge(member: row.member, size: 18, showsBorder: false)
                        Text(row.member.displayName)
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .frame(width: 58, alignment: .leading)
                    ForEach(Array(row.cells.enumerated()), id: \.offset) { index, state in
                        cell(state, member: row.member, bucketIndex: index)
                    }
                }
            }
        }
        .coordinateSpace(.named(space))
    }

    private func cell(_ state: WhosFreeViewModel.CellState, member: FindATimeMember, bucketIndex: Int) -> some View {
        RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
            .fill(state.color)
            .frame(height: 26)
            .frame(maxWidth: .infinity)
            .overlay {
                // Off-hours + unknown cells carry the design's 45° hatch texture.
                if state == .offHours || state == .unknown {
                    DiagonalHatch(line: Theme.Color.appBorder)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                }
            }
            .overlay(alignment: .topLeading) {
                if state == .free {
                    Circle().fill(Theme.Color.homeSolid).frame(width: 5, height: 5).padding(3)
                }
            }
            .overlay {
                if state == .unknown {
                    Text("?")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            .contentShape(Rectangle())
            // Only an hour that is free opens anything.
            .contentShape(.hoverEffect, RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
            .hoverEffect(.highlight, isEnabled: state == .free)
            .onTapGesture(coordinateSpace: .named(space)) { location in
                if state == .free {
                    onTapFree(member, bucketIndex, location)
                }
            }
            .accessibilityElement()
            .accessibilityLabel(Text(cellAccessibility(state, member: member, bucketIndex: bucketIndex)))
    }

    private func cellAccessibility(_ state: WhosFreeViewModel.CellState, member: FindATimeMember, bucketIndex: Int) -> String {
        let hour = [dayLabel, columnLabels[bucketIndex]].compactMap(\.self).joined(separator: ", ")
        return "\(member.displayName), \(hour), \(state.spokenLabel)"
    }
}

/// What the grid's colors mean. The design's legend is Free / Busy / Tentative / Off-hours; the opted-out frame swaps
/// Off-hours for Unknown when a member hasn't shared.
struct WhosFreeLegend: View {
    let hasUnknownMember: Bool

    var body: some View {
        HStack(spacing: Spacing.s4) {
            item(state: .free, label: "Free")
            item(state: .busy, label: "Busy")
            item(state: .tentative, label: "Tentative")
            if hasUnknownMember {
                item(state: .unknown, label: "Unknown")
            } else {
                item(state: .offHours, label: "Off-hours")
            }
            Spacer(minLength: 0)
        }
    }

    private func item(state: WhosFreeViewModel.CellState, label: String) -> some View {
        HStack(spacing: Spacing.s1) {
            RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                .fill(state.color)
                .frame(width: 13, height: 13)
                .overlay {
                    if state == .offHours || state == .unknown {
                        DiagonalHatch(line: Theme.Color.appBorder)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.xs, style: .continuous))
                    }
                }
                .overlay(alignment: .topLeading) {
                    if state == .free {
                        Circle().fill(Theme.Color.homeSolid).frame(width: 4, height: 4).padding(2)
                    }
                }
            Text(label)
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}

extension WhosFreeViewModel.CellState {
    var color: Color {
        switch self {
        case .free: Theme.Color.homeBg
        case .busy: Theme.Color.appSurfaceSunken
        case .tentative: Theme.Color.warmAmberBg
        case .offHours: Theme.Color.appSurfaceMuted
        case .unknown: Theme.Color.appSurfaceMuted
        }
    }

    var spokenLabel: String {
        switch self {
        case .free: "free"
        case .busy: "busy"
        case .tentative: "tentative"
        case .offHours: "off-hours"
        case .unknown: "availability unknown"
        }
    }
}

/// The 45° hatch texture the design draws on off-hours / unknown cells via a
/// `repeating-linear-gradient(45deg, …)`. Thin parallel strokes over the cell's
/// base fill; the caller clips it to the cell's rounded rect.
private struct DiagonalHatch: View {
    var line: Color
    var spacing: CGFloat = 4
    var lineWidth: CGFloat = 1

    var body: some View {
        GeometryReader { proxy in
            let extent = proxy.size.width + proxy.size.height
            Path { path in
                var offset = -proxy.size.height
                while offset < extent {
                    path.move(to: CGPoint(x: offset, y: 0))
                    path.addLine(to: CGPoint(x: offset + proxy.size.height, y: proxy.size.height))
                    offset += spacing
                }
            }
            .stroke(line, lineWidth: lineWidth)
        }
        .accessibilityHidden(true)
    }
}
