//
//  CatalogItemPlacesField.swift
//  Pantopus
//
//  "Sold at", in the item editor of a business with several locations: every one of them, or only the ones switched on.
//

import SwiftUI

@MainActor
struct CatalogItemPlacesField: View {
    let places: [Storefront.Place]
    /// Something people buy is sold somewhere; a service is offered there.
    let isBought: Bool
    /// Nil is every location.
    @Binding var soldAt: [String]?

    var body: some View {
        FormFieldGroup(isBought ? "Sold at" : "Offered at") {
            row(
                "Every location",
                detail: "Also at any you open later.",
                isOn: Binding(get: { soldAt == nil }, set: { soldAt = $0 ? nil : [] }),
                identifier: "businessCatalog.editor.everywhere"
            )
            if let soldAt {
                ForEach(places) { place in
                    row(place.name, detail: place.address, isOn: sells(place), identifier: "businessCatalog.editor.place.\(place.id)")
                }
                if soldAt.isEmpty {
                    Text("Choose the locations that have it.")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.error)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }

    private func sells(_ place: Storefront.Place) -> Binding<Bool> {
        Binding(
            get: { soldAt?.contains(place.id) ?? true },
            set: { on in
                let next = places.map(\.id).filter { $0 == place.id ? on : soldAt?.contains($0) ?? true }
                // Every one switched on is every location, the ones opened later too.
                soldAt = next.count == places.count ? nil : next
            }
        )
    }

    private func row(_ title: String, detail: String?, isOn: Binding<Bool>, identifier: String) -> some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if let detail {
                    Text(detail)
                        .scaledFont(11)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            Toggle("", isOn: isOn)
                .labelsHidden()
                .tint(Theme.Color.business)
                .accessibilityLabel(title)
                .accessibilityIdentifier(identifier)
        }
    }
}
