//
//  HoldReceiptSheet.swift
//  Pantopus
//
//  "See permission and receipt" (`docs/product/deal-agent/13-spending-rules.md`, section 11): what the buyer allowed, in the words they
//  saw, what the seller had confirmed, and what happened, each with its time. Only the buyer can read it.
//

import SwiftUI

/// The way to it, wherever the buyer's own purchase stands. Nothing where no hold was placed by Pantopus.
struct HoldReceiptRow: View {
    let offer: ListingOfferDTO
    @State private var isOpen = false

    var body: some View {
        if let receipt = offer.receipt {
            HandoverRow(title: receipt.label, rests: false, identifier: "hold.receipt") { isOpen = true }
                .sheet(isPresented: $isOpen) { HoldReceiptSheet(offerId: offer.id) { isOpen = false } }
        }
    }
}

struct HoldReceiptSheet: View {
    private enum Stage {
        case reading, unread(String), ready(HoldReceipt)
    }

    let offerId: String
    let onClose: () -> Void
    @State private var stage = Stage.reading

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Permission and receipt", onClose: onClose)
            ScrollView {
                Group {
                    switch stage {
                    case .reading: DealSkeleton(rows: 5)
                    case let .unread(words): DealUnread(words: words) { await read() }.padding(.top, Spacing.s10)
                    case let .ready(receipt): content(receipt)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s1)
                .padding(.bottom, Spacing.s8)
            }
        }
        .background(Theme.Color.appBg)
        .task { await read() }
        .closesOnEscape(perform: onClose)
        .cardIdealHeight(760)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("hold.receipt.sheet")
    }

    private func read() async {
        stage = .reading
        do {
            stage = try await .ready(APIClient.shared.request(DealEndpoints.holdReceipt(offerId: offerId)))
        } catch {
            guard !Task.isCancelled else { return }
            stage = .unread(DealWords.reading(error))
        }
    }

    private func content(_ receipt: HoldReceipt) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let title = receipt.title { DealHeading(text: title) }
            DealRowGroup(rows: rows(receipt), identifier: "hold.receipt.rows")
            DealOverline(text: "What you allowed")
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(receipt.allowed.text)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                Text(proof(receipt.allowed).dotsStay)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .dealBox()
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("hold.receipt.allowed")
            if !receipt.confirmed.isEmpty {
                DealOverline(text: "What it had to be")
                DealMarkedList(lines: receipt.confirmed.map(\.label), isNo: false)
            }
            DealOverline(text: "What happened")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(receipt.happened.enumerated()), id: \.offset) { index, step in
                    if index > 0 { PlaceRowDivider() }
                    DealRow(label: step.text, value: step.when, identifier: "hold.receipt.step")
                }
            }
        }
    }

    /// "Allowed Tue at 2 PM · By your face · Visa ending in 4242".
    private func proof(_ allowed: HoldReceipt.Allowed) -> String {
        ["Allowed \(allowed.given)", allowed.verified, allowed.card].compactMap(\.self).joined(separator: " · ")
    }

    private func rows(_ receipt: HoldReceipt) -> [DealRowDTO] {
        var rows = [DealRowDTO(label: "Payment total", value: receipt.price)]
        if let parts = receipt.parts { rows.append(DealRowDTO(label: "Item + delivery", value: parts)) }
        rows.append(DealRowDTO(label: receipt.month.line, value: receipt.month.text))
        return rows
    }
}
