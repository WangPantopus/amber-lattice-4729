//
//  AddGuestFormView.swift
//  Pantopus
//
//  A13.1 — Add Guest form. Issues a short-term guest pass for a home.
//  Presented as a full-screen modal (tab bar hidden) and built on the
//  shared `FormShell` archetype with a sticky "Send pass" CTA.
//

// swiftlint:disable multiple_closures_with_trailing_closure

import SwiftUI

public struct AddGuestFormView: View {
    @State private var viewModel: AddGuestFormViewModel
    @Environment(\.dismiss) private var dismiss

    @State private var showsCustomRange = false
    /// What was chosen before "Custom…" opened its sheet: Cancel goes back to it.
    @State private var durationBefore: String?
    @State private var customStart = Date()
    @State private var customEnd = Date().addingTimeInterval(86400)

    /// A13.6 — "Share this pass now?" confirm, raised the moment the
    /// create call returns the one-time token (RN parity:
    /// `src/app/homes/[id]/share.tsx:60-70`).
    @State private var shareOffer: GuestPassShare?
    /// Non-nil while the OS share sheet is presented.
    @State private var sharePayload: GuestPassShare?
    /// The link was sent or copied from there.
    @State private var isShared = false

    public init(viewModel: AddGuestFormViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        FormShell(
            title: "Add guest",
            rightActionLabel: nil,
            bottomActionLabel: "Send pass",
            bottomActionIcon: .keyRound,
            isValid: viewModel.canSubmit,
            isDirty: viewModel.isDirty,
            isSaving: viewModel.isSaving,
            onClose: { dismiss() },
            onCommit: commit,
            // swiftlint:disable:next trailing_closure
            content: {
                AddGuestFormContent(viewModel: viewModel)
            }
        )
        .livePreview { AddGuestPreview(viewModel: viewModel) }
        .hidesTabBar()
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("addGuestForm")
        .task { await viewModel.loadHomeContext() }
        .overlay(alignment: .bottom) {
            if let toast = viewModel.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s12)
                    .dismissToast(after: toast, minimum: 2) {
                        viewModel.toast = nil
                    }
                    .transition(.opacity)
                    .accessibilityIdentifier("addGuestToast")
            }
        }
        .pantopusAnimation(.componentState, value: viewModel.toast)
        .onChange(of: viewModel.duration) { before, newValue in
            guard newValue == AddGuestSampleData.durationCustomId else { return }
            durationBefore = before
            customStart = viewModel.customStart ?? Date()
            customEnd = viewModel.customEnd ?? Date().addingTimeInterval(86400)
            showsCustomRange = true
        }
        .onChange(of: viewModel.shouldDismiss) { _, shouldDismiss in
            guard shouldDismiss else { return }
            viewModel.acknowledgeDismiss()
            Task {
                try? await Task.sleep(nanoseconds: 600_000_000)
                dismiss()
            }
        }
        .onChange(of: viewModel.createdShare) { _, share in
            shareOffer = share
        }
        .confirmationDialog(
            "Guest pass created",
            isPresented: Binding(
                get: { shareOffer != nil },
                set: { if !$0 { shareOffer = nil } }
            ),
            titleVisibility: .visible,
            presenting: shareOffer
        ) { offer in
            Button("Share link") {
                shareOffer = nil
                // Let the dialog finish dismissing before the activity
                // controller presents — chaining them in the same runloop
                // tick drops the sheet on iOS.
                Task { @MainActor in
                    try? await Task.sleep(nanoseconds: 250_000_000)
                    sharePayload = offer
                }
            }
            .accessibilityIdentifier("addGuest_shareNow")
            Button("Don't share", role: .cancel) {
                shareOffer = nil
                viewModel.acknowledgeShare()
            }
            .accessibilityIdentifier("addGuest_shareLater")
        } message: { _ in
            Text("Share the link now. It's shown only this once: to send it later, revoke this pass and create a new one.")
        }
        // Hosted on a zero-size background so it doesn't collide with the
        // custom-range `.sheet` attached to the same view below — SwiftUI
        // only honours one `.sheet` per view level.
        .background {
            if WideLayout.mayBeBigScreen {
                // On an iPad the share list is a small one over the form, not a page of its own; the question before it
                // has closed, and with it the button it was asked from.
                Color.clear
                    .systemShareSheet(
                        isPresented: Binding(get: { sharePayload != nil }, set: { if !$0 { shareListClosed() } }),
                        onCompleted: { isShared = true },
                        items: { sharePayload?.activityItems ?? [] }
                    )
            } else {
                Color.clear
                    .sheet(
                        item: $sharePayload,
                        onDismiss: { viewModel.acknowledgeShare() }
                    ) { payload in
                        SystemShareSheet(items: payload.activityItems)
                            .accessibilityIdentifier("addGuest_shareSheet")
                    }
            }
        }
        .sheet(isPresented: $showsCustomRange) {
            GuestDateRangeSheet(
                start: $customStart,
                end: $customEnd,
                onDone: {
                    viewModel.setCustomRange(customStart, customEnd)
                    showsCustomRange = false
                },
                onClear: {
                    viewModel.clearCustomRange()
                    showsCustomRange = false
                },
                onCancel: {
                    // Days set earlier stay chosen: to change them "Custom…" is tapped off and on again.
                    if durationBefore != nil || viewModel.customStart == nil { viewModel.duration = durationBefore }
                    showsCustomRange = false
                }
            )
        }
    }

    private func commit() {
        Task { await viewModel.submit() }
    }

    /// On a big screen a tap beside the small share list closes it, and the link is shown only this once: closed without
    /// sharing, the question comes again. The closed Duo goes on as a phone does.
    private func shareListClosed() {
        guard let offer = sharePayload else { return }
        sharePayload = nil
        Task { @MainActor in
            // The list says whether it shared just after it has closed.
            if WideLayout.isBigScreen { try? await Task.sleep(nanoseconds: 300_000_000) }
            if WideLayout.isBigScreen, !isShared { shareOffer = offer } else { viewModel.acknowledgeShare() }
        }
    }
}

// MARK: - Custom date-range picker sheet

private struct GuestDateRangeSheet: View {
    @Binding var start: Date
    @Binding var end: Date
    let onDone: () -> Void
    let onClear: () -> Void
    let onCancel: () -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The days it opened with, to tell whether others were picked.
    @State private var openedWith: [Date]?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            HStack {
                Text("Custom range")
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Clear", action: onClear)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("customRange_clear")
            }
            .padding(Spacing.s4)
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)

            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if dynamicTypeSize.isAccessibilitySize {
                        Text("Starts").font(.body)
                        DatePicker("Starts", selection: $start, displayedComponents: [.date])
                            .labelsHidden()
                            .accessibilityIdentifier("customRange_start")
                        Text("Ends").font(.body)
                        DatePicker("Ends", selection: $end, in: start..., displayedComponents: [.date])
                            .labelsHidden()
                            .accessibilityIdentifier("customRange_end")
                    } else {
                        DatePicker("Starts", selection: $start, displayedComponents: [.date])
                            .accessibilityIdentifier("customRange_start")
                        DatePicker("Ends", selection: $end, in: start..., displayedComponents: [.date])
                            .accessibilityIdentifier("customRange_end")
                    }
                }
                .padding(Spacing.s4)
            }
            .scrollBounceBehavior(.basedOnSize)

            let buttons = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: Spacing.s2)) : AnyLayout(HStackLayout(spacing: Spacing.s2))
            buttons {
                // Only where the sheet stays open over picked days; elsewhere a swipe down closes it.
                if WideLayout.isBigScreen { cancelButton }
                doneButton
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appSurface)
        .onAppear { openedWith = openedWith ?? [start, end] }
        .keepsTypedWords(holdsPicks)
        .closesOnEscape("Cancel", enabled: !holdsPicks, perform: onCancel)
        .presentationDetentsFittingContentOnIPad(dynamicTypeSize.isAccessibilitySize ? [.large] : [.medium, .large])
    }

    private var holdsPicks: Bool {
        openedWith != nil && openedWith != [start, end]
    }

    private var cancelButton: some View {
        Button(action: onCancel) {
            Text("Cancel")
                .pantopusTextStyle(.body)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pointerLift(cornerRadius: Radii.lg)
        }
        .accessibilityIdentifier("customRange_cancel")
    }

    private var doneButton: some View {
        Button(action: onDone) {
            Text("Use these dates")
                .pantopusTextStyle(.body)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appTextInverse)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(Theme.Color.primarySolid)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pointerLift(cornerRadius: Radii.lg)
        }
        .accessibilityIdentifier("customRange_done")
    }
}

#Preview("Initial") {
    NavigationStack {
        AddGuestFormView(viewModel: AddGuestFormViewModel(homeId: "preview", homeContext: AddGuestSampleData.homeContext(for: "preview")))
    }
}

#Preview("Filled") {
    let viewModel = AddGuestFormViewModel(homeId: "preview", homeContext: AddGuestSampleData.homeContext(for: "preview"))
    viewModel.updateName(AddGuestSampleData.Filled.name)
    viewModel.updateContact(AddGuestSampleData.Filled.contact)
    viewModel.duration = AddGuestSampleData.Filled.durationId
    viewModel.selectedSections = AddGuestSampleData.Filled.sectionIds
    viewModel.updateWelcome(AddGuestSampleData.Filled.welcome)
    return NavigationStack {
        AddGuestFormView(viewModel: viewModel)
    }
}
