//
//  PrivacyView.swift
//  Pantopus
//
//  P7.6 / A14.7 — Privacy preferences. Thin wrapper around
//  `GroupedListView`; `PrivacySettingsViewModel` owns the RadioCards,
//  the location-fuzz section, the activity toggles, the data rows, and
//  the stealth banner. The banner + fuzz section render through the
//  shared shell, so this wrapper stays thin.
//

import SwiftUI

public struct PrivacyView: View {
    @State private var viewModel: PrivacySettingsViewModel
    /// How neighbors see you, the row in the list's header slot.
    @State private var neighbors = NeighborsSeeYouViewModel()
    /// Edit profile, opened from that row.
    @State private var showsEditor = false
    /// "Open your wallet" was tapped in the delete sheet: the wallet opens once the sheet is gone.
    @State private var opensWallet = false
    /// Settings' "Delete account" opens the screen at its last part, Delete account.
    private let startsAtDelete: Bool
    private let onBack: @MainActor () -> Void

    public init(
        viewModel: PrivacySettingsViewModel,
        startsAtDelete: Bool = false,
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.startsAtDelete = startsAtDelete
        self.onBack = onBack
    }

    private var deleteSheet: some View {
        AccountDeleteSheet(
            isDeleting: viewModel.isDeletingAccount,
            errorMessage: viewModel.deleteAccountError,
            organizedLiveTrainCount: viewModel.organizedLiveTrainCount,
            leavingNotices: viewModel.leavingNotices,
            onOpenWallet: viewModel.deletionWaitsForWallet ? leaveForWallet : nil,
            onCancel: { viewModel.dismissDeleteSheet() },
            onConfirm: { await viewModel.confirmDeleteAccount() }
        )
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        .interactiveDismissDisabled(viewModel.isDeletingAccount)
    }

    private func leaveForWallet() {
        opensWallet = true
        viewModel.dismissDeleteSheet()
    }

    public var body: some View {
        GroupedListView(
            dataSource: viewModel,
            onBack: onBack,
            headerView: AnyView(VStack(spacing: Spacing.s3) {
                NeighborsSeeYouCard(viewModel: neighbors) { showsEditor = true }
                // Your made-up name, under how others see your own (made-up names contract, "What each app builds").
                PenNameSettingsCard()
            })
        )
        .accessibilityIdentifier("privacySettings")
        .modifier(OpensAtItsEnd(isOn: startsAtDelete))
        .task {
            neighbors.onToast = { [weak viewModel] toast in viewModel?.toast = toast }
            await neighbors.load()
        }
        // "Businesses that know me" shows only while its list answers (404 while the feature is off).
        .task { await viewModel.loadKnownBusinessesRow() }
        .sheet(
            isPresented: $showsEditor,
            onDismiss: { Task { await neighbors.load() } },
            content: { EditProfileView().presentationSizingPageOnIPad() }
        )
        .sheet(
            isPresented: $viewModel.isDeleteSheetPresented,
            onDismiss: {
                guard opensWallet else { return }
                opensWallet = false
                viewModel.openWallet()
            },
            content: { deleteSheet }
        )
        .overlay(alignment: .bottom) {
            if let toast = viewModel.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s10)
                    .accessibilityIdentifier("privacySettingsToast")
                    .transition(.opacity)
                    .dismissToast(after: toast, minimum: 2) {
                        viewModel.toast = nil
                    }
            }
        }
        .pantopusAnimation(.componentState, value: viewModel.toast?.text)
        // Your privacy settings changed on another device (`profile:me`), or your account did: an account edit
        // moves the name and photo neighbors see while they are still the account's.
        .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.profileMe) }, perform: {
            await viewModel.refreshFromSignal()
            await neighbors.load()
        })
    }
}

/// The page opens at its last part. Where all of it fits (two columns on an iPad) it stands at the top as always.
private struct OpensAtItsEnd: ViewModifier {
    let isOn: Bool

    func body(content: Content) -> some View {
        // Phones: as it is.
        if #available(iOS 18.0, *), WideLayout.mayBeBigScreen {
            content
                .defaultScrollAnchor(isOn ? .bottom : nil)
                .defaultScrollAnchor(isOn && WideLayout.isBigScreen ? .top : nil, for: .alignment)
        } else {
            content.defaultScrollAnchor(isOn && !WideLayout.isBigScreen ? .bottom : nil)
        }
    }
}

#Preview("Defaults") {
    PrivacyView(viewModel: PrivacySettingsViewModel(variant: .populated)) {}
}

#Preview("Stealth") {
    PrivacyView(viewModel: PrivacySettingsViewModel(variant: .stealth)) {}
}
