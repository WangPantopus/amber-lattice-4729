import SwiftUI

struct HomeResidencyProgressView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var viewModel: HomeResidencyProgressViewModel
    @State private var visible = false
    private let onNavigate: (HomeResidencyNavigation) -> Void

    init(viewModel: HomeResidencyProgressViewModel, onNavigate: @escaping (HomeResidencyNavigation) -> Void) {
        _viewModel = State(initialValue: viewModel)
        self.onNavigate = onNavigate
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                if viewModel.isLoading {
                    ProgressView("Checking your current status…")
                        .accessibilityIdentifier("homeResidencyLoading")
                } else if let error = viewModel.error {
                    Text(error).scaledFont(16)
                        .accessibilityIdentifier("homeResidencyError")
                    Button("Retry") { Task { await viewModel.refresh() } }
                        .shortPageButton(.primary)
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("homeResidencyRetry")
                } else if let progress = viewModel.progress {
                    if let request = progress.request {
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Text("Your request").scaledFont(12)
                            Text(request.label).scaledFont(16)
                                .accessibilityIdentifier("homeResidencyAddress")
                            Text(request.reviewLabel).scaledFont(12).foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .padding(Spacing.s4)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        // On a big screen the page is a card itself, and this one sits in it.
                        .background(WideLayout.isBigScreen ? Theme.Color.appSurfaceSunken : Theme.Color.appSurface)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
                    }
                    Text(progress.title).scaledFont(20, weight: .semibold)
                        .accessibilityIdentifier("homeResidencyHeading")
                    Text(progress.explanation).scaledFont(16).foregroundStyle(Theme.Color.appTextSecondary)
                    if viewModel.permits(.home) { action("Open Home", .home) }
                    if viewModel.permits(.document) { action("Send a bill or lease", .document) }
                    if viewModel.permits(.mail) { action("Verify by mail", .mail) }
                    if viewModel.permits(.ownership) { action("Continue ownership verification", .ownership) }
                    if viewModel.permits(.addHome) {
                        action(
                            progress.needsResidencyRequest ? "Check address" : "Check address and send again",
                            .addHome
                        )
                    }
                    Button("Refresh status") { Task { await viewModel.refresh() } }
                        .shortPageButton()
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("homeResidencyRefresh")
                }
            }
            .padding(Spacing.s5)
            .frame(maxWidth: .infinity, alignment: .leading)
            .shortPageCard()
        }
        .background(Theme.Color.appBg)
        .navigationTitle("Residency status")
        .accessibilityIdentifier("homeResidencyStatus")
        .task { visible = true
            await viewModel.refresh()
        }
        .onDisappear { visible = false
            viewModel.suspend()
        }
        .onChange(of: scenePhase) { _, phase in
            guard visible else { return }
            if phase == .active { Task { await viewModel.refresh() } } else { viewModel.suspend() }
        }
        .onChange(of: viewModel.isCurrent) { _, current in
            if !current { viewModel.suspend()
                Task { await viewModel.refresh() }
            }
        }
    }

    /// The first of the ways on that show, the page's main one.
    private var firstDestination: HomeResidencyNavigation? {
        [.home, .document, .mail, .ownership, .addHome].first { viewModel.permits($0) }
    }

    private func action(_ label: String, _ destination: HomeResidencyNavigation) -> some View {
        Button(label) { if viewModel.permits(destination) { onNavigate(destination) } }
            .shortPageButton(destination == firstDestination ? .primary : .secondary)
            .frame(minHeight: 44)
            .accessibilityIdentifier("homeResidencyAction")
    }
}
