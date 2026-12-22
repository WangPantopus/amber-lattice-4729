//
//  KnownBusinessesView.swift
//  Pantopus
//
//  Board U1 — "Businesses that know me": each business that keeps a record
//  of you (since when, how many times you paid) with "Hide me", a hidden one
//  greyed out with when you hid, and the confirmation sheet that says what
//  hiding does before it does it.
//

import SwiftUI

public struct KnownBusinessesView: View {
    @State private var viewModel: KnownBusinessesViewModel
    private let onBack: @MainActor () -> Void

    public init(onBack: @escaping @MainActor () -> Void) {
        _viewModel = State(initialValue: KnownBusinessesViewModel())
        self.onBack = onBack
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            SettingsTopBar(title: "Businesses that know me", onBack: onBack)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    content
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s10)
            }
            // Its own task: the iOS 18 SDK cancels a refresh task on redraw (PR 4536).
            .refreshable { await Task { await viewModel.refresh() }.value }
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("knownBusinesses.screen")
        .task { await viewModel.load() }
        .sheet(item: $viewModel.hideTarget) { business in
            HideFromBusinessSheet(
                business: business,
                isHiding: viewModel.isHiding,
                errorMessage: viewModel.hideError,
                onConfirm: { await viewModel.confirmHide() },
                onCancel: { viewModel.cancelHide() }
            )
            .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
            .interactiveDismissDisabled(viewModel.isHiding)
        }
        .overlay(alignment: .bottom) {
            if let toast = viewModel.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s10)
                    .transition(.opacity)
                    .accessibilityIdentifier("knownBusinesses.toast")
                    .dismissToast(after: toast, minimum: 3) { viewModel.toast = nil }
            }
        }
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s3) {
                Shimmer(height: 60, cornerRadius: Radii.md)
                if WideLayout.isBigScreen {
                    // The loaded page's cards and columns, so nothing moves when they arrive.
                    WideColumns {
                        ForEach(0..<4, id: \.self) { index in
                            Shimmer(height: 72, cornerRadius: Radii.lg)
                                .padding(.bottom, Spacing.s3)
                                .placeColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
                        }
                    }
                    .wideColumnsScreen()
                } else {
                    Shimmer(height: 220, cornerRadius: Radii.lg)
                }
            }
        case .unavailable:
            EmptyState(
                icon: .store,
                headline: "Not available yet",
                subcopy: "This list isn't on for your account yet.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load the businesses",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.load() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
        case let .loaded(businesses):
            Text(viewModel.note ?? "These businesses keep a record of you because you paid, booked or joined "
                + "something with them.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("knownBusinesses.note")
            if businesses.isEmpty {
                Text("No business keeps a record of you yet.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("knownBusinesses.empty")
            } else {
                list(businesses)
            }
        }
    }

    private func list(_ businesses: [KnownBusinessDTO]) -> some View {
        Group {
            if WideLayout.isBigScreen {
                // A card for each, two side by side where they fit.
                WideColumns {
                    ForEach(Array(businesses.enumerated()), id: \.element.id) { index, business in
                        card { row(business) }
                            .padding(.bottom, Spacing.s3)
                            .placeColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
                    }
                }
                // On an iPad window that holds two columns the cards take the window's whole width.
                .wideColumnsScreen()
            } else {
                card {
                    ForEach(Array(businesses.enumerated()), id: \.element.id) { index, business in
                        if index > 0 {
                            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
                        }
                        row(business)
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("knownBusinesses.list")
    }

    private func card(@ViewBuilder rows: () -> some View) -> some View {
        VStack(spacing: Spacing.s0) { rows() }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
    }

    private func row(_ business: KnownBusinessDTO) -> some View {
        let hidden = business.hiddenAt != nil
        return HStack(spacing: Spacing.s3) {
            KnownBusinessLogo(logoURL: business.logoUrl)
                .opacity(hidden ? 0.5 : 1)
            VStack(alignment: .leading, spacing: 2) {
                Text(business.businessName)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(hidden ? Theme.Color.appTextSecondary : Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(hidden ? Self.hiddenLine(business.hiddenAt) : Self.sinceLine(business))
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: Spacing.s2)
            if hidden {
                StatusChip("Hidden", variant: .neutral)
                    .accessibilityIdentifier("knownBusinesses.hidden.\(business.businessUserId)")
            } else {
                Button { viewModel.askToHide(business) } label: {
                    Text("Hide me")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, Spacing.s2)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                                .stroke(Theme.Color.appBorderStrong, lineWidth: 1)
                        )
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.md)
                .accessibilityLabel("Hide me from \(business.businessName)")
                .accessibilityIdentifier("knownBusinesses.hide.\(business.businessUserId)")
            }
        }
        .padding(Spacing.s4)
        .accessibilityElement(children: .contain)
    }

    static func sinceLine(_ business: KnownBusinessDTO) -> String {
        [
            BusinessMoneyFormat.shortMonth(business.firstMet).map { "Since \($0)" },
            business.paidCount > 0 ? "\(business.paidCount) paid" : nil
        ].compactMap { $0 }.joined(separator: " · ")
    }

    static func hiddenLine(_ hiddenAt: String?) -> String {
        guard let day = hiddenDay(hiddenAt) else { return "Hidden. It no longer sees you." }
        return "Hidden on \(day). It no longer sees you."
    }

    private static func hiddenDay(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = iso.date(from: raw)
        if date == nil {
            iso.formatOptions = [.withInternetDateTime]
            date = iso.date(from: raw)
        }
        return date?.formatted(.dateTime.month(.abbreviated).day())
    }
}

/// The business's logo, or the violet store tile the board draws.
@MainActor
struct KnownBusinessLogo: View {
    let logoURL: String?
    var side: CGFloat = 52

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .fill(Theme.Color.businessBg)
            if let url = logoURL.flatMap(URL.init(string:)) {
                CachedAsyncImage(url: url) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Icon(.store, size: side * 0.42, strokeWidth: 2, color: Theme.Color.business)
                }
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            } else {
                Icon(.store, size: side * 0.42, strokeWidth: 2, color: Theme.Color.business)
            }
        }
        .frame(width: side, height: side)
        .accessibilityHidden(true)
    }
}

/// "Hide me from this business": what changes, what stays, then the choice.
@MainActor
struct HideFromBusinessSheet: View {
    let business: KnownBusinessDTO
    let isHiding: Bool
    let errorMessage: String?
    let onConfirm: @MainActor () async -> Void
    let onCancel: @MainActor () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                HStack(spacing: Spacing.s3) {
                    KnownBusinessLogo(logoURL: business.logoUrl, side: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(business.businessName)
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        Text(knowsYouLine)
                            .font(.system(size: 15))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                point(.check, "You leave its customer list. It can't see what you bought any more.")
                point(.check, "Your receipts and your messages with it stay where they are.")
                point(
                    .info,
                    "Pantopus keeps a private note that you two have met, so the business is never charged twice "
                        + "for finding you."
                )
                if let errorMessage {
                    Text(errorMessage)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityIdentifier("hideBusiness.error")
                }
                PrimaryButton(title: "Hide me from this business", isLoading: isHiding) { await onConfirm() }
                    .accessibilityIdentifier("hideBusiness.confirm")
                Button { onCancel() } label: {
                    Text("Not now")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.md)
                .disabled(isHiding)
                .accessibilityIdentifier("hideBusiness.cancel")
            }
            .padding(Spacing.s5)
        }
        .background(Theme.Color.appSurface)
        .closesOnEscape("Not now", enabled: !isHiding, perform: onCancel)
        .accessibilityIdentifier("hideBusiness.sheet")
    }

    private var knowsYouLine: String {
        [
            business.knowsYouAs.map { "Knows you as \($0)" },
            BusinessMoneyFormat.shortMonth(business.firstMet).map { "since \($0)" }
        ].compactMap { $0 }.joined(separator: " · ")
    }

    private func point(_ icon: PantopusIcon, _ text: String) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(icon, size: 16, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                .padding(.top, 2)
            Text(text)
                .font(.system(size: 15))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}
