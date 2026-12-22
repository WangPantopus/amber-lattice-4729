//
//  CreateBusinessPreview.swift
//  Pantopus
//
//  The page being made, beside the create steps on a big screen: it fills in
//  as the owner types, picks a category, sets the week and chooses a logo.
//

import SwiftUI

struct CreateBusinessPreview: View {
    let viewModel: CreateBusinessWizardViewModel
    @State private var logo: UIImage?

    var body: some View {
        BusinessPagePreview(
            title: "Your page so far",
            page: viewModel.pageSoFar,
            logo: viewModel.logoPick == nil ? nil : logo,
            stage: viewModel.currentStep
        )
        .task(id: viewModel.logoPick?.fileName) { logo = await Self.thumbnail(viewModel.logoPick?.data) }
    }

    /// The logo at the size it is drawn: the picked photo can be many megabytes, and this redraws as someone types.
    private static func thumbnail(_ data: Data?) async -> UIImage? {
        guard let data, let image = UIImage(data: data) else { return nil }
        let short = min(image.size.width, image.size.height)
        guard short > 240 else { return image }
        let size = CGSize(width: image.size.width * 240 / short, height: image.size.height * 240 / short)
        return await image.byPreparingThumbnail(ofSize: size) ?? image
    }
}

extension CreateBusinessWizardViewModel {
    /// What the page would show if it were made now.
    var pageSoFar: BusinessPageSoFar {
        var page = BusinessPageSoFar()
        page.name = BusinessPageSoFar.trimmed(businessName)
        page.handle = cleanedUsername
        page.categories = categoryName.map { [$0] } ?? []
        page.about = BusinessPageSoFar.trimmed(descriptionText)
        guard !locationSkipped else { return page }
        page.locality = BusinessPageSoFar.locality(city: city, state: state)
        page.place = BusinessPageSoFar.place(locality: page.locality, street: address)
        // Hours are saved with the address, so they show once there is one.
        if hasLocation, !hoursSkipped {
            page.hours = BusinessPageSoFar.week(
                hours.filter { !$0.isClosed }.map { .init(day: $0.dayOfWeek, open: $0.openTime, close: $0.closeTime) }
            )
        }
        return page
    }
}

// MARK: - Steps listed beside the wizard on a big screen

extension CreateBusinessWizardViewModel: WizardStepNaming {
    /// The steps' short names, listed down the left of the wizard on a big screen (`WizardShell`).
    var stepNames: [String] {
        Self.stepNameList
    }

    private static let stepNameList = ["What you do", "Basic info", "Location, hours & logo", "Confirm"]

    /// The location skipped and no logo: nothing was done on the third step, so the list doesn't tick it.
    var skippedSteps: Set<Int> {
        locationSkipped && logoPick == nil ? [3] : []
    }
}
