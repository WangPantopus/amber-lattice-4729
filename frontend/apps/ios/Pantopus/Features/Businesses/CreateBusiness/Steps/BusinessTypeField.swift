//
//  BusinessTypeField.swift
//  Pantopus
//
//  The legal kind of business (`business_type`), picked by name: the create
//  wizard's Basic info step and the business page editor both use it. The
//  server accepts only `BusinessEntityType`'s keys, so a menu of them stands in
//  for free text.
//

import SwiftUI

struct BusinessTypeField: View {
    /// nil when the stored key is one the app doesn't know: the box asks for a choice.
    let selection: BusinessEntityType?
    var isDirty = false
    var identifier = "businessTypeField"
    let onPick: (BusinessEntityType) -> Void

    private var pickedType: Binding<BusinessEntityType?> {
        Binding(
            get: { selection },
            set: { if let type = $0 { onPick(type) } }
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(spacing: Spacing.s1) {
                Text("Business type")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if isDirty {
                    Circle()
                        .fill(Theme.Color.warningSolid)
                        .frame(width: 6, height: 6)
                        .accessibilityHidden(true)
                }
            }
            .accessibilityHidden(true)
            Menu {
                // An inline picker marks the chosen type the system's way; each row's second line is its description.
                Picker("Business type", selection: pickedType) {
                    ForEach(BusinessEntityType.allCases) { type in
                        VStack {
                            Text(type.label)
                            Text(type.detail)
                        }
                        .tag(Optional(type))
                        .accessibilityIdentifier("\(identifier).\(type.rawValue)")
                    }
                }
                .pickerStyle(.inline)
            } label: {
                HStack(spacing: Spacing.s2) {
                    Text(selection?.label ?? "Choose a type")
                        .font(Theme.Font.body)
                        .foregroundStyle(selection == nil ? Theme.Color.appTextMuted : Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.chevronDown, size: 16, color: Theme.Color.appTextSecondary)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .pointerLift(cornerRadius: Radii.md)
                .contentShape(Rectangle())
            }
            .accessibilityLabel("Business type")
            .accessibilityValue(selection?.label ?? "Not chosen")
            .accessibilityIdentifier(identifier)
            if let selection {
                Text(selection.detail)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityHidden(true)
            }
        }
    }
}

#Preview {
    VStack(spacing: Spacing.s4) {
        BusinessTypeField(selection: .homeService) { _ in }
        BusinessTypeField(selection: nil) { _ in }
    }
    .padding()
    .background(Theme.Color.appBg)
}
