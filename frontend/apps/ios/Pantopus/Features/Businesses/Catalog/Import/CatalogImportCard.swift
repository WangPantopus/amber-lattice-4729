//
//  CatalogImportCard.swift
//  Pantopus
//
//  The way in to importing a catalog, and what shows while the server reads (Wave D).
//

import SwiftUI

/// The way in from the catalog: a card at the top of the list, and in place of an empty one.
@MainActor
struct CatalogImportCard: View {
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button { onOpen() } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.sparkles, size: 20, color: Theme.Color.business)
                    .frame(width: 44, height: 44)
                    .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Import your catalog in 60 seconds")
                        .scaledFont(15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("From your website, a photo of your menu, Square or Shopify, or a starter list.")
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 16, color: Theme.Color.business)
            }
            .padding(14)
            .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.business.opacity(0.35), lineWidth: 1)
            )
            .pointerCardHover()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("businessCatalog.import")
    }
}

/// While the server reads.
@MainActor
struct CatalogImportReading: View {
    let message: String

    var body: some View {
        VStack(spacing: Spacing.s4) {
            Spacer()
            ProgressView()
                .controlSize(.large)
                .tint(Theme.Color.business)
            Text(message)
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .contentTransition(.opacity)
                .accessibilityAddTraits(.updatesFrequently)
            Text("This takes up to a minute. You check everything before it goes live.")
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Spacer()
            Spacer()
        }
        .padding(Spacing.s8)
        .frame(maxWidth: .infinity)
        .animation(.default, value: message)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("catalogImport.reading")
    }
}
