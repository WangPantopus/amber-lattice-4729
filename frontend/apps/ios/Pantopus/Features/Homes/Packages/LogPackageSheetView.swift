//
//  LogPackageSheetView.swift
//  Pantopus
//
//  T6.3d (P14) — Sheet-presented "Log a package" form. Posts to
//  `POST /api/homes/:id/packages` (route `backend/routes/home.js:4706`).
//
//  Intentionally a single-page form (not a multi-step Wizard) — the
//  carrier + tracking + description + drop fields are short enough to
//  fit one screen, and the design's empty-state CTA reads "Track
//  package" / "Log Package", not "Start wizard".
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
final class LogPackageViewModel {
    var carrier: String = ""
    var trackingNumber: String = ""
    var description: String = ""
    var deliveryInstructions: String = ""

    private(set) var isSubmitting: Bool = false
    private(set) var submitError: String?

    private let homeId: String
    private let api: APIClient
    private let onCreated: @Sendable (String) -> Void

    init(
        homeId: String,
        api: APIClient = .shared,
        onCreated: @escaping @Sendable (String) -> Void
    ) {
        self.homeId = homeId
        self.api = api
        self.onCreated = onCreated
    }

    /// The submit button is enabled whenever at least one of carrier,
    /// tracking number, or description is filled — a totally-blank
    /// package is never useful and the server would have nothing to
    /// surface in the list.
    var canSubmit: Bool {
        !carrier.trimmingCharacters(in: .whitespaces).isEmpty ||
            !trackingNumber.trimmingCharacters(in: .whitespaces).isEmpty ||
            !description.trimmingCharacters(in: .whitespaces).isEmpty
    }

    /// Nothing is typed in any field.
    var isBlank: Bool {
        !canSubmit && deliveryInstructions.trimmingCharacters(in: .whitespaces).isEmpty
    }

    func submit() async {
        guard canSubmit, !isSubmitting else { return }
        isSubmitting = true
        submitError = nil
        defer { isSubmitting = false }

        let request = CreatePackageRequest(
            carrier: nonEmpty(carrier),
            trackingNumber: nonEmpty(trackingNumber),
            vendorName: nil,
            description: nonEmpty(description),
            deliveryInstructions: nonEmpty(deliveryInstructions),
            expectedAt: nil
        )
        do {
            let response: HomePackageResponse = try await api.request(
                HomesEndpoints.createPackage(homeId: homeId, request: request)
            )
            Analytics.track(.ctaLogPackageSubmit(result: .success))
            onCreated(response.package.id)
        } catch {
            Analytics.track(.ctaLogPackageSubmit(result: .error))
            submitError = (error as? APIError)?.errorDescription
                ?? "Couldn't log this package."
        }
    }

    private func nonEmpty(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        return trimmed.isEmpty ? nil : trimmed
    }
}

struct LogPackageSheetView: View {
    @State private var viewModel: LogPackageViewModel
    @FocusState private var focused: Field?
    /// The page's width: on a big screen wide enough the package's row stands beside the form, in a narrower one two
    /// fields stand side by side.
    @State private var width: CGFloat = 0
    /// The Duo's fold where it runs down the page (held sideways): the form ends at it.
    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    private let onClose: () -> Void

    private enum Field { case carrier, tracking, description, drop }

    init(
        homeId: String,
        onClose: @escaping () -> Void,
        onCreated: @escaping @Sendable (String) -> Void
    ) {
        _viewModel = State(initialValue: LogPackageViewModel(
            homeId: homeId,
            onCreated: onCreated
        ))
        self.onClose = onClose
    }

    var body: some View {
        page
            .background(Theme.Color.appBg.ignoresSafeArea())
            .navigationTitle("Log a package")
            .navigationBarTitleDisplayMode(.inline)
            // Cancel is this form's way out; the stack's own Back beside it
            // would be a second one.
            .navigationBarBackButtonHidden(true)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onClose)
                        .accessibilityIdentifier("logPackage_cancel")
                }
            }
            // From an iPad's keyboard: Esc is Cancel, not over something typed, and Command-Return the button.
            .closesOnEscape(enabled: viewModel.isBlank && !viewModel.isSubmitting, perform: onClose)
            .sendsOnCommandReturn("Log package", enabled: viewModel.canSubmit, isSending: viewModel.isSubmitting) {
                Task { await viewModel.submit() }
            }
    }

    /// The form, with the package's row beside it where the window holds both.
    @ViewBuilder private var page: some View {
        // Picked by device, which a fold doesn't change.
        if WideLayout.mayBeBigScreen {
            let layout = layout
            HStack(spacing: Spacing.s0) {
                form
                    .frame(width: layout.preview > 0 ? layout.step : nil)
                    .frame(maxWidth: .infinity)
                if layout.preview > 0 {
                    LivePreviewColumn(layout: layout, identifier: "logPackageLivePreview") {
                        AnyView(LogPackagePreview(viewModel: viewModel))
                    }
                }
            }
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .readsPlaceHinge($hinge)
            // The two take the screen's whole width, not the reading column's.
            .readableColumnWidens(from: isWideAllowed ? WizardWideLayout.minimumScreenWidth : .infinity)
        } else {
            form
        }
    }

    private var isWideAllowed: Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
    }

    /// The form's width and the row's, as in every form with a preview (`FormShell.livePreview`).
    private var layout: WizardWideLayout {
        WizardWideLayout(width: isWideAllowed ? width : 0, hinge: hinge, hasRail: false, hasPreview: true)
    }

    private var form: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text("Track an incoming delivery so the household can see what's arriving and where to leave it.")
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.top, Spacing.s2)

                pair {
                    field(
                        label: "Carrier",
                        placeholder: "Amazon · UPS · USPS · FedEx",
                        text: $viewModel.carrier,
                        focus: .carrier,
                        identifier: "logPackage_carrier"
                    )
                    field(
                        label: "Tracking number",
                        placeholder: "1Z9X4… or TBA303…",
                        text: $viewModel.trackingNumber,
                        focus: .tracking,
                        identifier: "logPackage_tracking"
                    )
                }

                pair {
                    field(
                        label: "What's inside",
                        placeholder: "Side table · Lego set · Dog food",
                        text: $viewModel.description,
                        focus: .description,
                        identifier: "logPackage_description"
                    )
                    field(
                        label: "Drop instructions",
                        placeholder: "Front porch · Side door · Mailbox",
                        text: $viewModel.deliveryInstructions,
                        focus: .drop,
                        identifier: "logPackage_drop"
                    )
                }

                if let saveError = viewModel.submitError {
                    Text(saveError)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityIdentifier("logPackage_error")
                }

                PrimaryButton(
                    title: "Log package",
                    isLoading: viewModel.isSubmitting,
                    isEnabled: viewModel.canSubmit && !viewModel.isSubmitting
                ) {
                    await viewModel.submit()
                }
                .accessibilityIdentifier("logPackage_submit")
                .padding(.top, Spacing.s2)
                // A button, not a banner, across a wide iPad window.
                .padBottomActionWidth()
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s10)
        }
        .accessibilityIdentifier("logPackageSheet")
    }

    /// Two fields side by side where the page is wide enough on a big screen and has no row beside the form, else one
    /// under the other. The fields keep what is typed when the layout changes.
    private func pair(@ViewBuilder _ fields: () -> some View) -> some View {
        let across = isWideAllowed && width >= 600 && layout.preview == 0
        let layout = across
            ? AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s4))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s4))
        return layout { fields() }
    }

    private func field(
        label: String,
        placeholder: String,
        text: Binding<String>,
        focus: Field,
        identifier: String
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(label)
                .pantopusTextStyle(.caption)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
            TextField(placeholder, text: text)
                .focused($focused, equals: focus)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.Color.appText)
                .textInputAutocapitalization(.sentences)
                .autocorrectionDisabled(false)
                .padding(Spacing.s3)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md)
                        .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
                )
                .accessibilityIdentifier(identifier)
        }
    }
}

#Preview {
    LogPackageSheetView(homeId: "preview", onClose: {}, onCreated: { _ in })
}
