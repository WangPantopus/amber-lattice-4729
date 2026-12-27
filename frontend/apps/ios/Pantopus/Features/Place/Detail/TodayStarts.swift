//
//  TodayStarts.swift
//  Pantopus
//
//  Buy, sell, hire and find work, one tap from Today (founder, 2026-12-27): four short links right under the Ask bar, each to
//  a page that was there and only while that page is on for the person. The two searches start from the person's home, so
//  without one they aren't here. One row on a phone, two by two where larger text needs it, one a line at the largest sizes.
//

import SwiftUI

/// Today's Ask bar, and the four links under it.
struct TodayAsk: View {
    var words = TodayAskBar.words
    /// Whether the person has a home to search from; nil until their homes are read, when the two searches only keep their room.
    var hasHome: Bool? = Self.hasHome
    let onAsk: () -> Void

    static var hasHome: Bool? {
        HomesStoreReads.peekMyHomes()?.value.hasHomeToSearchFrom
    }

    var body: some View {
        VStack(spacing: Spacing.s2) {
            TodayAskBar(words: words, onAsk: onAsk)
            TodayStarts(hasHome: hasHome)
        }
    }
}

struct TodayStarts: View {
    let hasHome: Bool?
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @Environment(\.dynamicTypeSize) private var typeSize

    private enum Start: String, CaseIterable, Identifiable {
        case buy, sell, help, work

        var id: String {
            rawValue
        }

        /// One word a line where four share a phone's width.
        var words: (first: String, second: String) {
            switch self {
            case .buy: ("Buy", "something")
            case .sell: ("Sell", "something")
            case .help: ("Find", "help")
            case .work: ("Find", "work")
            }
        }

        var title: String {
            "\(words.first) \(words.second)"
        }

        var icon: PantopusIcon {
            switch self {
            case .buy: .shoppingBag
            case .sell: .tag
            case .help: .hand
            case .work: .briefcase
            }
        }

        /// Buy with Pantopus, the form for a new listing (with "Sell with Pantopus"), posting a task, Find work with Pantopus.
        var route: HubRoute {
            switch self {
            case .buy: .findItem(FindItemStart())
            case .sell: .composeListing
            case .help: .composeGig(category: GigsCategory.all.rawValue)
            case .work: .findWork
            }
        }

        var needsHome: Bool {
            self == .buy || self == .work
        }

        @MainActor var isOn: Bool {
            switch self {
            case .buy: ItemDealsFlags.shared.isOn
            case .sell: LaunchFeatures.marketplace
            case .help: LaunchFeatures.openGigs
            case .work: DealAgentFlags.shared.isOn
            }
        }
    }

    private var starts: [Start] {
        Start.allCases.filter { $0.isOn && !($0.needsHome && hasHome == false) }
    }

    var body: some View {
        let starts = starts
        if !starts.isEmpty, rootTabs != nil {
            Group {
                if typeSize.isAccessibilitySize {
                    VStack(spacing: Spacing.s2) { ForEach(starts) { link($0, .line) } }
                } else {
                    ViewThatFits(in: .horizontal) {
                        row(starts, .line)
                        row(starts, .stacked)
                        VStack(spacing: Spacing.s2) {
                            row(Array(starts.prefix(2)), .line)
                            if starts.count > 2 { row(Array(starts.dropFirst(2)), .line) }
                        }
                        VStack(spacing: Spacing.s2) { ForEach(starts) { link($0, .line) } }
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("today.starts")
        }
    }

    private enum Look {
        /// The icon beside the words.
        case line
        /// The icon over the words.
        case stacked
    }

    private func row(_ starts: [Start], _ look: Look) -> some View {
        HStack(spacing: 6) { ForEach(starts) { link($0, look) } }
            .fixedSize(horizontal: false, vertical: true)
    }

    private func link(_ start: Start, _ look: Look) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        // Not known yet whether it is for them: its room stays, so nothing under it moves.
        let isWaiting = start.needsHome && hasHome == nil
        return Button { rootTabs?.openStart(start.route) } label: {
            // Every one as wide as the widest needs, so that four in a row are alike and no word breaks.
            ZStack {
                label(.sell, look).hidden()
                label(start, look)
            }
            .padding(.horizontal, look == .line ? Spacing.s2 : 2)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 44, maxHeight: .infinity)
            .background(Theme.Color.appSurface, in: shape)
            .overlay(shape.stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(shape)
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .opacity(isWaiting ? 0 : 1)
        .disabled(isWaiting)
        .accessibilityHidden(isWaiting)
        .accessibilityLabel(start.title)
        .accessibilityIdentifier("today.start.\(start.id)")
    }

    @ViewBuilder
    private func label(_ start: Start, _ look: Look) -> some View {
        let icon = Icon(start.icon, size: 17, strokeWidth: 2, color: Theme.Color.primaryInk)
        switch look {
        case .line:
            HStack(spacing: 6) {
                icon
                words(start.title)
            }
        case .stacked:
            VStack(spacing: 3) {
                icon
                VStack(spacing: 0) {
                    words(start.words.first)
                    words(start.words.second)
                }
            }
        }
    }

    private func words(_ text: String) -> some View {
        Text(text)
            .scaledFont(12.5, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .lineLimit(1)
            .fixedSize()
    }
}
