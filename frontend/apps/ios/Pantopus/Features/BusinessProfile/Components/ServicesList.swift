//
//  ServicesList.swift
//  Pantopus
//
//  A10.6 — the Services card: priced rows with a business-tinted glyph
//  tile, name + meta, and a right-aligned price + unit.
//
//  Design reference: `docs/designs/A10/business-frames.jsx` (Services).
//

import SwiftUI

@MainActor
struct ServicesList: View {
    /// How many a page shows before "See all".
    static let shownFirst = 5
    @Environment(\.savedProducts) private var savedProducts
    @Environment(\.serviceWayOpener) private var wayOpener

    let services: [BusinessServiceRow]
    /// "Ask for a quote" on a service; nil where nothing can be asked (the owner's preview).
    var onAskQuote: (@MainActor (BusinessServiceRow) -> Void)?
    /// "Book" on a service a time can be picked for online.
    var onBook: (@MainActor (BusinessServiceBooking) -> Void)?
    /// The one a link or Saved asked for.
    var marked: String?

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(Array(services.enumerated()), id: \.element.id) { index, service in
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    HStack(spacing: Spacing.s0) {
                        row(service)
                        SaveProductButton(id: service.id, name: service.name)
                            .padding(.trailing, savedProducts == nil ? Spacing.s0 : Spacing.s2)
                    }
                    if !service.ways.isEmpty {
                        ServiceWaysList(service: service.name, ways: service.ways) { wayOpener?.open(service, $0) }
                            .padding(.leading, 14 + 34 + Spacing.s3)
                            .padding(.trailing, 14)
                            .padding(.bottom, Spacing.s2)
                    } else if let booking = service.booking, let onBook {
                        book(service, booking, onBook)
                    } else if service.asksQuote, let onAskQuote {
                        askQuote(service, onAskQuote)
                    }
                }
                .markedOnPage(marked == service.id)
                if index != services.count - 1 {
                    Rectangle()
                        .fill(Theme.Color.appBorderSubtle)
                        .frame(height: 1)
                        .padding(.horizontal, 14)
                }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessProfile.services")
    }

    private func book(
        _ service: BusinessServiceRow,
        _ booking: BusinessServiceBooking,
        _ book: @escaping @MainActor (BusinessServiceBooking) -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let pay = booking.payText {
                Text(pay)
                    .scaledFont(11)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Button { book(booking) } label: {
                Text("Book")
                    .scaledFont(12.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 32)
                    .background(Theme.Color.businessSolid, in: Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
                    .hitArea(vertical: 6)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Book \(service.name)")
            .accessibilityIdentifier("businessProfile.service.book")
        }
        .padding(.leading, 14 + 34 + Spacing.s3)
        .padding(.bottom, Spacing.s3)
    }

    /// Under the service's words, in line with them.
    private func askQuote(_ service: BusinessServiceRow, _ ask: @escaping @MainActor (BusinessServiceRow) -> Void) -> some View {
        Button { ask(service) } label: {
            Text("Ask for a quote")
                .scaledFont(12.5, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 32)
                .background(Theme.Color.businessBg, in: Capsule())
                .pointerHighlight(cornerRadius: Radii.pill)
                .hitArea(vertical: 6)
        }
        .buttonStyle(.plain)
        .padding(.leading, 14 + 34 + Spacing.s3)
        .padding(.bottom, Spacing.s3)
        .accessibilityLabel("Ask for a quote for \(service.name)")
        .accessibilityIdentifier("businessProfile.service.askQuote")
    }

    private func row(_ service: BusinessServiceRow) -> some View {
        HStack(spacing: Spacing.s3) {
            if let photo = service.imageURL.flatMap(URL.init(string:)) {
                StorefrontItemPicture(url: photo, size: 44)
            } else {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.businessBg)
                        .frame(width: 34, height: 34)
                    Icon(service.icon, size: 16, strokeWidth: 2, color: Theme.Color.business)
                }
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(service.name)
                    .font(.system(size: 13, weight: .semibold))
                    .tracking(-0.1)
                    .foregroundStyle(Theme.Color.appText)
                if let detail = service.detail, !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            Spacer(minLength: Spacing.s2)
            VStack(alignment: .trailing, spacing: 0) {
                Text(service.priceLabel)
                    .font(.system(size: 13, weight: .bold))
                    .tracking(-0.2)
                    .foregroundStyle(Theme.Color.appText)
                if let unit = service.unit, !unit.isEmpty {
                    Text(unit)
                        .font(.system(size: 10))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(service.name), \(service.priceLabel)")
    }
}

#Preview("ServicesList") {
    ServicesList(services: [
        BusinessServiceRow(
            id: "std",
            name: "Standard clean",
            detail: "2 hr · 2-person team",
            priceLabel: "from $90",
            unit: "per visit",
            icon: .droplets
        ),
        BusinessServiceRow(
            id: "deep",
            name: "Deep clean",
            detail: "4 hr · baseboards, inside oven",
            priceLabel: "from $180",
            unit: "per visit",
            icon: .sparkles
        )
    ])
    .padding(Spacing.s4)
    .background(Theme.Color.appBg)
}
