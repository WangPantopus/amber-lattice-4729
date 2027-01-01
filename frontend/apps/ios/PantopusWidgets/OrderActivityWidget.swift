//
//  OrderActivityWidget.swift
//  PantopusWidgets
//
//  A pickup order's card on the Lock Screen and in the Dynamic Island (founder, 2026-12-21): the business, the step
//  ("Being prepared"), when it will be ready, and the order page's four steps as a bar. The app puts it up and the
//  server moves it (`OrderActivityAttributes`); this file only draws what it is told. The extension cannot import the
//  app target, so its few colours live here (`OrderCardPalette`); the app's Theme / Icon / token guards do not apply
//  (extension-only code, outside `Pantopus/Features/**`).
//

import ActivityKit
import SwiftUI
import UIKit
import WidgetKit

struct OrderActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: OrderActivityAttributes.self) { context in
            let face = OrderCardFace(context)
            OrderCardLockScreenView(face: face)
                .activityBackgroundTint(nil)
                .activitySystemActionForegroundColor(OrderCardPalette.accent)
                .widgetURL(context.attributes.link)
        } dynamicIsland: { context in
            let face = OrderCardFace(context)
            return DynamicIsland {
                // Held in from the island's round corners, which cut the tile's corner and the ends of the bar.
                DynamicIslandExpandedRegion(.leading) {
                    OrderCardTile(face: face, size: 40)
                        .padding(.leading, 6)
                        .padding(.top, 14)
                }
                DynamicIslandExpandedRegion(.center) {
                    OrderCardWords(face: face)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if let reached = face.reached {
                        OrderCardSteps(reached: reached)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                    }
                }
            } compactLeading: {
                Image(systemName: face.symbol)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(face.tint)
            } compactTrailing: {
                Text(face.short)
                    .font(.system(size: 12, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(face.tint)
                    .lineLimit(1)
            } minimal: {
                Image(systemName: face.symbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(face.tint)
            }
            .widgetURL(context.attributes.link)
            .keylineTint(face.tint)
        }
    }
}

// MARK: - What the card says

/// The card's state read into what is drawn.
struct OrderCardFace {
    let business: String
    let title: String
    let line: String?
    /// The few characters the Dynamic Island has room for.
    let short: String
    let symbol: String
    let tint: Color
    /// How far along the bar it is: 1 sent, 2 accepted, 3 ready, 4 picked up. Nil draws no bar (it went no further, or a
    /// newer server's step).
    let reached: Int?

    init(_ context: ActivityViewContext<OrderActivityAttributes>) {
        self.init(state: context.state, business: context.attributes.businessName, isStale: context.isStale)
    }

    init(state: OrderActivityAttributes.ContentState, business: String, isStale: Bool) {
        self.business = business
        title = state.title
        // Nothing was heard when something should have been: it says so rather than show an old time.
        let unheard = isStale && state.step != "picked_up" && state.step != "ended"
        line = unheard ? "This may be out of date. Tap to check." : state.line
        let word: String
        switch state.step {
        case "sent": (reached, word, symbol, tint) = (1, "Sent", "bag.fill", OrderCardPalette.accent)
        case "accepted", "preparing": (reached, word, symbol, tint) = (2, state.time ?? "Accepted", "bag.fill", OrderCardPalette.accent)
        case "ready": (reached, word, symbol, tint) = (3, "Ready", "bag.fill", OrderCardPalette.done)
        case "picked_up": (reached, word, symbol, tint) = (4, "Done", "checkmark.circle.fill", OrderCardPalette.done)
        case "ended": (reached, word, symbol, tint) = (nil, "Ended", "xmark.circle.fill", .secondary)
        default: (reached, word, symbol, tint) = (nil, state.time ?? "Order", "bag.fill", OrderCardPalette.accent)
        }
        short = unheard ? "Check" : word
    }
}

// MARK: - Lock Screen

private struct OrderCardLockScreenView: View {
    let face: OrderCardFace

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                OrderCardTile(face: face, size: 44)
                OrderCardWords(face: face)
                Spacer(minLength: 0)
            }
            if let reached = face.reached {
                OrderCardSteps(reached: reached)
            }
        }
        .padding(14)
        .accessibilityElement(children: .combine)
    }
}

/// The business, the step, and when.
private struct OrderCardWords: View {
    let face: OrderCardFace

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(face.business)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text(face.title)
                .font(.system(size: 15, weight: .bold))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            if let line = face.line {
                Text(line)
                    .font(.system(size: 13, weight: .medium))
                    .monospacedDigit()
                    .foregroundStyle(face.tint)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
        }
    }
}

/// Sent, Accepted, Ready, Picked up, as on the order's page: the steps behind it filled, the one it is on lit.
private struct OrderCardSteps: View {
    let reached: Int

    var body: some View {
        HStack(spacing: 4) {
            ForEach(1...4, id: \.self) { step in
                Capsule()
                    .fill(fill(step))
                    .frame(height: 5)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Step \(reached) of 4")
    }

    private func fill(_ step: Int) -> Color {
        if step < reached || reached == 4 { return OrderCardPalette.done }
        return step == reached ? (reached == 3 ? OrderCardPalette.done : OrderCardPalette.accent) : Color.primary.opacity(0.15)
    }
}

private struct OrderCardTile: View {
    let face: OrderCardFace
    let size: CGFloat

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(face.reached == nil ? AnyShapeStyle(Color.secondary) : AnyShapeStyle(face.tileFill))
            .frame(width: size, height: size)
            .overlay(
                Image(systemName: face.symbol)
                    .font(.system(size: size * 0.42, weight: .semibold))
                    .foregroundStyle(.white)
            )
            .accessibilityHidden(true)
    }
}

private extension OrderCardFace {
    /// White is drawn on it, so it is the same in light and dark.
    var tileFill: Color {
        (reached ?? 0) >= 3 ? OrderCardPalette.doneSolid : OrderCardPalette.accentSolid
    }
}

/// Mirrors the app's `business` / `businessSolid` and `success` / `successSolid` tokens. Keep these values in the
/// extension ONLY — feature code must keep using design tokens.
enum OrderCardPalette {
    static let accentSolid = Color(uiColor: solid(0x7C3AED))
    static let doneSolid = Color(uiColor: solid(0x047857))
    static let accent = lit(light: 0x7C3AED, dark: 0xA78BFA)
    static let done = lit(light: 0x047857, dark: 0x34D399)

    /// Readable as text on the card in light and dark (the Dynamic Island is always dark).
    private static func lit(light: UInt32, dark: UInt32) -> Color {
        Color(uiColor: UIColor { solid($0.userInterfaceStyle == .dark ? dark : light) })
    }

    private static func solid(_ rgb: UInt32) -> UIColor {
        UIColor(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}
