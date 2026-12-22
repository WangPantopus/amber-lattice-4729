//
//  AddGuestPreview.swift
//  Pantopus
//
//  The page the guest opens from their pass (web `/guest/:token`) and the message it goes with, beside the form on a
//  big screen (`FormShell.livePreview`). The page's sections are named, not filled in: what each says is the Home's
//  own, and a section with nothing in it doesn't show there.
//

import SwiftUI

struct AddGuestPreview: View {
    let viewModel: AddGuestFormViewModel

    var body: some View {
        HomeFormPreview(
            title: "What your guest gets",
            caption: "Each section shows what your Home has saved for it. An empty one is left out.",
            identifier: "addGuestPreview"
        ) {
            message
            page
        }
    }

    /// The words that go with the link, as the share sheet hands them over.
    private var message: some View {
        Text(
            GuestPassShare(
                id: "preview",
                guestName: viewModel.firstName ?? "",
                urlString: GuestPassShare.url(forToken: "…"),
                note: viewModel.welcomeField.value.trimmingCharacters(in: .whitespacesAndNewlines)
            ).message
        )
        .pantopusTextStyle(.small)
        .foregroundStyle(Theme.Color.appText)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s3)
        .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("addGuestPreview_message")
    }

    private var page: some View {
        VStack(spacing: Spacing.s3) {
            VStack(spacing: Spacing.s2) {
                Icon(.home, size: 28, color: Theme.Color.home)
                Text(viewModel.homeName ?? "Guest Access")
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                Text("Guest Access", style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if viewModel.hasValidDuration {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                        Icon(.clock, size: 12, color: Theme.Color.warning)
                        Text(viewModel.durationHint)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.warning)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.horizontal, Spacing.s2)
                    .padding(.vertical, Spacing.s1)
                    .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.s2)
            ForEach(sections, id: \.id) { section in
                HStack(spacing: Spacing.s3) {
                    if let icon = section.icon {
                        Icon(icon, size: 18, color: Theme.Color.appTextSecondary)
                            .frame(width: 28, height: 28)
                    }
                    Text(section.label)
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appText)
                    Spacer(minLength: Spacing.s0)
                }
                .padding(Spacing.s3)
                .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
        }
        .homeFormPreviewCard()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("addGuestPreview_page")
    }

    /// The picked sections in the page's own order.
    private var sections: [ChipPicker.Option] {
        let order = ["wifi", "parking", "entry_instructions", "house_rules", "trash_day", "local_tips", "emergency"]
        return viewModel.sectionOptions
            .filter { viewModel.selectedSections.contains($0.id) }
            .sorted { (order.firstIndex(of: $0.id) ?? order.count) < (order.firstIndex(of: $1.id) ?? order.count) }
    }
}
