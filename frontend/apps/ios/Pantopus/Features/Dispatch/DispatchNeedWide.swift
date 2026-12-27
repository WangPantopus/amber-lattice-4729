//
//  DispatchNeedWide.swift
//  Pantopus
//
//  "What do you need?" on a big screen (the big screens build, 2026-12-21):
//  the two other things it does, for things rather than jobs, as cards that
//  say what each is for. They stand beside the words on a wide sheet, and
//  next to each other under them on a narrower one. Phones keep two buttons.
//  And what the sheet says once the ask went out.
//

import SwiftUI

struct DispatchNeedWays: View {
    /// Looking near them needs words to look for.
    let canFind: Bool
    let onSell: @MainActor () -> Void
    let onFind: @MainActor () async -> Void

    @ScaledMetric private var narrowest: CGFloat = 240

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: narrowest), spacing: Spacing.s3)], spacing: Spacing.s3) {
            card(
                .camera,
                title: "Sell, lend or give away something",
                line: "Snap a few photos and Pantopus drafts it for you.",
                action: onSell
            )
            .accessibilityIdentifier("dispatch.need.sell")
            card(
                .search,
                title: "Find one near me to buy, rent or borrow",
                line: "Write what you're after, then look near you first."
            ) {
                Task { await onFind() }
            }
            .disabled(!canFind)
            .opacity(canFind ? 1 : 0.5)
            .accessibilityIdentifier("dispatch.need.find")
        }
    }

    private func card(_ icon: PantopusIcon, title: String, line: String, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Icon(icon, size: 18, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Theme.Color.primary50))
                    .accessibilityHidden(true)
                Text(title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(line)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .multilineTextAlignment(.leading)
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.lg)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

/// Chips in one row to scroll on a phone; on a big screen on as many lines as they need, so all are seen.
struct DispatchChipRow<Chips: View>: View {
    @ViewBuilder let chips: () -> Chips

    var body: some View {
        if WideLayout.isBigScreen {
            ClaimChipFlow(spacing: Spacing.s2) { chips() }
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) { chips() }
            }
        }
    }
}

/// The ask went out: what happens next, and the way to it.
struct DispatchNeedSentPanel: View {
    let routeMode: String?
    let onOpen: @MainActor () -> Void

    var body: some View {
        DispatchPanel(identifier: "dispatch.need.sent") {
            HStack(spacing: Spacing.s3) {
                Icon(.checkCircle, size: 22, strokeWidth: 2.2, color: Theme.Color.success)
                    .accessibilityHidden(true)
                Text("Sent privately")
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            Text(next)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            GhostButton(title: "See your request") { onOpen() }
                .accessibilityIdentifier("dispatch.need.open")
        }
    }

    /// What happens next, by who was asked.
    private var next: String {
        switch routeMode {
        case "favor": "We'll tell you when someone says yes. Nobody sees who else was asked."
        case "individual_paid": "Held on your card. We'll tell you when someone says yes; you pay when you confirm the work."
        case "crew_day": "The crew prices the day. Nothing is booked until you approve it."
        case let mode? where mode.hasPrefix("item_"): "Watching quietly. You'll hear when one comes up near you."
        default: "Quotes show up in Needs you on Today as they arrive. Nothing is booked until you pick one."
        }
    }
}

extension DispatchNeedSheet {
    /// The bar at the foot, with its one button.
    func barFrame(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .padBottomActionWidth()
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .background(alignment: .top) {
                Theme.Color.appSurface
                    .overlay(alignment: .top) { Divider() }
                    .ignoresSafeArea(edges: .bottom)
            }
    }

    /// A Crew Day is within the next five days.
    static var crewDays: ClosedRange<Date> {
        let calendar = Calendar.current
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Date())) ?? Date()
        return tomorrow...(calendar.date(byAdding: .day, value: 4, to: tomorrow) ?? tomorrow)
    }
}
