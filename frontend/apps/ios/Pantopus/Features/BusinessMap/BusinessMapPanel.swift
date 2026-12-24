//
//  BusinessMapPanel.swift
//  Pantopus
//
//  The business map on a screen 700 pt wide or more (an iPad either way up, an iPhone sideways that wide; build
//  contract §1): the map is the whole screen and the list floats as a panel at the left, with the Pulse panel's
//  numbers (`ReinventedPulseColumns`): 380 pt wide (340 under 800, up to the fold on the open Duo: `BusinessMapSides`),
//  12 pt from the edges, from under the top line to 12 pt above the bottom, rounded and frosted. Its put-away button
//  folds it to a 28 pt tab at the left edge with the count; a tap on the tab, a pin's card or a search brings it back.
//

import SwiftUI

struct BusinessMapPanel<Accessory: View, Content: View, Header: View>: View {
    @Binding var folded: Bool
    let width: CGFloat
    /// Where the panel's top goes: under the top line and its chips.
    let top: CGFloat
    /// "214 businesses here · 9 on Pantopus".
    let line: String
    let accessory: Accessory
    let content: Content
    /// The top line and chips, over the panel and on beside it.
    let header: Header

    var body: some View {
        ZStack(alignment: .topLeading) {
            if folded {
                tab
                    .padding(.top, top)
                    .transition(.move(edge: .leading).combined(with: .opacity))
            } else {
                panel
                    .padding(.leading, ReinventedPulseColumns.margin)
                    .padding(.top, top)
                    .padding(.bottom, ReinventedPulseColumns.margin)
                    .transition(.move(edge: .leading).combined(with: .opacity))
            }
            header
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var panel: some View {
        VStack(spacing: Spacing.s0) {
            HStack(spacing: Spacing.s2) {
                Text(line)
                    .pulseFont(sized: 13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                accessory
                Button { fold(true) } label: {
                    Icon(.panelLeft, size: 18, strokeWidth: 2, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Put the list away")
                .accessibilityIdentifier("businessMap.panel.fold")
            }
            .padding(.leading, Spacing.s4)
            .padding(.trailing, Spacing.s1)
            .frame(minHeight: 52)
            Divider().overlay(Theme.Color.appBorderSubtle)
            content
        }
        .frame(width: width)
        .frame(maxHeight: .infinity)
        .background(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).fill(Theme.Color.appBg))
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
        .shadow(color: .black.opacity(0.16), radius: 12, y: 2)
        .accessibilityIdentifier("businessMap.panel")
    }

    /// Put away: a tab at the left edge with the count; a tap brings the panel back.
    private var tab: some View {
        Button { fold(false) } label: {
            Icon(.chevronRight, size: 16, strokeWidth: 2.4, color: Theme.Color.appText)
                .frame(width: ReinventedPulseColumns.peek, height: 88)
                .background(
                    UnevenRoundedRectangle(bottomTrailingRadius: Radii.lg, topTrailingRadius: Radii.lg, style: .continuous)
                        .fill(.regularMaterial)
                )
                .shadow(color: .black.opacity(0.14), radius: 6, y: 2)
                .contentShape(Rectangle())
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Show the list, \(line)")
        .accessibilityIdentifier("businessMap.panel.tab")
    }

    private func fold(_ away: Bool) {
        withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { folded = away }
    }
}
