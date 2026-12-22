//
//  LogMaintenancePreview.swift
//  Pantopus
//
//  The maintenance entry being written, beside its fields on a big screen (`FormShell.livePreview`): the page the
//  household opens from the log, drawn by that page's own parts, filling in while the person types.
//

import SwiftUI

struct LogMaintenancePreview: View {
    let viewModel: LogMaintenanceFormViewModel

    var body: some View {
        let entry = viewModel.entryAsTyped
        // Nothing, not even the heading, for an entry that couldn't be read.
        if entry != nil || viewModel.submitError == nil {
            HomeFormPreview(
                title: "How it reads in the log",
                caption: entry?.status == "completed" ? "It stands under Completed in the maintenance log." : nil,
                identifier: "logMaintenancePreview"
            ) {
                if let entry {
                    MaintenanceEntryPicture(task: entry, draft: viewModel.extras)
                } else {
                    Shimmer(height: 110, cornerRadius: Radii.lg)
                    Shimmer(height: 220, cornerRadius: Radii.lg)
                }
            }
        }
    }
}
