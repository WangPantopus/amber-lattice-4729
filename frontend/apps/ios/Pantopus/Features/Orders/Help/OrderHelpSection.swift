//
//  OrderHelpSection.swift
//  Pantopus
//
//  "Something was wrong" on the order's page: the quiet button while something can be sent, or the card that says how a
//  request stands. "Refund requested" until Stripe has confirmed it, only then "is coming back": the words are the server's.
//

import SwiftUI

struct OrderHelpSection: View {
    let order: StorefrontOrderDTO
    let help: OrderHelpDTO
    let model: OrderHelpModel
    @Environment(\.dynamicTypeSize) private var typeSize

    private var isMoney: Bool {
        help.state == .comingBack || help.state == .partBack || help.state == .onGiftCard
    }

    private var look: NeedsYouLook {
        isMoney
            ? NeedsYouLook(.creditCard, Theme.Color.success, Theme.Color.successBg)
            : NeedsYouLook(.creditCard, Theme.Color.warning, Theme.Color.warningBg)
    }

    var body: some View {
        if help.isChoosing { choosing } else if help.title != nil { card }
    }

    private var choosing: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if !help.reasons.isEmpty {
                GhostButton(title: OrderHelpWords.open) { model.open(help) }
                    .accessibilityIdentifier("orderHelp.open")
            } else if let write = help.action(.write) {
                // Nothing left to send to the shop: the team is still there.
                GhostButton(title: write.label) { model.write(about: order) }
                    .accessibilityIdentifier("orderHelp.write")
            }
            // Beside "Send something back" it says which of the two is meant.
            let isBeside = !help.reasons.isEmpty && order.returns?.action(.start) != nil
            if let told = help.toldLine ?? (isBeside ? "Broken, missing or not what you ordered." : nil) {
                Text(told)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity)
                    .multilineTextAlignment(.center)
            }
        }
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 14) {
                if !typeSize.isAccessibilitySize { NeedsYouPicture(look: look, size: 46) }
                VStack(alignment: .leading, spacing: 3) {
                    Text(help.title ?? "")
                        .scaledFont(19, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits([.isHeader, .updatesFrequently])
                    if let line = help.line {
                        Text(line)
                            .scaledFont(15)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if !help.facts.isEmpty { facts }
            if help.state == .asked, let problem = model.cardProblem {
                Text(problem)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !acts.isEmpty { NeedsYouActs(acts: acts) }
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("orderHelp.\(help.state.rawValue)")
    }

    private var facts: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(help.facts, id: \.self) { fact in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    if !typeSize.isAccessibilitySize {
                        Icon(help.state == .asked ? .clock : .info, size: 15, color: Theme.Color.appTextSecondary)
                            .accessibilityHidden(true)
                    }
                    Text(fact)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private var acts: [NeedsYouActLabel] {
        help.actions.compactMap { action in
            let title = action.label
            switch action.known {
            case .takeBack:
                let isBusy = model.busy == "back"
                return NeedsYouActLabel(
                    title: title,
                    isMain: false,
                    isBusy: isBusy,
                    rests: !isBusy && (model.busy != nil || !NetworkMonitor.shared.isOnline),
                    identifier: "orderHelp.takeBack"
                ) { model.takeBack(order) }
            case .write:
                return NeedsYouActLabel(title: title, isMain: false, rests: model.busy != nil, identifier: "orderHelp.write") {
                    model.write(about: order)
                }
            case .ask, .tell, nil:
                return nil
            }
        }
    }
}
