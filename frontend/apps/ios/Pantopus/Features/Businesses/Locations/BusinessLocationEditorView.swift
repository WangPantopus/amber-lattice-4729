//
//  BusinessLocationEditorView.swift
//  Pantopus
//
//  One of a business's locations: its address, what customers see of it, its weekly hours (up to three open times a
//  day) and its holidays. Opened from Locations & Hours, to add one or change one. Mirrors Android
//  `BusinessLocationEditorScreen`.
//

import SwiftUI

@MainActor
struct BusinessLocationEditorView: View {
    @State private var viewModel: BusinessLocationEditorViewModel
    @State private var suggestions = AddressSuggestions()
    @State private var confirmsStreet = false
    @State private var confirmsRemoval = false
    @State private var holiday: HolidayDraft?
    /// Closes the editor where it is open beside the list; nil in its sheet, which it dismisses.
    private let onClose: (@MainActor () -> Void)?
    @Environment(\.dismiss) private var dismiss

    init(viewModel: BusinessLocationEditorViewModel, onClose: (@MainActor () -> Void)? = nil) {
        _viewModel = State(initialValue: viewModel)
        self.onClose = onClose
    }

    var body: some View {
        FormShell(
            title: viewModel.isNew ? "Add a location" : "Location",
            rightActionLabel: nil,
            isValid: true,
            isDirty: viewModel.hasChanges,
            isSaving: viewModel.isSaving || viewModel.isSavingHours,
            onClose: close,
            onCommit: {},
            content: { content }
        )
        .overlay(alignment: .bottom) { toast }
        .task {
            suggestions.findNear()
            await viewModel.load()
        }
        .onChange(of: viewModel.isRemoved) { _, gone in if gone { close() } }
        .alert("Location removed", isPresented: .constant(viewModel.leftToDo != nil), presenting: viewModel.leftToDo) { _ in
            Button("OK") { viewModel.finishRemoval() }
        } message: { Text($0) }
        .hasUnsavedChanges(viewModel.hasChanges)
        .interactiveDismissDisabled(viewModel.hasChanges || viewModel.isSaving || viewModel.isSavingHours)
        .sheet(item: $holiday) { draft in
            HolidayHoursSheet(draft: draft, viewModel: viewModel)
        }
        .accessibilityIdentifier("locationEditor")
    }

    // Asked at the switch and the button that ask.

    private func streetQuestion(_ place: DialogPlace) -> LocationStreetQuestion {
        LocationStreetQuestion(isAsked: $confirmsStreet, place: place) { viewModel.form.showsStreet = true }
    }

    private func removalQuestion(_ place: DialogPlace) -> LocationRemovalQuestion {
        LocationRemovalQuestion(isAsked: $confirmsRemoval, isMain: viewModel.saved.isMain, place: place) {
            Task { await viewModel.remove() }
        }
    }

    private func close() {
        if let onClose {
            onClose()
        } else {
            dismiss()
        }
    }

    @ViewBuilder private var content: some View {
        switch viewModel.phase {
        case .loading:
            // Two groups on a big screen: they stand in the form's columns, as the fields will.
            ForEach(WideLayout.isBigScreen ? [0, 1] : [0], id: \.self) { _ in
                VStack(spacing: Spacing.s3) {
                    ForEach(0..<4, id: \.self) { _ in Shimmer(height: 56, cornerRadius: Radii.lg) }
                }
                .padding(.horizontal, Spacing.s4)
                .formColumnGroup()
            }
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load this location",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.load() }
            )
        case .ready:
            address
            kind
            save
            if !viewModel.isNew {
                LocationHoursSection(viewModel: viewModel)
                LocationHolidaySection(viewModel: viewModel) { holiday = $0 }
                if viewModel.canRemove {
                    Button { confirmsRemoval = true } label: {
                        Text("Remove this location")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.Color.error)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .contentShape(Rectangle())
                            .pointerRowHover(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .disabled(viewModel.isSaving)
                    .accessibilityIdentifier("locationEditor.remove")
                    .dialogsOpenHere { $0.modifier(removalQuestion(.button("remove"))) }
                }
            }
        }
    }

    // MARK: - Where it is

    private var address: some View {
        FormFieldGroup("Where it is") {
            PantopusTextField("Name", text: $viewModel.form.label, placeholder: "Main shop", identifier: "locationEditor.label")
            PantopusTextField(
                "Street address",
                text: street,
                isRequired: true,
                contentType: .streetAddressLine1,
                identifier: "locationEditor.street"
            )
            AddressSuggestionList(suggestions: suggestions, identifier: "locationEditor.suggestion") { suggestion in
                Task { if let picked = await suggestions.choose(suggestion) { viewModel.picked(picked) } }
            }
            PantopusTextField("Suite or unit", text: $viewModel.form.suite, identifier: "locationEditor.suite")
            PantopusTextField("City", text: $viewModel.form.city, isRequired: true, identifier: "locationEditor.city")
            HStack(alignment: .top, spacing: Spacing.s2) {
                PantopusTextField("State", text: $viewModel.form.state, identifier: "locationEditor.state")
                PantopusTextField(
                    "ZIP",
                    text: $viewModel.form.zip,
                    keyboardType: .numberPad,
                    identifier: "locationEditor.zip"
                )
            }
            PantopusTextField(
                "Phone for this location",
                text: $viewModel.form.phone,
                keyboardType: .phonePad,
                contentType: .telephoneNumber,
                identifier: "locationEditor.phone"
            )
            // There is always a main one: it stops being it when another one starts.
            toggle("Main location", detail: "Its address and hours lead your page.", isOn: $viewModel.form.isMain)
                .disabled(viewModel.saved.isMain)
                .accessibilityIdentifier("locationEditor.primary")
        }
        .disabled(!viewModel.canEdit || viewModel.isSaving)
    }

    private var street: Binding<String> {
        Binding(
            get: { viewModel.form.street },
            set: { text in
                guard text != viewModel.form.street else { return }
                viewModel.form.street = text
                suggestions.textChanged(text)
            }
        )
    }

    // MARK: - What customers see

    private var kind: some View {
        FormFieldGroup("What customers see") {
            if viewModel.form.kind == nil {
                Text("Pick one. It decides whether your street shows on your page.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(BusinessPlaceKind.offered) { kind in
                kindRow(kind)
            }
            if viewModel.form.kind == .home {
                toggle(
                    "Show my street address",
                    detail: "Off: customers see your city and a spot nearby.",
                    isOn: Binding(
                        get: { viewModel.form.showsStreet },
                        set: { if $0 { confirmsStreet = true } else { viewModel.form.showsStreet = false } }
                    )
                )
                .accessibilityIdentifier("locationEditor.showExact")
                .background(alignment: .trailing) {
                    // As wide as the switch, so the question points at it and not at the middle of the row.
                    Color.clear
                        .frame(width: 56)
                        .dialogsOpenHere { $0.modifier(streetQuestion(.button("street"))) }
                }
            }
            if viewModel.form.kind == .home || viewModel.form.kind == .travels {
                PantopusTextField(
                    "Miles you travel",
                    text: Binding(
                        get: { viewModel.form.miles },
                        set: { viewModel.form.miles = String($0.filter(\.isNumber).prefix(3)) }
                    ),
                    placeholder: "15",
                    keyboardType: .numberPad,
                    identifier: "locationEditor.miles"
                )
            }
        }
        .disabled(!viewModel.canEdit || viewModel.isSaving)
    }

    private func kindRow(_ kind: BusinessPlaceKind) -> some View {
        let isPicked = viewModel.form.kind == kind
        return Button { viewModel.pick(kind) } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Circle()
                    .strokeBorder(isPicked ? Theme.Color.business : Theme.Color.appBorderStrong, lineWidth: isPicked ? 6 : 1.5)
                    .frame(width: 20, height: 20)
                VStack(alignment: .leading, spacing: 1) {
                    Text(kind.title)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(kind.detail)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerRowHover(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isPicked ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("locationEditor.kind.\(kind.rawValue)")
    }

    private func toggle(_ title: String, detail: String, isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(detail)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .tint(Theme.Color.business)
    }

    private var save: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let error = viewModel.error {
                Text(error)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("locationEditor.error")
            }
            if viewModel.canEdit {
                PrimaryButton(
                    title: viewModel.isNew ? "Add location" : "Save location",
                    isLoading: viewModel.isSaving,
                    isEnabled: viewModel.canSave
                ) {
                    Keyboard.close()
                    suggestions.dismiss()
                    await viewModel.save()
                }
                // In two columns it spans both: a button's width, not a banner's.
                .padBottomActionWidth()
                .accessibilityIdentifier("locationEditor.save")
            } else {
                Text("You can see this location but not change it.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(.horizontal, Spacing.s4)
    }

    @ViewBuilder private var toast: some View {
        if let message = viewModel.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s8)
                .dismissToast(after: message, minimum: 2.5) { viewModel.toast = nil }
        }
    }
}

/// Asked before a home's street goes on the page.
private struct LocationStreetQuestion: ViewModifier {
    @Binding var isAsked: Bool
    let place: DialogPlace
    let onShow: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Show your home address?",
            isPresented: place.isPresented(isAsked ? "street" : nil) { isAsked = false },
            titleVisibility: .visible
        ) {
            Button("Show it") { onShow() }
            Button("Keep it private", role: .cancel) {}
        } message: {
            Text("Anyone who opens your page will see your street and an exact pin on the map.")
        }
    }
}

/// Asked before a location comes off the page.
private struct LocationRemovalQuestion: ViewModifier {
    @Binding var isAsked: Bool
    let isMain: Bool
    let place: DialogPlace
    let onRemove: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Remove this location?",
            isPresented: place.isPresented(isAsked ? "remove" : nil) { isAsked = false },
            titleVisibility: .visible
        ) {
            Button("Remove", role: .destructive) { onRemove() }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text("It comes off your page, with its hours." + (isMain ? " Another location becomes your main one." : ""))
        }
    }
}
