//
//  HomeOfferSettingsSheet.swift
//  Pantopus
//
//  "Household offer settings" (Wave E): the Home's own switch for local
//  offers, how many a week, and the businesses it stopped. They are the
//  household's (`HomeMailPreferences`): anyone at home who may read its mail
//  sees them, and the Home's owner or an admin changes them. Turning offers
//  off, or stopping a business, takes the unopened pieces away at once.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class HomeOfferSettingsViewModel {
    enum State: Equatable {
        case loading
        case loaded
        case error(message: String)
    }

    private(set) var state: State = .loading
    private(set) var canEdit = false
    private(set) var blocked: [HomeMailPreferencesDTO.Blocked] = []
    private(set) var isSaving = false
    private(set) var message: String?
    var allowOffers = true
    /// The slider's value; saved when the person lets go.
    var maxPerWeek: Double = 5

    private let homeId: String
    private let api: APIClient

    init(homeId: String, api: APIClient = .shared) {
        self.homeId = homeId
        self.api = api
    }

    func load() async {
        state = .loading
        do {
            let answer: HomeMailPreferencesResponse = try await api.request(MailOffersEndpoints.homePreferences(homeId: homeId))
            apply(answer)
            state = .loaded
        } catch {
            state = .error(message: (error as? APIError)?.errorDescription ?? "Couldn't load these settings.")
        }
    }

    private func apply(_ answer: HomeMailPreferencesResponse) {
        canEdit = answer.canEdit
        allowOffers = answer.preferences.allowLocalOffers
        maxPerWeek = Double(min(max(answer.preferences.maxOffersPerWeek, 0), 10))
        blocked = answer.preferences.blockedBusinesses
    }

    func setAllowOffers(_ allow: Bool) async {
        await save(HomeMailPreferencesPatch(allowLocalOffers: allow))
    }

    func saveMaxPerWeek() async {
        await save(HomeMailPreferencesPatch(maxOffersPerWeek: Int(maxPerWeek.rounded())))
    }

    func unblock(_ business: HomeMailPreferencesDTO.Blocked) async {
        await save(HomeMailPreferencesPatch(blockedBusinessIds: blocked.map(\.id).filter { $0 != business.id }))
    }

    private func save(_ changes: HomeMailPreferencesPatch) async {
        guard canEdit, !isSaving else { return }
        isSaving = true
        defer { isSaving = false }
        do {
            let answer: HomeMailPreferencesResponse = try await api.request(
                MailOffersEndpoints.updateHomePreferences(homeId: homeId, changes: changes)
            )
            apply(answer)
            message = nil
            NotificationCenter.default.post(name: .localOffersChanged, object: nil)
        } catch {
            message = LocalOfferDetailViewModel.sentence(for: error, fallback: "Couldn't save that. Try again.")
            // Back to what the server has.
            let current: HomeMailPreferencesResponse? = try? await api.request(MailOffersEndpoints.homePreferences(homeId: homeId))
            if let current { apply(current) }
        }
    }
}

@MainActor
struct HomeOfferSettingsSheet: View {
    @State private var viewModel: HomeOfferSettingsViewModel
    @Environment(\.dismiss) private var dismiss

    init(homeId: String) {
        _viewModel = State(initialValue: HomeOfferSettingsViewModel(homeId: homeId))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    switch viewModel.state {
                    case .loading:
                        Shimmer(height: 64, cornerRadius: Radii.lg)
                        Shimmer(height: 96, cornerRadius: Radii.lg)
                    case let .error(message):
                        ErrorState(headline: "Couldn't load these settings", message: message) { await viewModel.load() }
                    case .loaded:
                        loaded
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Household offer settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("homeOfferSettings.done")
                }
            }
        }
        .task { await viewModel.load() }
        .presentationDetents([.medium, .large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeOfferSettings")
    }

    @ViewBuilder private var loaded: some View {
        if !viewModel.canEdit {
            Text("Only this home's owner or an admin can change these.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("homeOfferSettings.readOnly")
        }
        card {
            Toggle(isOn: Binding(
                get: { viewModel.allowOffers },
                set: { allow in
                    viewModel.allowOffers = allow
                    Task { await viewModel.setAllowOffers(allow) }
                }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Allow local offers")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("Offers from verified businesses nearby, for everyone at this home.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .tint(Theme.Color.primarySolid)
            .disabled(!viewModel.canEdit || viewModel.isSaving)
            .accessibilityIdentifier("homeOfferSettings.allow")
        }
        card {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack {
                    Text("Max offers per week")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Spacer()
                    Text("\(Int(viewModel.maxPerWeek.rounded())) / week")
                        .font(.system(size: 15, weight: .bold))
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.primaryInk)
                        .accessibilityIdentifier("homeOfferSettings.maxValue")
                }
                Slider(value: $viewModel.maxPerWeek, in: 0...10, step: 1) { editing in
                    if !editing { Task { await viewModel.saveMaxPerWeek() } }
                }
                .tint(Theme.Color.primarySolid)
                .disabled(!viewModel.canEdit || !viewModel.allowOffers)
                .accessibilityLabel("Max offers per week")
                .accessibilityValue("\(Int(viewModel.maxPerWeek.rounded())) a week")
                .accessibilityIdentifier("homeOfferSettings.max")
            }
        }
        if let message = viewModel.message {
            Text(message)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.error)
                .accessibilityIdentifier("homeOfferSettings.message")
        }
        if !viewModel.blocked.isEmpty {
            Text("STOPPED BUSINESSES")
                .font(.system(size: 10.5, weight: .bold))
                .tracking(0.6)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.top, Spacing.s1)
            card {
                VStack(spacing: Spacing.s0) {
                    ForEach(viewModel.blocked) { business in
                        HStack {
                            Text(business.name)
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(Theme.Color.appText)
                            Spacer()
                            if viewModel.canEdit {
                                Button("Allow again") { Task { await viewModel.unblock(business) } }
                                    .font(.system(size: 13, weight: .semibold))
                                    .frame(minHeight: 44)
                                    .disabled(viewModel.isSaving)
                                    .accessibilityIdentifier("homeOfferSettings.unblock.\(business.id)")
                            }
                        }
                        .frame(minHeight: 44)
                    }
                }
            }
        }
        Text(
            "Never mixed with bills or personal mail. Offers arrive only with the 7:00 AM round, "
                + "and businesses never see your address or who opened what."
        )
            .font(.system(size: 12))
            .foregroundStyle(Theme.Color.appTextMuted)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func card(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
    }
}
