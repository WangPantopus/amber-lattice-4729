//
//  PosConnectionsPanel.swift
//  Pantopus
//
//  Square, Shopify and Stripe Products (Wave D): connect one, see when it was last in step, sync now, pick the
//  location, send orders to the till, or disconnect and keep the items.
//

import SwiftUI

@MainActor
struct PosConnectionsPanel: View {
    @Bindable var model: PosConnectionsModel
    /// Connecting, its settings and disconnecting take `catalog.manage`; without it the panel shows them and syncs.
    var canManage = true
    /// The room a page of its own gives it (Business Mode's Registers): there a first read that failed says so in the
    /// middle of a big screen. Nil in the import sheet, where it is one part of the page.
    var pageHeight: CGFloat?
    let onOpenPayments: (@MainActor () -> Void)?
    @State private var leaving: PosConnectionDTO?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // On a big screen what happened stands in the card it happened to.
            if !WideLayout.isBigScreen { note }
            switch model.state {
            case .loading, .loaded:
                cards
            case let .failed(message):
                if let pageHeight, WideLayout.isBigScreen {
                    couldNotRead(message, height: pageHeight)
                } else {
                    StorefrontNotice(icon: .wifiOff, text: message, tone: .error)
                    GhostButton(title: "Try again") { await model.load() }
                }
            case .notHere:
                StorefrontNotice(icon: .info, text: "Connecting a register isn't available yet.")
            }
        }
        .task { await model.load() }
        .modifier(RegisterPlaceQuestion(move: $model.placeMove) { move in
            Task { await model.choose(place: move.placeId, for: move.provider, seen: move.count) }
        })
        .accessibilityIdentifier("posSync")
    }

    /// One card a row on every iPhone, and in a wide import sheet, where it is one of two columns; two across where there
    /// is room (about 608 pt in the import sheet on an upright iPad and the open Duo). A page of its own has all three in a
    /// row on an iPad held sideways, and one each side of the open Duo's fold. While they are read, grey cards stand there.
    private var cards: some View {
        FoldClearGrid(
            phone: 1,
            minimum: 280,
            spacing: pageHeight != nil && WideLayout.isBigScreen ? WideLayout.gap : Spacing.s3,
            rowSpacing: Spacing.s3
        ) {
            if model.state == .loading {
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: WideLayout.isBigScreen ? 148 : 78, cornerRadius: Radii.lg) }
            } else {
                ForEach(model.providers) { provider in card(provider) }
                // After the last card: beside it where the row has a place left, under it elsewhere.
                Text(
                    "Prices and what's sold out follow your POS. Orders sent to it carry a first name and the order number, nothing else."
                )
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(WideLayout.isBigScreen ? 14 : Spacing.s0)
            }
        }
    }

    @ViewBuilder private var note: some View {
        if let note = model.note {
            StorefrontNotice(
                icon: note.isProblem ? .alertCircle : .checkCircle,
                text: note.text,
                tone: note.isProblem ? .error : .success
            )
            .accessibilityIdentifier("posSync.note")
        }
    }

    private func couldNotRead(_ message: String, height: CGFloat) -> some View {
        EmptyState(
            icon: .wifiOff,
            headline: "Couldn't load your registers",
            subcopy: message == PosConnectionsModel.unread ? "Check your connection and try again." : message,
            cta: EmptyState.CTA(title: "Try again") { await model.load() },
            tint: Theme.Color.businessBg,
            accent: Theme.Color.business
        )
        .centeredClearOfFold(minHeight: height)
        .accessibilityIdentifier("posSync.error")
    }

    /// Asked at the connection's own Disconnect.
    private func disconnectQuestion(_ place: DialogPlace) -> PosDisconnectQuestion {
        PosDisconnectQuestion(target: $leaving, place: place) { provider, keepsItems in
            Task { await model.disconnect(provider, keepsItems: keepsItems) }
        }
    }

    private func card(_ provider: PosConnectionDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(provider.label)
                        .scaledFont(15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(standing(provider))
                        .scaledFont(12.5)
                        .foregroundStyle(provider.needsReconnect || provider.lastSyncStatus == "error" ? Theme.Color.error : Theme.Color
                            .appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s2)
                if model.busy == provider.provider || provider.isSyncing { ProgressView().tint(Theme.Color.business) }
            }
            if provider.connected, !provider.needsReconnect {
                connected(provider)
            } else if provider.configured, canManage {
                offer(provider)
            } else if provider.configured {
                Text("An owner or an admin can connect it.")
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else if provider.unavailableReason == "payouts_not_ready", let onOpenPayments {
                GhostButton(title: "Set up payouts first") { onOpenPayments() }
            }
            if WideLayout.isBigScreen, model.noteAbout == provider.provider { note }
        }
        .padding(14)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .disabled(model.busy != nil)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("posSync.\(provider.provider.rawValue)")
    }

    private func standing(_ provider: PosConnectionDTO) -> String {
        if !provider.connected {
            switch provider.unavailableReason {
            case "payouts_not_ready": return "Ready once this business's payouts are set up."
            case nil where provider.configured: return about(provider.provider)
            default: return "Coming soon"
            }
        }
        if provider.needsReconnect { return "It stopped taking our sign-in. Connect again." }
        if provider.isSyncing { return "Bringing your items in\u{2026}" }
        if provider.lastSyncStatus == "error" { return provider.lastSyncError ?? "The last sync didn't finish." }
        let items = "\(provider.syncedItems) \(provider.syncedItems == 1 ? "item" : "items") in step"
        let when = StorefrontTime.date(provider.lastSyncedAt).map { "synced \($0.formatted(.relative(presentation: .named)))" }
        return [provider.merchantLabel, items, when].compactMap { $0 }.joined(separator: " \u{00B7} ")
    }

    private func about(_ provider: PosProvider) -> String {
        switch provider {
        case .square: "Items, prices and stock from your Square register."
        case .shopify: "Products, prices and stock from your Shopify store."
        case .stripeProducts: "The products you already have in Stripe. One tap, no sign-in."
        }
    }

    @ViewBuilder
    private func offer(_ provider: PosConnectionDTO) -> some View {
        if provider.needsShopDomain, !provider.connected {
            PantopusTextField(
                "Your shop's address",
                text: $model.shop,
                placeholder: "your-shop.myshopify.com",
                keyboardType: .URL,
                identifier: "posSync.shop"
            )
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        }
        PantopusButton(
            title: provider.needsReconnect ? "Connect again" : "Connect \(provider.label)",
            kind: .business,
            isLoading: model.busy == provider.provider,
            isEnabled: !provider.needsShopDomain || provider.connected || !model.shop.trimmingCharacters(in: .whitespaces).isEmpty
        ) {
            Keyboard.close()
            await model.connect(provider, shop: provider.needsShopDomain ? model.shop : nil)
        }
        .accessibilityIdentifier("posSync.connect.\(provider.provider.rawValue)")
    }

    @ViewBuilder
    private func connected(_ provider: PosConnectionDTO) -> some View {
        if provider.locations.count > 1, canManage {
            Menu {
                ForEach(provider.locations) { place in
                    Button(place.name) {
                        var body = PosSettingsBody()
                        body.locationId = place.id
                        Task { await model.set(body, on: provider) }
                    }
                }
            } label: {
                HStack(spacing: Spacing.s1) {
                    Text(provider.locations.first { $0.id == provider.locationId }?.name ?? "Pick a location")
                        .scaledFont(14, weight: .semibold)
                    Icon(.chevronDown, size: 13, color: Theme.Color.business)
                }
                .foregroundStyle(Theme.Color.business)
                .pointerHighlight(outset: 6)
                .hitArea(horizontal: 6, vertical: 12)
            }
            .accessibilityIdentifier("posSync.location")
        }
        if let place = provider.place {
            RegisterPlacePicker(place: place, canManage: canManage) { id in
                Task { await model.choose(place: id, for: provider) }
            }
        }
        if provider.canPushOrders, canManage {
            Toggle(isOn: Binding(
                get: { provider.pushesOrders },
                set: { on in
                    var body = PosSettingsBody()
                    body.pushesOrders = on
                    Task { await model.set(body, on: provider) }
                }
            )) {
                Text("Send accepted orders to \(provider.label)")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .tint(Theme.Color.business)
            .accessibilityIdentifier("posSync.push")
        }
        HStack(spacing: Spacing.s4) {
            Button { Task { await model.sync(provider) } } label: {
                Text("Sync now").pointerHighlight(outset: Spacing.s2)
            }
            .foregroundStyle(Theme.Color.business)
            .accessibilityIdentifier("posSync.sync")
            if canManage {
                Button { leaving = provider } label: { Text("Disconnect").pointerHighlight(outset: Spacing.s2) }
                    .foregroundStyle(Theme.Color.error)
                    .accessibilityIdentifier("posSync.disconnect")
                    .dialogsOpenHere { $0.modifier(disconnectQuestion(.button(provider.id))) }
            }
        }
        .scaledFont(14, weight: .semibold)
        .frame(minHeight: 44)
    }
}

/// What disconnecting a POS asks first: whether its items stay.
private struct PosDisconnectQuestion: ViewModifier {
    /// The one being asked about; nil once answered.
    @Binding var target: PosConnectionDTO?
    let place: DialogPlace
    let onDisconnect: @MainActor (_ provider: PosConnectionDTO, _ keepsItems: Bool) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Disconnect \(target?.label ?? "")?",
            isPresented: place.isPresented($target),
            titleVisibility: .visible,
            presenting: target
        ) { provider in
            Button("Disconnect, keep the items") { onDisconnect(provider, true) }
            Button("Disconnect and remove the items", role: .destructive) { onDisconnect(provider, false) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Kept items stay on your page, for you to edit here.")
        }
    }
}
