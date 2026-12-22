//
//  LogPackagePreview.swift
//  Pantopus
//
//  The package being logged, beside its form on a big screen: the row the household will see in Packages, drawn by the
//  list's own code, filling in while the person types.
//

import SwiftUI

struct LogPackagePreview: View {
    let viewModel: LogPackageViewModel

    var body: some View {
        HomeFormPreview(
            title: "How it shows in Packages",
            caption: "Everyone in the household who can open Packages sees it under Expected until someone marks it picked up.",
            identifier: "logPackagePreview"
        ) {
            let projection = PackagesListViewModel.project(package: viewModel.draft, currentUserId: nil) { _ in nil }
            ListRowCard(row: PackagesListViewModel.rowModel(id: viewModel.draft.id, projection: projection) {})
                // A picture of the row, not the row: nothing opens.
                .allowsHitTesting(false)
                .accessibilityElement(children: .combine)
        }
    }
}

extension LogPackageViewModel {
    /// What is typed, as the package the server will make of it: expected, as it stores a new one.
    var draft: PackageDTO {
        PackageDTO(
            id: "draft",
            homeId: "",
            carrier: carrier,
            trackingNumber: trackingNumber,
            description: description,
            deliveryInstructions: deliveryInstructions,
            status: "expected"
        )
    }
}
