//
//  MailSavingsView.swift
//  Pantopus
//
//  "Your savings": what this person saved with local offers this year, what is ready to use, where it came from, and what
//  their home gets. Theirs alone. Every amount and word is the server's (`GET /api/mailbox/v2/offers/savings`).
//

import Observation
import SwiftUI

/// The one row under the shelf: "You saved $86.40 this year". Not drawn until something was saved.
@MainActor
struct MailSavingsLine: View {
    let text: String
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button { onOpen() } label: {
            HStack(spacing: 10) {
                Icon(.tag, size: 16, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
                Text(text)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 14, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
            .pointerLift(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("localOffersShelf.savings")
    }
}

@Observable
@MainActor
final class MailSavingsViewModel {
    private(set) var page: SavingsPageDTO?
    private(set) var error: String?
    private let api: APIClient

    init(seed: SavingsPageDTO?, api: APIClient = .shared) {
        page = seed
        self.api = api
    }

    func load() async {
        do {
            let answer: SavingsResponse = try await api.request(MailOffersEndpoints.savings())
            page = answer.page
            error = nil
        } catch {
            guard !Task.isCancelled else { return }
            self.error = (error as? APIError)?.errorDescription ?? "Couldn't add up your savings just now."
        }
    }
}

@MainActor
struct MailSavingsView: View {
    @State private var viewModel: MailSavingsViewModel
    @State private var settingsHome: LocalOfferHome?
    /// The page's width: two columns where it holds them.
    @State private var pageWidth: CGFloat = 0
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// Opens one of the offers ready to use.
    private let onOpenOffer: @MainActor (String) -> Void

    init(seed: SavingsPageDTO?, onOpenOffer: @escaping @MainActor (String) -> Void) {
        _viewModel = State(initialValue: MailSavingsViewModel(seed: seed))
        self.onOpenOffer = onOpenOffer
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Your savings", onBack: { dismiss() }, action: nil)
            ScrollView {
                content
                    .padding(Spacing.s4)
                    .mailPadFormWidth(columnsWidth)
            }
            .refreshable { await Task { await viewModel.load() }.value }
            .wideColumnsScreen()
        }
        // Measured in every state, so the loaded page is laid out at its width from the start.
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { pageWidth = $0 }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        // An offer was used, or the household's settings changed.
        .onReceive(NotificationCenter.default.publisher(for: .localOffersChanged)) { _ in
            Task { await viewModel.load() }
        }
        .sheet(item: $settingsHome) { home in
            HomeOfferSettingsSheet(homeId: home.id, homes: home.homes)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailSavings")
    }

    /// A form's width in one column; wider in two.
    private var columnsWidth: CGFloat {
        WideLayout.splits(width: pageWidth, dynamicTypeSize: dynamicTypeSize) ? MailPadLayout.twoColumnsWidth : MailPadLayout.formWidth
    }

    @ViewBuilder private var content: some View {
        if let page = viewModel.page {
            if let error = viewModel.error { MailOffersNoteLine(icon: .clock, text: error).padding(.bottom, Spacing.s3) }
            WideColumns {
                VStack(spacing: Spacing.s3) {
                    if let year = page.year { yearCard(year) }
                    if let empty = page.empty { emptyCard(empty) }
                    if !page.ready.isEmpty { readyCard(page.ready) }
                }
                .placeColumn(.leading, order: 0)
                VStack(spacing: Spacing.s3) {
                    if !page.sources.isEmpty { rowsCard("Where it came from", page.sources, identifier: "sources") }
                    if !page.places.isEmpty { rowsCard("Your places", page.places, identifier: "places") }
                    if let get = page.get {
                        MailOffersCard(title: "What you get", identifier: "mailSavings.get") {
                            rows(get.rows)
                            GhostButton(title: get.button) { openSettings(get.homeId) }
                                .accessibilityIdentifier("mailSavings.settings")
                        }
                    }
                    if let off = page.off {
                        MailOffersCard(identifier: "mailSavings.off") {
                            headline(off.title)
                            MailQuietText(off.body)
                            GhostButton(title: off.button) { openSettings(off.homeId) }
                                .accessibilityIdentifier("mailSavings.turnOn")
                        }
                    }
                }
                .padding(.top, Spacing.s3)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
            }
        } else if let error = viewModel.error {
            ErrorState(headline: "Couldn\u{2019}t load your savings", message: error) { await viewModel.load() }
                .padding(.top, Spacing.s6)
        } else {
            VStack(spacing: Spacing.s3) {
                ForEach([132, 180, 110], id: \.self) { Shimmer(height: $0, cornerRadius: Radii.lg) }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Adding up your savings")
        }
    }

    // MARK: - Cards

    private func yearCard(_ year: SavingsPageDTO.Year) -> some View {
        MailOffersCard(title: year.label, identifier: "mailSavings.year") {
            Text(year.text)
                .scaledFont(24, weight: .bold)
                .foregroundStyle(year.good ? Theme.Color.success : Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("mailSavings.total")
            if !year.tiles.isEmpty { MailResultsTiles(tiles: year.tiles) }
        }
    }

    private func emptyCard(_ empty: SavingsPageDTO.Empty) -> some View {
        MailOffersCard(identifier: "mailSavings.empty") {
            headline(empty.title)
            MailQuietText(empty.body)
            if let button = empty.button {
                GhostButton(title: button) { dismiss() }
            }
        }
    }

    private func readyCard(_ ready: [SavingsPageDTO.Ready]) -> some View {
        MailOffersCard(title: "Kept for later", identifier: "mailSavings.ready") {
            VStack(spacing: Spacing.s0) {
                ForEach(ready) { item in
                    if item.id != ready.first?.id {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).accessibilityHidden(true)
                    }
                    Button { onOpenOffer(item.deliveryId) } label: { readyRow(item) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("mailSavings.ready.\(item.deliveryId)")
                }
            }
        }
    }

    private func readyRow(_ item: SavingsPageDTO.Ready) -> some View {
        HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title)
                    .scaledFont(14.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(item.business)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(item.endsText)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(item.soon ? Theme.Color.warning : Theme.Color.appTextSecondary)
                .multilineTextAlignment(.trailing)
            Icon(.chevronRight, size: 14, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
        }
        .padding(.vertical, Spacing.s2)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .mailRowHover()
        .accessibilityElement(children: .combine)
    }

    private func rowsCard(_ title: String, _ lines: [SavingsPageDTO.Row], identifier: String) -> some View {
        MailOffersCard(title: title, identifier: "mailSavings.\(identifier)") { rows(lines) }
    }

    private func rows(_ lines: [SavingsPageDTO.Row]) -> some View {
        ForEach(lines, id: \.label) { line in
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                Text(line.label)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(line.value)
                    .fontWeight(.semibold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.trailing)
            }
            .scaledFont(14)
            .accessibilityElement(children: .combine)
        }
    }

    private func headline(_ text: String) -> some View {
        Text(text)
            .scaledFont(18, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func openSettings(_ homeId: String) {
        settingsHome = LocalOfferHome(id: homeId, homes: [])
    }
}
