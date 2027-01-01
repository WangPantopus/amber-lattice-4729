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
    /// The kinds of business the household can choose from, and the ones it chose (none chosen means every kind).
    private(set) var categoryOptions: [HomeMailPreferencesResponse.CategoryOption] = []
    private(set) var categories: Set<String> = []
    private(set) var isSaving = false
    private(set) var message: String?
    var allowOffers = true
    /// The slider's value; saved when the person lets go.
    var maxPerWeek: Double = 5

    private(set) var homeId: String
    private let api: APIClient

    init(homeId: String, api: APIClient = .shared) {
        self.homeId = homeId
        self.api = api
    }

    func load() async {
        let asked = homeId
        state = .loading
        message = nil
        do {
            let answer: HomeMailPreferencesResponse = try await api.request(MailOffersEndpoints.homePreferences(homeId: asked))
            guard asked == homeId else { return }
            apply(answer)
            state = .loaded
        } catch {
            guard asked == homeId else { return }
            state = .error(message: (error as? APIError)?.errorDescription ?? "Couldn't load these settings.")
        }
    }

    /// Another of the person's Homes. Not while a change is being saved: it was made for the one on screen.
    func show(_ other: String) async {
        guard other != homeId, !isSaving else { return }
        homeId = other
        await load()
    }

    private func apply(_ answer: HomeMailPreferencesResponse) {
        canEdit = answer.canEdit
        allowOffers = answer.preferences.allowLocalOffers
        maxPerWeek = Double(min(max(answer.preferences.maxOffersPerWeek, 0), 10))
        blocked = answer.preferences.blockedBusinesses
        categoryOptions = answer.categoryOptions
        categories = Set(answer.preferences.preferredCategories)
    }

    /// Adds or takes away one kind of business; with none chosen, offers of every kind come.
    func toggleCategory(_ key: String) async {
        var next = categories
        if !next.insert(key).inserted { next.remove(key) }
        categories = next
        await save(HomeMailPreferencesPatch(preferredCategories: categoryOptions.map(\.key).filter(next.contains)))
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
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The person's Homes to switch between; none to choose from with fewer than two.
    private let homes: [LocalOfferHome.Choice]

    init(homeId: String, homes: [LocalOfferHome.Choice] = []) {
        _viewModel = State(initialValue: HomeOfferSettingsViewModel(homeId: homeId))
        self.homes = homes
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if homes.count > 1 { homePicker }
                    switch viewModel.state {
                    case .loading:
                        loading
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
        .closesOnEscape("Done") { dismiss() }
        // The iPad card's height: the title bar and the settings, in two columns but at the largest text sizes (a
        // navigation stack doesn't pass its content's height on).
        .frame(idealHeight: dynamicTypeSize.isAccessibilitySize ? 620 : 500)
        .presentationSizingPageFittedOnIPad([.medium, .large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeOfferSettings")
    }

    private var homePicker: some View {
        ChipPicker(
            options: homes.map { ChipPicker.Option(id: $0.id, label: $0.name) },
            selection: Binding(
                get: { viewModel.homeId },
                set: { chosen in if let chosen { Task { await viewModel.show(chosen) } } }
            ),
            style: .tinted,
            identifier: "homeOfferSettings.home"
        )
    }

    /// The settings' two columns while they load, so nothing moves aside when they come; a phone's two bars.
    private var loading: some View {
        MailSheetColumns {
            Shimmer(height: 64, cornerRadius: Radii.lg)
                .placeColumn(.leading, order: 0)
            Shimmer(height: 96, cornerRadius: Radii.lg)
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 1)
            if WideLayout.isBigScreen {
                Shimmer(height: 176, cornerRadius: Radii.lg)
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 2, trimsTop: Spacing.s4)
            }
        }
    }

    /// Whether offers come and how many, beside what kinds and who was stopped where the card holds two columns; one
    /// column in the written order on a phone.
    private var loaded: some View {
        MailSheetColumns {
            if !viewModel.canEdit {
                Text("Only this home's owner or an admin can change these.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("homeOfferSettings.readOnly")
                    .placeColumn(.leading, order: 0)
            }
            allowCard
                .padding(.top, viewModel.canEdit ? 0 : Spacing.s4)
                .placeColumn(.leading, order: 1)
            maxCard
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 2)
            if !viewModel.categoryOptions.isEmpty {
                kindsCard
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 3, trimsTop: Spacing.s4)
            }
            if let message = viewModel.message {
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.error)
                    .accessibilityIdentifier("homeOfferSettings.message")
                    .padding(.top, Spacing.s4)
                    .placeColumn(.leading, order: 4)
            }
            if !viewModel.blocked.isEmpty {
                stopped
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 5, trimsTop: Spacing.s4)
            }
            Text(
                "Never mixed with bills or personal mail. Offers arrive only with the 7:00 AM round, "
                    + "and businesses never see your address or who opened what."
            )
            .font(.system(size: 12))
            .foregroundStyle(Theme.Color.appTextMuted)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.top, Spacing.s4)
            .placeColumn(.leading, order: 6)
        }
    }

    private var allowCard: some View {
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
    }

    private var maxCard: some View {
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
    }

    private var kindsCard: some View {
        card {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Kinds of business")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(viewModel.categories.isEmpty ? "Every kind. Choose some to get only those." : "Only the kinds you chose.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                HomeOfferCategoryChips(
                    options: viewModel.categoryOptions,
                    chosen: viewModel.categories,
                    enabled: viewModel.canEdit && viewModel.allowOffers && !viewModel.isSaving
                ) { key in Task { await viewModel.toggleCategory(key) } }
            }
        }
    }

    /// The businesses this home stopped, each with "Allow again".
    private var stopped: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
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
                                    .mailWordHighlight()
                                    .disabled(viewModel.isSaving)
                                    .accessibilityIdentifier("homeOfferSettings.unblock.\(business.id)")
                            }
                        }
                        .frame(minHeight: 44)
                    }
                }
            }
        }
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

/// The kinds of business, as chips that wrap; a chosen one is filled.
@MainActor
private struct HomeOfferCategoryChips: View {
    let options: [HomeMailPreferencesResponse.CategoryOption]
    let chosen: Set<String>
    let enabled: Bool
    let onToggle: @MainActor (String) -> Void

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 132), spacing: Spacing.s2)], alignment: .leading, spacing: Spacing.s2) {
            ForEach(options) { option in
                let isOn = chosen.contains(option.key)
                Button { onToggle(option.key) } label: {
                    Text(option.label)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appText)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .padding(.horizontal, Spacing.s3)
                        .frame(maxWidth: .infinity, minHeight: 40)
                        .background(isOn ? Theme.Color.primarySolid : Theme.Color.appBg)
                        .clipShape(Capsule())
                        .overlay(Capsule().stroke(isOn ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                        .contentShape(Rectangle())
                        .pointerLift(cornerRadius: Radii.pill)
                        .mailTapReach(vertical: 2)
                }
                .buttonStyle(.plain)
                .disabled(!enabled)
                .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("homeOfferSettings.category.\(option.key)")
            }
        }
    }
}
