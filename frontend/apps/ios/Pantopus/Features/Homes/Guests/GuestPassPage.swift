//
//  GuestPassPage.swift
//  Pantopus
//
//  One guest pass, open beside the list on a big screen (`ListOfRowsView.opensBeside`): when it works, how often the
//  link was opened and what it shows, with Revoke under it. Phones, the closed Duo and narrow windows keep the list,
//  whose row revokes in place.
//

import SwiftUI

struct GuestPassPage: View {
    let viewModel: GuestPassesListViewModel
    let passId: String

    var body: some View {
        let pass = viewModel.pass(passId)
        // When it works and how often it was opened, and past it what its link shows.
        TwoPartPage(isOn: pass.map { !Self.included($0).isEmpty } ?? false) {
            if let pass {
                header(pass, label: GuestPassesListViewModel.displayLabel(pass), isCurrent: viewModel.isCurrent(pass))
                KeyFactsPanel(rows: GuestPassesListViewModel.facts(pass))
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("guestPassPage_facts")
            }
        } rest: {
            if let pass {
                sections(pass)
                if viewModel.isCurrent(pass) {
                    DestructiveButton(title: "Revoke pass") {
                        viewModel.pendingEvent = .confirmRevoke(
                            passId: passId,
                            label: GuestPassesListViewModel.displayLabel(pass)
                        )
                    }
                    .accessibilityIdentifier("guestPassPage_revoke")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("guestPassPage")
    }

    /// What the pass's link shows, of what a pass can show.
    private static func included(_ pass: GuestPassDTO) -> [ChipPicker.Option] {
        AddGuestSampleData.sectionOptions.filter { pass.includedSections?.contains($0.id) == true }
    }

    private func header(_ pass: GuestPassDTO, label: String, isCurrent: Bool) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(.keyRound, size: 26, color: isCurrent ? Theme.Color.home : Theme.Color.appTextSecondary)
                .frame(width: 52, height: 52)
                .background(
                    isCurrent ? Theme.Color.homeBg : Theme.Color.appSurfaceSunken,
                    in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                )
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(label)
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(GuestPassesListViewModel.kindLabel(pass.kind))
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if isCurrent {
                    let hasStarted = viewModel.hasStarted(pass)
                    StatusChip(hasStarted ? "Active" : "Scheduled", variant: hasStarted ? .home : .info)
                } else {
                    StatusChip(GuestPassesListViewModel.pastStatusLabel(pass), variant: .neutral)
                }
            }
        }
    }

    @ViewBuilder private func sections(_ pass: GuestPassDTO) -> some View {
        let included = Self.included(pass)
        if !included.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("What the link shows")
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                ForEach(included, id: \.id) { section in
                    HStack(spacing: Spacing.s3) {
                        if let icon = section.icon {
                            Icon(icon, size: 18, color: Theme.Color.appTextSecondary)
                                .frame(width: 24, height: 24)
                        }
                        Text(section.label)
                            .pantopusTextStyle(.body)
                            .foregroundStyle(Theme.Color.appText)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .homeFormPreviewCard()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("guestPassPage_sections")
        }
    }
}

extension GuestPassesListViewModel {
    /// A pass's dates and how often its link was opened, in the order the page lists them.
    static func facts(_ pass: GuestPassDTO) -> [KeyFactRow] {
        let views = pass.viewCount ?? 0
        let opened = pass.maxViews.map { "\(views) of \($0) times" } ?? (views == 1 ? "1 time" : "\(views) times")
        let facts: [(String, String?)] = [
            ("Starts", day(pass.startAt)),
            ("Ends", pass.endAt == nil ? "No expiry" : day(pass.endAt)),
            ("Revoked", day(pass.revokedAt)),
            ("Link opened", opened),
            ("Last opened", day(pass.lastViewedAt)),
            ("Created", day(pass.createdAt))
        ]
        return facts.compactMap { label, value in value.map { KeyFactRow(id: label, label: label, value: $0) } }
    }

    private static func day(_ stamp: String?) -> String? {
        stamp.flatMap(parseISO)?.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().hour().minute())
    }
}
