//
//  StorefrontSettingsRow.swift
//  Pantopus
//
//  "Ordering settings" in Business Mode's Catalog · Hours & booking (spec 3.2 tab 3): the sheet the Orders screen's
//  gear opens, which stays there too. The row shows once the settings are read, for whoever may see them; a tap reads
//  them again first, so the sheet never saves over what changed meanwhile.
//

import SwiftUI

@MainActor
struct StorefrontSettingsRow: View {
    let businessId: String
    let onOpenPayments: @MainActor () -> Void
    @State private var settings: CommerceSettingsDTO?
    @State private var isOpening = false
    @State private var showsSheet = false

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if settings != nil {
                BusinessHoursTabRow(
                    icon: .shoppingBag,
                    title: "Ordering settings",
                    identifier: "business.catalog.orderingSettings",
                    isBusy: isOpening
                ) { Task { await open() } }
            }
        }
        .task { await read() }
        .sheet(isPresented: $showsSheet) {
            if let settings {
                StorefrontSettingsSheet(settings: settings, onOpenPayments: onOpenPayments) { await save($0) }
                    // A long editor: a page-sized sheet on an iPad, as from Orders' gear; phones keep their sheet.
                    .presentationSizingPageOnIPad()
            }
        }
    }

    private func open() async {
        guard !isOpening else { return }
        isOpening = true
        await read()
        isOpening = false
        showsSheet = true
    }

    private func read() async {
        let answer: CommerceSettingsResponse? = try? await StorefrontAPI.send(StorefrontEndpoints.settings(businessId: businessId))
        if let answer { settings = answer.settings }
    }

    /// The sentence of a refusal, or nil when it was saved.
    private func save(_ patch: CommerceSettingsPatch) async -> String? {
        do {
            let answer: CommerceSettingsResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.updateSettings(businessId: businessId, patch: patch)
            )
            settings = answer.settings
            NotificationCenter.default.post(name: .businessOrderingChanged, object: businessId)
            return nil
        } catch let failure as StorefrontFailure {
            return BusinessOrdersViewModel.words(for: failure, or: "Couldn't save that. Try again.")
        } catch {
            return "Couldn't save that. Try again."
        }
    }
}

/// A row over the hours in Catalog · Hours & booking: "Booking setup", "Ordering settings".
struct BusinessHoursTabRow: View {
    let icon: PantopusIcon
    let title: String
    let identifier: String
    var isBusy = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 18, color: Theme.Color.business)
                Text(title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                if isBusy {
                    ProgressView().controlSize(.small)
                } else {
                    Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                }
            }
            .padding(Spacing.s3)
            .frame(minHeight: 44)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .accessibilityIdentifier(identifier)
    }
}
