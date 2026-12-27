//
//  HomeVerifyOver.swift
//  Pantopus
//
//  Adding a home and verifying it, over the page that needs it: the same sheet of ways and the same pages as on Place, with the end of
//  each leading back to that page instead of to Place.
//

import SwiftUI

/// What is opened: adding one, or the ways to verify the one there is.
enum HomeToVerify: Hashable {
    case add
    case verify(String)
}

extension View {
    /// `onEnd`: everything it opened is closed again.
    func verifiesHome(_ asked: Binding<HomeToVerify?>, onEnd: @escaping @MainActor () -> Void) -> some View {
        modifier(VerifiesHome(asked: asked, onEnd: onEnd))
    }
}

private struct VerifiesHome: ViewModifier {
    @Binding var asked: HomeToVerify?
    let onEnd: @MainActor () -> Void
    @State private var choosing: Choosing?
    @State private var first: First?
    /// The page that follows once the sheet of ways is gone.
    @State private var next: HomeStep?
    /// The home that was just added: its ways follow once the wizard is gone.
    @State private var added: String?

    struct Choosing: Identifiable {
        let id: String
    }

    struct First: Identifiable {
        let id = UUID()
        let step: HomeStep
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: asked) { _, now in
                switch now {
                case .add: first = First(step: .add)
                case let .verify(homeId): choosing = Choosing(id: homeId)
                case nil: break
                }
                asked = nil
            }
            .sheet(item: $choosing, onDismiss: { follow() }, content: { home in
                PlaceVerifySheet(
                    address: HubTabRoot.homeStreet(home.id),
                    homeId: home.id,
                    onStart: { method in
                        next = .way(method, homeId: home.id)
                        choosing = nil
                    },
                    onClose: { choosing = nil },
                    onOpenDocumentStatus: {
                        next = .waiting(homeId: home.id)
                        choosing = nil
                    }
                )
            })
            .fullScreenCover(item: $first, onDismiss: { follow() }, content: { first in
                HomeVerifyPages(
                    first: first.step,
                    onAdded: { homeId in
                        added = homeId
                        self.first = nil
                    },
                    onClose: { self.first = nil }
                )
            })
    }

    private func follow() {
        if let next {
            first = First(step: next)
            self.next = nil
        } else if let added {
            choosing = Choosing(id: added)
            self.added = nil
        } else {
            onEnd()
        }
    }
}

/// One of the pages that verify a home.
private enum HomeStep: Hashable {
    case add
    case join(homeId: String)
    case find
    case way(PlaceVerifyMethod, homeId: String)
    case waiting(homeId: String)
    case residency(homeId: String)
    case claims
    case claim(id: String)
    case cancelClaim(homeId: String)
}

private struct HomeVerifyPages: View {
    @State private var first: HomeStep
    @State private var path: [HomeStep] = []
    private let onAdded: @MainActor (String) -> Void
    private let onClose: @MainActor () -> Void

    init(first: HomeStep, onAdded: @escaping @MainActor (String) -> Void, onClose: @escaping @MainActor () -> Void) {
        _first = State(initialValue: first)
        self.onAdded = onAdded
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack(path: $path) {
            page(first)
                .id(first)
                .navigationDestination(for: HomeStep.self) { page($0) }
        }
        .environment(\.verifiedLeadsBack, true)
        .accessibilityIdentifier("homeVerifyOver")
    }

    private func back() {
        if path.isEmpty { onClose() } else { path.removeLast() }
    }

    /// In the place of the one on screen: Back from it doesn't lead into a form that is finished.
    private func replace(with step: HomeStep) {
        if path.isEmpty { first = step } else { path[path.count - 1] = step }
    }

    @ViewBuilder
    private func page(_ step: HomeStep) -> some View {
        switch step {
        case .claims:
            // It has the system's bar.
            MyClaimsListView(viewModel: MyClaimsListViewModel(
                onStartNewClaim: { Task { @MainActor in path.append(.add) } },
                onOpenClaim: { id in Task { @MainActor in path.append(.claim(id: id)) } }
            ))
        case let .claim(id): ClaimEvidenceDestinationView(claimId: id)
        default: own(step).toolbar(.hidden, for: .navigationBar)
        }
    }

    @ViewBuilder
    private func own(_ step: HomeStep) -> some View {
        switch step {
        case .add, .join: adding(step)
        case .find:
            FindHomeView(
                onBack: { back() },
                onOpenClaimOwnership: { path.append(.way(.owner, homeId: $0)) },
                onOpenHome: { _ in onClose() },
                onOpenAddHome: { _ in path.append(.add) }
            )
        case let .way(method, homeId): way(method, homeId: homeId)
        case let .waiting(homeId):
            WaitingRoomView(
                viewModel: WaitingRoomViewModel(homeId: homeId, state: .active),
                onBack: { back() },
                onNav: { open($0) }
            )
        case let .residency(homeId): residency(homeId)
        case let .cancelClaim(homeId):
            CancelClaimView(viewModel: CancelClaimViewModel(homeId: homeId), onBack: { back() }, onCancelled: { back() })
        case .claims, .claim: EmptyView()
        }
    }

    private func residency(_ homeId: String) -> some View {
        HomeResidencyProgressView(viewModel: HomeResidencyProgressViewModel(homeId: homeId)) { destination in
            switch destination {
            case .home: onClose()
            case .document: path.append(.way(.document, homeId: homeId))
            case .mail: path.append(.way(.mail, homeId: homeId))
            case .ownership: path.append(.way(.owner, homeId: homeId))
            case .addHome: path.append(.join(homeId: homeId))
            }
        }
    }

    private func adding(_ step: HomeStep) -> some View {
        let home: String? = if case let .join(homeId) = step { homeId } else { nil }
        return AddHomeWizardView(
            viewModel: AddHomeWizardViewModel(requiredHomeId: home, initialSearchQuery: nil, completionOpensPlace: true),
            onOpenHomes: { onClose() },
            onOpenHome: { onAdded($0) },
            onOpenClaimOwnership: { replace(with: .way(.owner, homeId: $0)) },
            onOpenWaitingRoom: { replace(with: .waiting(homeId: $0)) },
            onOpenHomeToVerify: { homeId, _ in onAdded(homeId) }
        )
    }

    @ViewBuilder
    private func way(_ method: PlaceVerifyMethod, homeId: String) -> some View {
        let address = HubTabRoot.checkAddress(homeId)
        let isRenter = HubTabRoot.isRenter(homeId)
        let another: (PlaceVerifyMethod) -> Void = { replace(with: .way($0, homeId: homeId)) }
        let mailCode: () -> Void = { path.append(.way(.mail, homeId: homeId)) }
        switch method {
        case .phone:
            PhoneCheckView(
                viewModel: PhoneCheckViewModel(homeId: homeId, address: address),
                isRenter: isRenter,
                onStart: another,
                onMailCode: mailCode,
                onGoToPlace: { onClose() },
                onBack: { back() }
            )
        case .location:
            LocationCheckView(
                viewModel: LocationCheckViewModel(homeId: homeId, address: address),
                isRenter: isRenter,
                onStart: another,
                onMailCode: mailCode,
                onGoToPlace: { onClose() },
                onBack: { back() }
            )
        case .id:
            IDCheckView(
                viewModel: IDCheckViewModel(homeId: homeId, address: address),
                isRenter: isRenter,
                onStart: another,
                onMailCode: mailCode,
                onGoToPlace: { onClose() },
                onBack: { back() }
            )
        case .mail:
            HomePostalVerificationView(
                viewModel: .live(homeId: homeId),
                onClose: { back() },
                onNavigate: { destination in
                    switch destination {
                    case .home: onClose()
                    case .residency: replace(with: .residency(homeId: homeId))
                    case .ownership: replace(with: .way(.owner, homeId: homeId))
                    case .addHome, .addressWrong: replace(with: .join(homeId: homeId))
                    case .document: replace(with: .way(.document, homeId: homeId))
                    }
                }
            )
        case .landlord:
            VerifyLandlordWizardView(
                homeId: homeId,
                onClose: { back() },
                onOpenDocumentVerification: { replace(with: .way(.document, homeId: $0)) },
                onOpenPostcardVerification: { replace(with: .way(.mail, homeId: $0)) }
            )
        case .document, .documentForPerson, .owner:
            papers(method, homeId: homeId)
        }
    }

    private func papers(_ method: PlaceVerifyMethod, homeId: String) -> some View {
        ClaimOwnershipWizardView(
            homeId: homeId,
            verificationType: method == .owner ? .owner : .residency,
            readByPerson: method == .documentForPerson,
            onClose: { back() },
            onOpenClaimsList: { replace(with: .claims) },
            onOpenFindHome: { replace(with: .find) },
            onOpenWaitingRoom: { replace(with: .waiting(homeId: homeId)) },
            billVerified: method == .document ? BillVerifiedActions(
                address: HubTabRoot.homeStreet(homeId),
                isRenter: HubTabRoot.isRenter(homeId),
                onMailCode: { replace(with: .way(.mail, homeId: homeId)) },
                onGoToPlace: { onClose() }
            ) : nil
        )
    }

    /// What leads away from verifying closes it.
    private func open(_ nav: WaitingRoomNav) {
        switch nav {
        case .notifications, .backToHome, .myHomes, .leave, .leaveHome, .requestHelp: onClose()
        case .viewClaim: path.append(.claims)
        case let .updateEvidence(homeId, _): path.append(.way(.owner, homeId: homeId))
        case let .cancelClaim(homeId): path.append(.cancelClaim(homeId: homeId))
        case let .verifyPostcard(homeId): path.append(.way(.mail, homeId: homeId))
        case let .uploadProof(homeId): path.append(.way(.document, homeId: homeId))
        case let .landlordVerification(homeId): path.append(.way(.landlord, homeId: homeId))
        case let .residencyStatus(homeId): path.append(.residency(homeId: homeId))
        }
    }
}

extension EnvironmentValues {
    /// Verifying was opened from a page that needs it: its last button leads back there, not to Place.
    @Entry var verifiedLeadsBack = false
}
