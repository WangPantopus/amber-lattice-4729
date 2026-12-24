//
//  AddBillPreview.swift
//  Pantopus
//
//  The bill being added or edited, as its row in Bills will look, beside the wizard's step on a big screen
//  (`WizardShell.livePreview`). Drawn by the list's own row from what is typed so far.
//

import SwiftUI

struct AddBillPreview: View {
    let viewModel: AddBillWizardViewModel

    var body: some View {
        HomeFormPreview(
            title: viewModel.currentStep == .success ? "Your bill" : "Preview",
            caption: viewModel.currentStep == .success
                ? "Its row in Bills."
                : "Its row in Bills. It updates as you fill it in.",
            identifier: "addBillPreview"
        ) {
            ListRowCard(row: row)
                .redacted(reason: viewModel.isLoadingExisting ? .placeholder : [])
                // A picture of the row, not the row: nothing opens.
                .allowsHitTesting(false)
                .accessibilityElement(children: .combine)
                .accessibilityHidden(viewModel.isLoadingExisting)
            HStack(spacing: Spacing.s2) {
                Icon(viewModel.schedule == .oneTime ? .clock : .arrowsRepeat, size: 16, color: Theme.Color.appTextSecondary)
                Text(viewModel.schedule.label)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appText)
            }
            .accessibilityElement(children: .combine)
        }
    }

    private var row: RowModel {
        let projection = BillsListViewModel.project(bill: viewModel.previewBill, now: Date())
        return RowModel(
            id: "preview",
            title: projection.payee,
            subtitle: projection.subtitle,
            template: .statusChip,
            leading: .typeIcon(
                projection.category.icon,
                background: projection.category.background,
                foreground: projection.category.foreground
            ),
            trailing: .amountWithChip(
                amount: projection.amount,
                chipText: projection.chipText,
                chipVariant: projection.chipVariant,
                chipIcon: projection.chipIcon
            ),
            onTap: {},
            inlineChip: projection.inlineChip,
            highlight: projection.highlight
        )
    }
}
