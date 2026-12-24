//
//  PropertyCorrectionView.swift
//  Pantopus
//
//  A13 — Request property correction wizard. Mirrors Android
//  `PropertyCorrectionScreen`.
//

import SwiftUI

public struct PropertyCorrectionView: View {
    @State private var field = "bedrooms"
    @State private var source = "county"
    @State private var note = ""

    private let onBack: @MainActor () -> Void

    private static let fields = ["bedrooms", "bathrooms", "sqft", "year_built", "address"]
    private static let sources = ["county", "owner", "unsure"]

    public init(
        homeId _: String,
        onBack: @escaping @MainActor () -> Void
    ) {
        self.onBack = onBack
    }

    public var body: some View {
        FormShell(
            title: "Request correction",
            leading: .back,
            rightActionLabel: "Send",
            // No correction endpoint exists yet — the action stays disabled
            // instead of faking a send.
            isValid: PropertyCorrectionViewModel.isSubmissionAvailable,
            isDirty: false,
            onClose: onBack,
            onCommit: {},
            content: { formBody }
        )
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("propertyCorrection")
    }

    /// On a big screen the form shell stands field groups side by side (`FormColumnsStack`), so an iPad and a Duo give it this
    /// page's parts one by one; in a stack of their own they would stay one column. iPhones keep that stack.
    @ViewBuilder private var formBody: some View {
        if WideLayout.mayBeBigScreen {
            parts
        } else {
            VStack(alignment: .leading, spacing: Spacing.s4) { parts }
                .padding(Spacing.s4)
        }
    }

    @ViewBuilder private var parts: some View {
        Text(PropertyCorrectionViewModel.unavailableNotice)
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.warning)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("propertyCorrectionUnavailable")
            .modifier(CorrectionPart(place: .first, isWords: true))
        Text(
            "Tell us what's wrong with the property record. " +
                "We'll review against county data and owner-confirmed facts."
        )
        .pantopusTextStyle(.small)
        .foregroundStyle(Theme.Color.appTextSecondary)
        .fixedSize(horizontal: false, vertical: true)
        .modifier(CorrectionPart(isWords: true))

        FormFieldGroup("Which field looks wrong?") {
            chipRow(options: Self.fields, selected: field) { field = $0 }
        }
        .modifier(CorrectionPart())

        FormFieldGroup("Which source should we trust?") {
            chipRow(options: Self.sources, selected: source) { source = $0 }
        }
        .modifier(CorrectionPart())

        FormFieldGroup("What should it say?") {
            PantopusTextField(
                "Details",
                text: $note,
                placeholder: "Describe the correct value and any context…",
                // Lands on the field itself so it matches Android's
                // `fieldTestTag` rather than the wrapping stack.
                identifier: "propertyCorrection_note"
            )
        }
        .modifier(CorrectionPart(place: .last))
    }

    private func chipRow(
        options: [String],
        selected: String,
        onSelect: @escaping (String) -> Void
    ) -> some View {
        LazyVGrid(
            columns: [GridItem(.adaptive(minimum: 100), spacing: Spacing.s2)],
            spacing: Spacing.s2
        ) {
            ForEach(options, id: \.self) { option in
                Button {
                    onSelect(option)
                } label: {
                    Text(option.replacingOccurrences(of: "_", with: " "))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(selected == option ? Theme.Color.primaryInkStrong : Theme.Color.appTextSecondary)
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, Spacing.s2)
                        .frame(maxWidth: .infinity)
                        .background(selected == option ? Theme.Color.primary50 : Theme.Color.appSurface)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                                .stroke(
                                    selected == option ? Theme.Color.primary200 : Theme.Color.appBorder,
                                    lineWidth: 1
                                )
                        )
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .pointerCardHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// The distances of one part of the page, on an iPad and a Duo. Open, they are the shared form's. Closed, the Duo has the
/// iPhone's: that page's own stack stands 16 pt in from the form's edges, its parts 16 pt apart where the form's are 20.
private struct CorrectionPart: ViewModifier {
    enum Place {
        case first, middle, last
    }

    var place: Place = .middle
    /// Words have no side padding of their own; a field group has.
    var isWords = false

    func body(content: Content) -> some View {
        let isClosedDuo = WideLayout.mayBeBigScreen && !WideLayout.isBigScreen
        let isWide = WideLayout.isBigScreen
        content
            .padding(.horizontal, isClosedDuo || (isWide && isWords) ? Spacing.s4 : Spacing.s0)
            .padding(.top, isClosedDuo ? (place == .first ? Spacing.s4 : Spacing.s4 - Spacing.s5) : Spacing.s0)
            .padding(.bottom, isClosedDuo && place == .last ? Spacing.s4 : Spacing.s0)
    }
}
