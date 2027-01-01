//
//  GoodsItemPanel.swift
//  Pantopus
//
//  What an item is, on its request page (Track A Sub-Wave 2C): its photos, its price or terms, its condition and
//  facts, and the lines only its owner reads. On a big screen the first photo is large, with the facts beside it
//  where the page is wide.
//

import SwiftUI

struct GoodsItemPanel: View {
    let dispatch: DispatchDTO
    let specs: GoodsItemSpecsDTO
    /// How wide it is on a big screen; nil on a phone.
    var room: CGFloat?

    /// From here the photos and the facts stand side by side.
    private static let besideWidth: CGFloat = 600

    private var goods: DispatchGoodsExtras? {
        dispatch.goods
    }

    var body: some View {
        DispatchPanel(identifier: "goods.item") {
            if let room, room >= Self.besideWidth, !specs.photos.isEmpty {
                HStack(alignment: .top, spacing: Spacing.s5) {
                    DispatchLeadPhotos(photos: specs.photos)
                        .frame(width: min(360, (room - Spacing.s5) / 2))
                    VStack(alignment: .leading, spacing: Spacing.s3) { facts }
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                if room != nil {
                    DispatchLeadPhotos(photos: specs.photos)
                } else if !specs.photos.isEmpty {
                    DispatchPhotoStrip(photos: specs.photos, size: 110)
                }
                facts
            }
        }
    }

    @ViewBuilder private var facts: some View {
        Text(specs.title ?? "An item")
            .scaledFont(17, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
        if let terms = goods?.item?.terms { termsRows(terms) }
        if let condition = specs.condition { QuoteAmountRow(
            label: "Condition",
            text: condition.replacingOccurrences(of: "_", with: " ").capitalized
        ) }
        if let words = specs.description, !words.isEmpty {
            Text(words).scaledFont(14).foregroundStyle(Theme.Color.appText).fixedSize(horizontal: false, vertical: true)
        }
        ForEach(Array(specs.facts.enumerated()), id: \.offset) { _, fact in QuoteAmountRow(label: fact.label, text: fact.value) }
        if dispatch.role == "requester", let floor = goods?.floorCents, !DispatchStatusLook.isClosed(dispatch.status ?? "") {
            DispatchNote(
                text: "Offers under \(BusinessMoneyFormat.money(floor)) are turned away quietly. Only you see this.",
                icon: .shieldCheck
            )
        }
        if let comps = specs.comps?.sentence, dispatch.role == "requester" { DispatchNote(text: comps, icon: .trendingUp) }
        if let distance = goods?.distanceLabel, dispatch.role != "requester" {
            QuoteAmountRow(label: "Where", text: [dispatch.areaLabel, distance].compactMap { $0 }.joined(separator: " \u{00B7} "))
        }
    }

    @ViewBuilder
    private func termsRows(_ terms: GoodsTermsDTO) -> some View {
        switch dispatch.routeMode {
        case "item_sale": if let ask = terms
            .askCents { QuoteAmountRow(label: "Price", text: BusinessMoneyFormat.money(ask), isTotal: true) }
        case "item_rent":
            if let day = terms.rentDayCents { QuoteAmountRow(label: "Per day", text: BusinessMoneyFormat.money(day), isTotal: true) }
            if let deposit = terms.depositCents, deposit > 0 { QuoteAmountRow(
                label: "Refundable deposit",
                text: BusinessMoneyFormat.money(deposit)
            ) }
        case "item_borrow": QuoteAmountRow(label: "To borrow", text: terms.maxDays.map { "up to \($0) days" } ?? "Free")
        default: QuoteAmountRow(label: "Free", text: "$0")
        }
    }
}
