import SwiftUI

public struct LeaveHomeView: View {
    @State private var viewModel: LeaveHomeViewModel
    private let onBack: @MainActor () -> Void
    private let onLeft: @MainActor () -> Void
    private let onTransfer: @MainActor () -> Void

    public init(
        viewModel: LeaveHomeViewModel,
        onBack: @escaping @MainActor () -> Void,
        onLeft: @escaping @MainActor () -> Void,
        onTransfer: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
        self.onLeft = onLeft
        self.onTransfer = onTransfer
    }

    public var body: some View {
        HomeMemberRemovalView(
            model: viewModel.removal,
            onTransfer: { onTransfer() },
            onClose: { original in
                if viewModel.acknowledgedSelfRemoval(original) { onLeft() } else { close() }
            }
        )
        // The screens underneath belong to a Home the person has left, so going back would open one that can't load.
        .navigationBarBackButtonHidden(finished != nil)
        .swipeBackDisabled(finished != nil, onlyStepsBack: true)
        .hidesTabBar()
        .accessibilityIdentifier("leaveHome")
    }

    /// The person has left this Home and the page says so.
    private var finished: PendingHomeMemberRemoval? {
        viewModel.acknowledgedSelfRemoval(viewModel.removal.pending) ? viewModel.removal.pending : nil
    }

    /// Before leaving, Close goes back. Once the person has left it does what Done does, and always gets them out.
    private func close() {
        guard let finished else { onBack()
            return
        }
        Task {
            _ = await viewModel.removal.acknowledge(requestId: finished.requestId)
            onLeft()
        }
    }
}
