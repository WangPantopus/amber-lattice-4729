//
//  AddEmergencyInfoPreview.swift
//  Pantopus
//
//  The emergency item being written, beside its fields on a big screen (`FormShell.livePreview`): the page the household
//  opens from Emergency info, drawn by that page's own parts, so whoever writes it sees what is read in a hurry.
//

import SwiftUI

struct AddEmergencyInfoPreview: View {
    let viewModel: AddEmergencyInfoFormViewModel
    /// The title field's own example, for as long as nothing is typed.
    let example: String
    /// "Last updated" is when it is saved: about now.
    @State private var openedAt = Date()

    var body: some View {
        let title = viewModel.titleField.value.trimmingCharacters(in: .whitespacesAndNewlines)
        HomeFormPreview(
            title: "How it reads in Emergency info",
            caption: "Shared with household members.",
            identifier: "addEmergencyInfoPreview"
        ) {
            EmergencyItemPicture(
                draft: EmergencyFormDraft(
                    id: "item-as-typed",
                    category: viewModel.category,
                    title: title.isEmpty ? example : title,
                    severity: viewModel.severity,
                    details: viewModel.detailsField.value.trimmingCharacters(in: .whitespacesAndNewlines),
                    verifiedByUserId: viewModel.verifiedByUserId,
                    lastUpdated: openedAt
                ),
                titleIsExample: title.isEmpty
            )
        }
    }
}
