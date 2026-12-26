//
//  WalletMoneySummary.swift
//  Pantopus
//
//  Pay & Wallet's summary: a period, and one sentence about it. What makes it up is one tap away, on "Your money"
//  (`InsightsView`). Money is shown here and never on a profile. When it can't be read it says so in its own place, and the
//  rest of the wallet stays.
//

import SwiftUI

@MainActor
struct WalletMoneySummary: View {
    let model: InsightsViewModel
    let own: InsightDoers
    let onOpen: (InsightsPath) -> Void

    private var answer: InsightCardDTO? {
        model.page?.cards.first { $0.key == "answer" }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let answer {
                InsightTabs(tabs: model.tabs, isSelected: model.isSelected) { tab in Task { await model.open(tab) } }
                VStack(spacing: Spacing.s0) {
                    InsightCard(
                        card: answer,
                        busy: nil,
                        knows: { InsightLinks.knows($0, own: own) },
                        onAction: { own[$0.kind]?($0) },
                        onAskCount: { _ in },
                        isInWallet: true
                    )
                    .opacity(model.isTurning ? 0.5 : 1)
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                    Button { onOpen(InsightsPath(path: model.path)) } label: {
                        HStack(spacing: Spacing.s2) {
                            Text("See what makes it up")
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            Spacer(minLength: Spacing.s2)
                            Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
                        }
                        .padding(.horizontal, Spacing.s4)
                        .frame(minHeight: 48)
                        .contentShape(Rectangle())
                        .pointerRowHover()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("wallet.money.all")
                }
                .walletCard()
            } else if case .failed = model.state {
                HStack(spacing: Spacing.s2) {
                    Text("We couldn’t load your summary.")
                        .scaledFont(13.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer(minLength: Spacing.s2)
                    Button("Try again") { Task { await model.load() } }
                        .font(.system(size: 13.5, weight: .semibold))
                        .frame(minHeight: 44)
                }
                .padding(.horizontal, Spacing.s4)
                .walletCard()
            } else {
                Shimmer(height: 50, cornerRadius: Radii.lg)
                Shimmer(height: 150, cornerRadius: Radii.lg)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("wallet.money")
    }
}

private extension View {
    func walletCard() -> some View {
        background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}
