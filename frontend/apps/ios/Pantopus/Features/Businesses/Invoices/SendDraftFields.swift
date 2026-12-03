//
//  SendDraftFields.swift
//  Pantopus
//
//  The fields a named invoice and a pay-link share in the Send sheet: line
//  items (description · dollars · quantity), an optional sales tax and
//  "Accept tips" (while the business's tips switch is on), a due date from
//  the native date picker, and a memo. Dollars stay text here; the view-model
//  parses them into integer cents when it sends.
//

import SwiftUI

@MainActor
struct SendDraftFields: View {
    @Bindable var viewModel: BusinessSendViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            lineItemsSection
            if viewModel.offersTipsAndTax {
                PantopusTextField(
                    "Sales tax (optional)",
                    text: $viewModel.taxText,
                    placeholder: "0.00",
                    keyboardType: .decimalPad,
                    identifier: "createInvoice.tax",
                    leadingText: "$"
                )
                tipsToggle
            }
            dueDateField
            PantopusTextField(
                "Memo (optional)",
                text: $viewModel.memo,
                placeholder: "Note to recipient…",
                identifier: "createInvoice.memo"
            )
        }
    }

    // MARK: - Line items

    private var lineItemsSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            overline("LINE ITEMS")

            ForEach($viewModel.lineItems) { $item in
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    HStack(spacing: Spacing.s2) {
                        PantopusTextField(
                            "Description",
                            text: $item.description,
                            placeholder: "What are you billing for?",
                            identifier: "createInvoice.lineDescription"
                        )
                        if viewModel.lineItems.count > 1 {
                            Button { viewModel.removeLineItem(id: item.id) } label: {
                                Icon(.trash2, size: 16, color: Theme.Color.error)
                            }
                            .buttonStyle(.plain)
                            .padding(.top, 18)
                            .accessibilityLabel("Remove line item")
                            .accessibilityIdentifier("createInvoice.removeLineItem")
                        }
                    }
                    HStack(spacing: Spacing.s2) {
                        PantopusTextField(
                            "Amount",
                            text: $item.amount,
                            placeholder: "0.00",
                            keyboardType: .decimalPad,
                            identifier: "createInvoice.lineAmount",
                            leadingText: "$"
                        )
                        PantopusTextField(
                            "Qty",
                            text: $item.quantity,
                            placeholder: "1",
                            keyboardType: .numberPad,
                            identifier: "createInvoice.lineQuantity"
                        )
                        .frame(width: 84)
                    }
                }
                .padding(Spacing.s3)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
            }

            Button { viewModel.addLineItem() } label: {
                HStack(spacing: Spacing.s1) {
                    Icon(.plusCircle, size: 16, color: Theme.Color.business)
                    Text("Add line item")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.business)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("createInvoice.addLineItem")
        }
    }

    // MARK: - Tips and due date

    private var tipsToggle: some View {
        Toggle(isOn: $viewModel.tipsOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Accept tips")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text("The customer can add a tip when they pay, or choose no tip.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(Theme.Color.business)
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("createInvoice.tips")
    }

    private var dueDateField: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Toggle(isOn: $viewModel.hasDueDate) {
                Text("Due date")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.business)
            .accessibilityIdentifier("createInvoice.dueDateToggle")
            if viewModel.hasDueDate {
                DatePicker(
                    "Due",
                    selection: $viewModel.dueDate,
                    in: Calendar.current.startOfDay(for: Date())...,
                    displayedComponents: .date
                )
                .datePickerStyle(.compact)
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .tint(Theme.Color.business)
                .accessibilityIdentifier("createInvoice.dueDate")
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private func overline(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 10.5, weight: .bold))
            .tracking(0.8)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }
}
