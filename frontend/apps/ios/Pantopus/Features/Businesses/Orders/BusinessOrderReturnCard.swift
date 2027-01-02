//
//  BusinessOrderReturnCard.swift
//  Pantopus
//
//  What a customer sends back, on the order's ticket: their words, what would be refunded, and the buttons the server gives.
//

import SwiftUI

/// What the card's buttons do.
struct BusinessReturnActions {
    let accept: @MainActor () -> Void
    let decline: @MainActor () -> Void
    let cameBack: @MainActor () -> Void
    let photo: @MainActor () async throws -> URL
}

@MainActor
struct BusinessOrderReturnCard: View {
    let sentBack: ShopOrderReturnDTO
    let isBusy: Bool
    let actions: BusinessReturnActions
    @State private var showsPhoto = false

    private var waitsForYes: Bool {
        sentBack.action(.accept) != nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let title = sentBack.title {
                Text(verbatim: title)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
            }
            if let line = sentBack.line { ink(line) }
            ForEach(Array(sentBack.items.enumerated()), id: \.offset) { _, item in
                row("\(item.quantity) \u{00D7} \(item.name)", item.goodsText)
            }
            if sentBack.state == "asked", let tax = sentBack.taxText { row("Its tax", tax) }
            if let words = sentBack.words, !words.isEmpty {
                ink("\u{201C}\(words)\u{201D}")
            }
            if sentBack.state == "asked", let refund = sentBack.refundText {
                row("If you say yes, you refund", refund, weight: .bold)
            }
            ForEach(sentBack.facts, id: \.self) { quiet($0) }
            if let words = sentBack.refundWords, !words.isEmpty {
                ink("You wrote: \u{201C}\(words)\u{201D}")
            }
            if let sent = sentBack.sent { ReturnParcel(sent: sent, identifier: "businessOrders.return.sent") }
            if sentBack.hasPhoto {
                BusinessStepLink(title: "Photo of what came back", identifier: "businessOrders.return.photo") { showsPhoto = true }
                    .sheet(isPresented: $showsPhoto) {
                        ReturnPhotoSheet(label: "Your photo of what came back", load: actions.photo)
                            .sheetLeavesScreenColumn()
                    }
            }
            if !acts.isEmpty { NeedsYouActs(acts: acts, fill: Theme.Color.businessSolid).padding(.top, Spacing.s1) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            acts.isEmpty ? Theme.Color.appSurfaceSunken : Theme.Color.warningBg,
            in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessOrders.return.\(sentBack.state)")
    }

    private var acts: [NeedsYouActLabel] {
        sentBack.actions.compactMap { action in
            let tap: (@MainActor () -> Void)? = switch action.known {
            case .accept?: actions.accept
            case .decline?: actions.decline
            case .cameBack?: actions.cameBack
            default: nil
            }
            guard let tap else { return nil }
            return NeedsYouActLabel(
                title: action.label,
                isMain: action.known != .decline,
                rests: isBusy,
                identifier: "businessOrders.return.\(action.kind)"
            ) { tap() }
        }
    }

    private func row(_ label: String, _ amount: String?, weight: Font.Weight = .regular) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(verbatim: label)
            Spacer(minLength: Spacing.s2)
            if let amount { Text(verbatim: amount).monospacedDigit().wholePrice() }
        }
        .scaledFont(15, weight: weight)
        .foregroundStyle(Theme.Color.appText)
        .accessibilityElement(children: .combine)
    }

    private func ink(_ words: String) -> some View {
        Text(verbatim: words)
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appText)
    }

    private func quiet(_ words: String) -> some View {
        Text(verbatim: words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }
}
