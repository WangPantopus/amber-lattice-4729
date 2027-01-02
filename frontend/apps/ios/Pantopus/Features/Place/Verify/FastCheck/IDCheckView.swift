//
//  IDCheckView.swift
//  Pantopus
//
//  "ID check" (VERIFY2): what Stripe and Pantopus look at, Stripe's page, then
//  the result: verified, no match with the ways left, or another try.
//

import SwiftUI

struct IDCheckView: View {
    @State private var viewModel: IDCheckViewModel
    private let isRenter: Bool
    private let onStart: (PlaceVerifyMethod) -> Void
    private let onMailCode: () -> Void
    private let onGoToPlace: () -> Void
    private let onBack: () -> Void
    @Environment(\.verifiedLeadsBack) private var verifiedLeadsBack

    init(
        viewModel: IDCheckViewModel,
        isRenter: Bool,
        onStart: @escaping (PlaceVerifyMethod) -> Void,
        onMailCode: @escaping () -> Void,
        onGoToPlace: @escaping () -> Void,
        onBack: @escaping () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.isRenter = isRenter
        self.onStart = onStart
        self.onMailCode = onMailCode
        self.onGoToPlace = onGoToPlace
        self.onBack = onBack
    }

    var body: some View {
        Group {
            switch viewModel.stage {
            case .ready:
                page { ready } dock: { readyDock }
            case let .checking(isWaiting):
                page { checking(isWaiting: isWaiting) } dock: { checkingDock(isWaiting: isWaiting) }
            case .verified:
                FastCheckVerifiedView(
                    kind: .id,
                    address: viewModel.address,
                    isRenter: isRenter,
                    onMailCode: HomeVerifyOptionsStore.shared.cached(homeId: viewModel.homeId)?.offers(.mail) == true ? onMailCode : nil,
                    onGoToPlace: onGoToPlace
                )
            case .noMatch:
                VStack(spacing: 0) {
                    FastCheckTopBar(title: "ID check", onBack: onBack)
                    HomeCheckNoMatchView(
                        rows: PlaceVerifySheet.otherWays(
                            HomeVerifyOptionsStore.shared.cached(homeId: viewModel.homeId),
                            excluding: .id
                        ),
                        onStart: onStart,
                        onNotNow: onBack
                    )
                }
            }
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .accessibilityIdentifier("idCheck")
    }

    private func page(@ViewBuilder _ content: () -> some View, @ViewBuilder dock: () -> some View) -> some View {
        VStack(spacing: 0) {
            FastCheckTopBar(title: "ID check", onBack: onBack)
            ScrollView {
                content()
                    .placeWideSections()
                    .padding(.top, Spacing.s3)
                    .padding(.bottom, Spacing.s5)
            }
            FastCheckDock { dock() }
        }
    }

    // MARK: Before Stripe

    /// What happens (and what went wrong) on the left, what is kept on the right where two columns fit.
    private var ready: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text(HomeVerifyWords.idTitle)
                    .scaledFont(28, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(HomeVerifyWords.idText)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .placeColumn(.leading, order: 0)
            if let notice = viewModel.notice {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Icon(.info, size: 16, color: Theme.Color.warning)
                        .accessibilityHidden(true)
                    Text(notice)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(Spacing.s3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.warningBg))
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("idCheck.notice")
                .placeSection(.leading, order: 1)
            }
            FastCheckCard {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    PlaceIconTile(icon: .idCard, tone: .sky, size: 34)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Your ID needs to show this address.")
                            .scaledFont(16, weight: .medium)
                            .foregroundStyle(Theme.Color.appText)
                        Text(viewModel.address)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
            .placeSection(.trailing, order: 2)
            FastCheckNote(icon: .lock, text: HomeVerifyWords.idKept, ink: Theme.Color.primaryInkStrong)
                .placeSection(.trailing, order: 3)
        }
    }

    private var readyDock: some View {
        PrimaryButton(title: HomeVerifyWords.continueToStripe, isLoading: viewModel.isOpening) {
            await viewModel.start()
        }
        .accessibilityIdentifier("idCheck.continue")
    }

    // MARK: Stripe is reading the ID

    private func checking(isWaiting: Bool) -> some View {
        WideColumns {
            VStack(spacing: Spacing.s5) {
                ZStack {
                    Circle().fill(Theme.Color.infoBg).frame(width: 76, height: 76)
                    Icon(.idCard, size: 34, strokeWidth: 2, color: Theme.Color.primaryInkStrong)
                }
                .accessibilityHidden(true)
                Text(HomeVerifyWords.checkingID)
                    .scaledFont(17, weight: .medium)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                if isWaiting { ProgressView().accessibilityHidden(true) }
            }
            .frame(maxWidth: .infinity)
            .padding(.top, Spacing.s10)
            .placeColumn(.leading, order: 0)
        }
        .accessibilityIdentifier("idCheck.checking")
    }

    @ViewBuilder
    private func checkingDock(isWaiting: Bool) -> some View {
        if !isWaiting {
            PrimaryButton(title: "Check again") { await viewModel.follow() }
                .accessibilityIdentifier("idCheck.checkAgain")
        }
        // Stripe's answer doesn't need this page: Place shows it once it is in.
        Button(action: onGoToPlace) {
            Text(verifiedLeadsBack ? "Go back" : "Go to your Place")
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
                .pointerRowHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("idCheck.leave")
    }
}
