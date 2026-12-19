//
//  StorefrontCheckoutSheet.swift
//  Pantopus
//
//  "Your bag" (Wave D): where and when to pick up, the items, a coupon, how to pay, a tip, the server's lines and the
//  one button. Once the order is in, the same sheet shows it (`OrderTrackerView`). `StorefrontCheckoutModel` does the
//  work.
//

import SwiftUI

/// What opens the bag of a business.
struct StorefrontCheckoutTarget: Identifiable, Hashable {
    let businessId: String
    let businessName: String
    var places: [Storefront.Place] = []
    var takesCards = true

    var id: String {
        businessId
    }
}

extension StorefrontCheckoutTarget {
    /// The bag at the business whose page this is; nil while it takes no orders.
    init?(_ page: BusinessProfileContent) {
        guard let storefront = page.storefront else { return nil }
        self.init(
            businessId: page.businessId,
            businessName: page.header.displayName,
            places: storefront.places,
            takesCards: storefront.commerce.prepaidAvailable
        )
    }
}

@MainActor
struct StorefrontCheckoutSheet: View {
    @State var model: StorefrontCheckoutModel
    @State private var note = ""
    @State var typesCode = false
    @State var code = ""
    @State var typesTip = false
    @State var tipText = ""
    @State var verifying: Verifying?
    @Environment(\.dismiss) private var dismiss
    private let onClose: (@MainActor () -> Void)?

    /// What paying at pickup asks for, each on the app's own screen for it.
    enum Verifying: String, Identifiable {
        case account, phone

        var id: String {
            rawValue
        }
    }

    init(target: StorefrontCheckoutTarget, onClose: (@MainActor () -> Void)? = nil) {
        _model = State(initialValue: StorefrontCheckoutModel(
            businessId: target.businessId,
            businessName: target.businessName,
            places: target.places,
            startsWith: target.takesCards ? .prepaid : .payAtPickup
        ))
        self.onClose = onClose
    }

    var body: some View {
        Group {
            if let order = model.placed {
                OrderTrackerView(orderId: order.id, seed: order, justPlaced: true, onBack: close)
            } else {
                form
            }
        }
        .interactiveDismissDisabled(model.isPlacing)
        .presentationDragIndicator(.visible)
        .dismissesKeyboardOnTapOutside()
    }

    private func close() {
        if let onClose { onClose() } else { dismiss() }
    }

    private var form: some View {
        NavigationStack {
            Group {
                if let bag = model.bag {
                    ScrollView {
                        VStack(alignment: .leading, spacing: Spacing.s4) {
                            pickup(bag)
                            lines(bag)
                            coupon(bag)
                            payment
                            if model.mode == .prepaid { tips }
                            messages
                            summary
                        }
                        .padding(Spacing.s4)
                        .frame(maxWidth: 640)
                        .frame(maxWidth: .infinity)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
                } else {
                    EmptyState(
                        icon: .shoppingBag,
                        headline: "Your bag is empty",
                        subcopy: "Add something from \(model.businessName) and it shows up here.",
                        cta: EmptyState.CTA(title: "Back to the menu") { close() },
                        tint: Theme.Color.businessBg,
                        accent: Theme.Color.business
                    )
                    .frame(maxHeight: .infinity)
                    .accessibilityIdentifier("checkout.empty")
                }
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Your bag")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { close() }
                        .disabled(model.isPlacing)
                        .accessibilityIdentifier("checkout.close")
                }
            }
        }
        .task {
            note = model.bag?.note ?? ""
            await model.open()
        }
        .sheet(item: $verifying, onDismiss: { Task { await model.retryPricing() } }, content: { what in
            switch what {
            case .account: verification
            case .phone: EditProfileView()
            }
        })
        .accessibilityIdentifier("checkout")
    }

    /// Settings' own verification screen: the email to confirm, the address to prove.
    private var verification: some View {
        NavigationStack {
            VerificationCenterView(viewModel: VerificationCenterViewModel {
                verifying = nil
                close()
                DeepLinkRouter.shared.handle(path: "/place")
            }) { verifying = nil }
        }
    }
}

// MARK: - Pickup and items

extension StorefrontCheckoutSheet {
    func card(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3, content: content)
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    func title(_ text: String) -> some View {
        Text(text)
            .scaledFont(14, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }

    func pickup(_ bag: StorefrontBag) -> some View {
        card {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(.store, size: 18, color: Theme.Color.business)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Pick up at \(model.businessName)")
                        .scaledFont(15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    if let address = place(bag)?.address {
                        Text(address)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    if let preview = model.preview {
                        let ready = preview.estimatedPrepMinutes.map { "Ready in about \($0) min" }
                        Text([preview.storeOpenNow ? "Open now" : nil, ready].compactMap { $0 }.joined(separator: " \u{00B7} "))
                            .scaledFont(13, weight: .semibold)
                            .foregroundStyle(Theme.Color.success)
                    }
                    if let words = model.preview?.pickupInstructions, !words.isEmpty {
                        Text(words)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            if model.places.count > 1 {
                Menu {
                    ForEach(model.places) { place in
                        Button(place.name) { model.setPlace(place.id) }
                    }
                } label: {
                    HStack(spacing: Spacing.s1) {
                        Text("Change where")
                            .scaledFont(13, weight: .semibold)
                        Icon(.chevronDown, size: 13, color: Theme.Color.business)
                    }
                    .foregroundStyle(Theme.Color.business)
                    .hitArea(horizontal: 6, vertical: 12)
                }
                .accessibilityIdentifier("checkout.place")
            }
        }
    }

    func place(_ bag: StorefrontBag) -> Storefront.Place? {
        model.places.first { $0.id == bag.locationId } ?? model.places.first
    }

    func lines(_ bag: StorefrontBag) -> some View {
        card {
            ForEach(bag.lines) { line in
                lineRow(line)
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            }
            PantopusTextField(
                "A note for your order (optional)",
                text: $note,
                placeholder: "Will be there in 15 min",
                identifier: "checkout.note"
            )
            .onChange(of: note) { _, new in
                if new.count > 300 { note = String(new.prefix(300)) }
                model.setNote(note)
            }
        }
    }

    func lineRow(_ line: StorefrontBagLine) -> some View {
        let left = model.problem?.short[line.itemId]
        return HStack(alignment: .center, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(line.name)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let made = [line.optionsText, line.note].compactMap({ $0 }).nilIfEmpty {
                    Text(made.joined(separator: " \u{00B7} "))
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let left {
                    Text(left > 0 ? "Only \(left) left" : "Sold out")
                        .scaledFont(12.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                } else if let price = priced(line) {
                    Text(price)
                        .scaledFont(13, weight: .semibold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            Spacer(minLength: Spacing.s2)
            StorefrontQuantity(quantity: line.quantity, name: line.name) { model.setQuantity($0, of: line) }
                .disabled(model.isPlacing)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("checkout.line")
    }

    /// The server's price for this line; nothing while it hasn't priced it.
    func priced(_ line: StorefrontBagLine) -> String? {
        let made = Set(line.options.map(\.id))
        return model.preview?.items.first {
            $0.catalogItemId == line.itemId && $0.quantity == line.quantity && Set($0.modifiers.map(\.optionId)) == made
        }?.lineTotalText
    }
}

private extension Array {
    var nilIfEmpty: Self? {
        isEmpty ? nil : self
    }
}
