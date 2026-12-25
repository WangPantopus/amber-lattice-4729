import SwiftUI

/// The post-auth arrival. Bookmark consent never performs Home creation or verification.
struct PendingPlaceView: View {
    @State var viewModel: PendingPlaceViewModel
    var onDone: () -> Void
    var onToday: () -> Void
    var onSavedPlaces: () -> Void
    /// Opens Add Home with the saved address already searched.
    var onSetUpHome: (String) -> Void

    var body: some View {
        ScrollView {
            Group {
                if let draft = viewModel.draft {
                    // The address and what to do with it on the left, its public preview on the right on an iPad
                    // window that holds two columns; one column in this order everywhere else.
                    WideColumns {
                        actions(draft).placeColumn(.leading, order: 0)
                        preview.placeSection(.trailing, order: 1)
                    }
                    .modifier(PlaceSectionsReadTogether())
                    .wideColumnsScreen()
                    // Half folded like a book, the iPhone Duo has one on each side of its fold.
                    .placeKeepsBesideFoldInOneColumn()
                } else {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        title
                        Text("This preview expired or was cleared. You can look up the address again from Explore.")
                        Button("Continue", action: onDone)
                    }
                    // One column: the larger page, not across the fold.
                    .readableColumnBesideFold()
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .navigationTitle("Address preview")
        .accessibilityIdentifier("place.arrival")
        .task { await viewModel.loadPreview() }
    }

    private var title: some View {
        Text(viewModel.saved == nil ? "Keep this address handy" : "Saved privately")
            .font(Theme.Font.h2).foregroundStyle(Theme.Color.appText)
    }

    private func actions(_ draft: PlacePendingStore.Pending) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            title
            Text(draft.label).font(Theme.Font.body).textSelection(.enabled)
            Text("A private bookmark for your account. Setting up and verifying a Home is a separate step.")
                .font(Theme.Font.body).foregroundStyle(Theme.Color.appTextSecondary)
            if let message = viewModel.errorMessage {
                Text(message).foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("place.arrival.error")
            }
            if viewModel.saved != nil {
                PrimaryButton(title: "See Today", action: onToday)
                    .accessibilityIdentifier("place.arrival.today")
                Button("View saved places", action: onSavedPlaces)
                Button("Set up a Home") { onSetUpHome(draft.label) }
                Button("Continue exploring", action: onDone)
            } else {
                PrimaryButton(
                    title: viewModel.errorMessage == nil ? "Save privately" : "Try saving again",
                    isLoading: viewModel.isSaving
                ) { await viewModel.save() }
                    .accessibilityIdentifier("place.arrival.save")
                Button("Not now") { viewModel.discard()
                    onDone()
                }
                .disabled(viewModel.isSaving)
                Text("This unfinished preview stays on this device for up to 24 hours.")
                    .font(Theme.Font.caption).foregroundStyle(Theme.Color.appTextMuted)
            }
        }
    }

    private var preview: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            // Between the actions and the preview in one column; in two the columns part them.
            PlaceColumnsDivider()
            Text("Public address preview").font(Theme.Font.h3)
            if viewModel.previewError {
                Text(viewModel.saved == nil
                    ? "The preview is temporarily unavailable. You can still save the address."
                    : "Your address is saved. Try the preview again in a moment.")
                Button("Retry preview") { Task { await viewModel.loadPreview() } }
            } else if let preview = viewModel.preview {
                if let aha = preview.aha, aha.isRenderable {
                    Text(aha.headline).font(Theme.Font.h3)
                    Text(aha.detail).font(Theme.Font.body)
                }
                ForEach(preview.sections ?? [], id: \.id) { section in
                    PlaceSectionView(
                        env: section,
                        onOpen: nil,
                        onVerify: nil,
                        onClaim: nil,
                        onRetry: { Task { await viewModel.loadPreview() } },
                        retrying: viewModel.isLoadingPreview
                    )
                }
            } else {
                ProgressView("Loading preview…")
            }
        }
    }
}

/// A divider in one column, nothing where `WideColumns` lays out two (the gap between the columns parts them).
private struct PlaceColumnsDivider: View {
    @Environment(\.wideColumnsSplit) private var split

    var body: some View {
        if !split { Divider() }
    }
}
