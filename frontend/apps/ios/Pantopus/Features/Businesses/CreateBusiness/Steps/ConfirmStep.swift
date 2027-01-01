//
//  ConfirmStep.swift
//  Pantopus
//
//  Create Business step 4 — review summary + Confirm CTA (wired in the
//  wizard chrome via create-full).
//

import SwiftUI

struct ConfirmStep: View {
    @Bindable var viewModel: CreateBusinessWizardViewModel

    var body: some View {
        BusinessIdentityChip()
        HeadlineBlock(
            "Confirm and create",
            subtitle: "Publish takes your business live. Save as draft keeps it hidden until you're ready."
        )
        ReviewSummaryBlock(summaryRows)
        if let warning = viewModel.logoUploadWarning {
            Text(warning)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.warning)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("createBusinessLogoWarning")
        }
        if let submitError = viewModel.submitError, viewModel.currentStep == .confirm {
            CreateBusinessSubmitError(message: submitError)
        }
    }

    private var summaryRows: [ReviewSummaryRow] {
        var rows: [ReviewSummaryRow] = [
            ReviewSummaryRow(label: "Category", value: viewModel.categoryName ?? "—"),
            ReviewSummaryRow(label: "Business type", value: viewModel.businessType.label),
            ReviewSummaryRow(
                label: "Name",
                value: viewModel.businessName.trimmingCharacters(in: .whitespacesAndNewlines)
            ),
            ReviewSummaryRow(label: "Username", value: "@\(viewModel.cleanedUsername)"),
            ReviewSummaryRow(
                label: "Email",
                value: viewModel.email.trimmingCharacters(in: .whitespacesAndNewlines)
            )
        ]
        let desc = viewModel.descriptionText.trimmingCharacters(in: .whitespacesAndNewlines)
        if !desc.isEmpty {
            rows.append(ReviewSummaryRow(label: "Description", value: desc))
        }
        let locationValue: String = {
            guard viewModel.hasLocation else { return "Not set" }
            let street = viewModel.address.trimmingCharacters(in: .whitespacesAndNewlines)
            let suite = viewModel.suite.trimmingCharacters(in: .whitespacesAndNewlines)
            let city = viewModel.city.trimmingCharacters(in: .whitespacesAndNewlines)
            return [street, suite, city].filter { !$0.isEmpty }.joined(separator: ", ")
        }()
        rows.append(ReviewSummaryRow(label: "Location", value: locationValue))
        rows.append(
            ReviewSummaryRow(
                label: "Hours",
                value: hoursSummary
            )
        )
        rows.append(
            ReviewSummaryRow(
                label: "Logo",
                value: viewModel.logoPick != nil && !viewModel.logoSkipped ? "Selected" : "Not set"
            )
        )
        return rows
    }

    private var hoursSummary: String {
        guard viewModel.hasLocation, !viewModel.hoursSkipped else { return "Not set" }
        let rows = viewModel.hours.map { day in
            let hours = [day.openTime, day.closeTime].map(BusinessHolidayRow.clock).joined(separator: " – ")
            let time = day.isClosed ? "Closed" : hours
            return "\(day.shortLabel): \(time)"
        }
        return rows.joined(separator: "\n")
    }
}
