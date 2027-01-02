//
//  StorefrontSettingsRow.swift
//  Pantopus
//
//  "Ordering settings" in Business Mode's Catalog · Hours & booking (spec 3.2 tab 3): the sheet the Orders screen's
//  gear opens, which stays there too. The row shows once the settings are read, for whoever may see them; a tap reads
//  them again first, so the sheet never saves over what changed meanwhile.
//

import Observation
import SwiftUI

@MainActor
struct StorefrontSettingsRow: View {
    let businessId: String
    let onOpenPayments: @MainActor () -> Void
    @State private var store: OrderingSettingsStore
    @State private var isOpening = false
    @State private var showsSheet = false

    init(businessId: String, onOpenPayments: @escaping @MainActor () -> Void) {
        self.businessId = businessId
        self.onOpenPayments = onOpenPayments
        _store = State(initialValue: OrderingSettingsStore(businessId: businessId))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if store.settings != nil {
                BusinessHoursTabRow(
                    icon: .shoppingBag,
                    title: "Ordering settings",
                    identifier: "business.catalog.orderingSettings",
                    isBusy: isOpening
                ) { Task { await open() } }
            }
        }
        .task { await store.read() }
        .sheet(isPresented: $showsSheet) {
            if let settings = store.settings {
                StorefrontSettingsSheet(businessId: store.businessId, settings: settings, onOpenPayments: onOpenPayments) {
                    await store.save($0)
                }
                // A long editor: a page-sized sheet on an iPad, as from Orders' gear; phones keep their sheet.
                .presentationSizingPageOnIPad()
            }
        }
    }

    private func open() async {
        guard !isOpening else { return }
        isOpening = true
        await store.read()
        isOpening = false
        showsSheet = true
    }
}

/// The business's ordering settings, read and saved.
@Observable
@MainActor
final class OrderingSettingsStore {
    private(set) var settings: CommerceSettingsDTO?
    let businessId: String

    init(businessId: String) {
        self.businessId = businessId
    }

    func read() async {
        let answer: CommerceSettingsResponse? = try? await StorefrontAPI.send(StorefrontEndpoints.settings(businessId: businessId))
        if let answer { settings = answer.settings }
    }

    /// The sentence of a refusal, or nil when it was saved.
    func save(_ patch: CommerceSettingsPatch) async -> String? {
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

/// The ordering settings on their own, for a page that sends someone to them (a mail campaign's suggestion).
@MainActor
struct OrderingSettingsSheet: View {
    @State private var store: OrderingSettingsStore
    @State private var failed = false
    @Environment(\.dismiss) private var dismiss

    init(businessId: String) {
        _store = State(initialValue: OrderingSettingsStore(businessId: businessId))
    }

    var body: some View {
        Group {
            if let settings = store.settings {
                StorefrontSettingsSheet(businessId: store.businessId, settings: settings, onOpenPayments: nil) { await store.save($0) }
            } else {
                VStack(spacing: Spacing.s3) {
                    ContentDetailTopBar(title: "Ordering settings", onBack: { dismiss() }, backCloses: true, action: nil)
                    if failed {
                        ErrorState(
                            headline: "Couldn\u{2019}t load your ordering settings",
                            message: "Check your connection and try again."
                        ) {
                            await read()
                        }
                    } else {
                        ForEach(0..<4, id: \.self) { _ in Shimmer(height: 60, cornerRadius: Radii.lg) }
                            .padding(.horizontal, Spacing.s4)
                    }
                    Spacer()
                }
                .background(Theme.Color.appBg)
            }
        }
        .task { await read() }
    }

    private func read() async {
        failed = false
        await store.read()
        failed = store.settings == nil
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
