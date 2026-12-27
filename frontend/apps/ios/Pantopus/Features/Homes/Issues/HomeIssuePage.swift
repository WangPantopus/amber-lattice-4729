//
//  HomeIssuePage.swift
//  Pantopus
//
//  One Home issue, open beside the list on a big screen (`ListOfRowsView.opensBeside`): all of its words, which a row
//  cuts, its dates, and the next step under them. It stays open when that step moves the issue to another tab. Phones,
//  the closed Duo and narrow windows keep the list, whose rows carry the same steps.
//

import SwiftUI

struct HomeIssuePage: View {
    let viewModel: HomeIssuesListViewModel
    let issueId: String

    @Environment(\.besideList) private var besideList
    @State private var isSaving = false

    var body: some View {
        let issue = viewModel.issue(issueId)
        // What is wrong, and past it its dates and what to do about it.
        TwoPartPage {
            if let issue {
                words(issue)
            }
        } rest: {
            if let issue {
                KeyFactsPanel(rows: HomeIssuesListViewModel.facts(issue))
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("homeIssuePage_facts")
                steps(issue)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeIssuePage")
    }

    @ViewBuilder private func words(_ issue: HomeIssueDTO) -> some View {
        let shown = HomeIssuesListViewModel.project(issue: issue)
        VStack(alignment: .leading, spacing: Spacing.s3) {
            StatusChip(shown.chipText, variant: shown.chipVariant, icon: shown.chipIcon)
            Text(shown.title)
                .pantopusTextStyle(.h2)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
        }
        let description = issue.description?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !description.isEmpty {
            Text(description)
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .homeFormPreviewCard()
                .accessibilityIdentifier("homeIssuePage_description")
        }
    }

    /// The row's own steps, for someone who may take them.
    @ViewBuilder private func steps(_ issue: HomeIssueDTO) -> some View {
        let status = HomeIssuesListViewModel.chipStatus(for: issue)
        if viewModel.canUpdate, status != .completed, status != .dismissed {
            VStack(spacing: Spacing.s3) {
                switch status {
                case .open:
                    step("Mark as scheduled", to: "scheduled")
                case .scheduled, .inProgress:
                    step("Mark complete", to: "resolved")
                case .completed, .dismissed, .unknown:
                    EmptyView()
                }
                DestructiveButton(title: "Dismiss", isEnabled: !isSaving) {
                    viewModel.pendingEvent = .confirmDismiss(issueId: issueId, title: issue.title)
                }
                .accessibilityIdentifier("homeIssuePage_dismiss")
            }
        }
    }

    private func step(_ title: String, to status: String) -> some View {
        PrimaryButton(title: title, isLoading: isSaving) {
            isSaving = true
            if let saved = await viewModel.saveStatus(issueId: issueId, status: status) {
                viewModel.keep(saved)
                // Before the rows are read again, so the page isn't closed with the row that leaves this tab.
                besideList?.itemChanged()
                // The next step stands in this button's place now: the rest of a double tap isn't meant for it.
                try? await Task.sleep(for: .milliseconds(700))
            }
            isSaving = false
        }
        .accessibilityIdentifier("homeIssuePage_step")
    }
}

extension HomeIssuesListViewModel {
    /// How bad an issue is, what it may cost and its dates, in the order the page lists them. The dates say their year,
    /// which a row leaves out.
    static func facts(_ issue: HomeIssueDTO) -> [KeyFactRow] {
        let facts: [(String, String?)] = [
            ("Severity", saidSeverity(issue)),
            ("Estimate", issue.estimatedCost?.formatted(.currency(code: "USD"))),
            ("Reported", formatDateShort(iso: issue.createdAt, format: "MMM d, yyyy")),
            ("Resolved", formatDateShort(iso: issue.resolvedAt, format: "MMM d, yyyy"))
        ]
        return facts.compactMap { label, value in value.map { KeyFactRow(id: label, label: label, value: $0) } }
    }
}
