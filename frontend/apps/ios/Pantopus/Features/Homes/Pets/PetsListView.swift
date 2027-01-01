//
//  PetsListView.swift
//  Pantopus
//
//  T5.2.1 — Thin wrapper around `ListOfRowsView`. The data source carries
//  rows + chrome; the view dispatches model `pendingEvent`s to the Add
//  wizard sheet, the Edit wizard sheet (one page for both on the open
//  Duo), and a delete confirm.
//

import SwiftUI

/// Pushed onto the Hub stack from `HomeDashboardView`. Reaches
/// `GET/POST/PUT/DELETE /api/homes/:id/pets`.
public struct PetsListView: View {
    @State private var viewModel: PetsListViewModel
    @State private var addingPet = false
    @State private var editingPet: PetDTO?
    /// The wizard as a page, its steps beside the pet's card (`HomeSheetWay.fillsWindow`).
    @State private var wizardPage: WizardPage?
    @State private var deleteConfirm: DeleteTarget?

    private let homeId: String

    public init(homeId: String) {
        self.homeId = homeId
        _viewModel = State(initialValue: PetsListViewModel(homeId: homeId))
    }

    public var body: some View {
        ListOfRowsView(dataSource: viewModel)
            .opensBeside(placeholder: "Pick a pet to see the vet and the notes here.", icon: .pawPrint) { row in
                AnyView(PetPage(viewModel: viewModel, petId: row.id))
            }
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("petsList")
            .onAppear { Analytics.track(.screenPetsListViewed) }
            .onChange(of: viewModel.pendingEvent) { _, event in
                handle(event)
            }
            .homeFormPage(item: $wizardPage) { page in
                AddPetWizardView(homeId: homeId, existing: page.pet) { saved in
                    wizardPage = nil
                    guard let saved else { return }
                    if page.pet == nil { viewModel.handleCreated(saved) } else { viewModel.handleUpdated(saved) }
                }
            }
            .sheet(isPresented: $addingPet) {
                AddPetWizardView(homeId: homeId) { created in
                    addingPet = false
                    if let created { viewModel.handleCreated(created) }
                }
                // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before.
                .presentationSizingPageOnIPad()
            }
            .sheet(item: $editingPet) { pet in
                AddPetWizardView(homeId: homeId, existing: pet) { updated in
                    editingPet = nil
                    if let updated { viewModel.handleUpdated(updated) }
                }
                // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before.
                .presentationSizingPageOnIPad()
            }
            .alert(
                "Remove pet?",
                isPresented: Binding(
                    get: { deleteConfirm != nil },
                    set: { if !$0 { deleteConfirm = nil } }
                ),
                presenting: deleteConfirm
            ) { target in
                Button("Remove \(target.name)", role: .destructive) {
                    Task { await viewModel.deletePet(petId: target.id) }
                    deleteConfirm = nil
                }
                .accessibilityIdentifier("petsList_deleteConfirm")
                Button("Cancel", role: .cancel) { deleteConfirm = nil }
            } message: { target in
                Text("\(target.name) will be removed from this home.")
            }
    }

    private func handle(_ event: PetsListEvent?) {
        guard let event else { return }
        switch event {
        case .openAdd:
            if HomeSheetWay.fillsWindow { wizardPage = WizardPage(pet: nil) } else { addingPet = true }
        case let .openEdit(petId):
            if let pet = viewModel.cachedPet(withId: petId) {
                if HomeSheetWay.fillsWindow { wizardPage = WizardPage(pet: pet) } else { editingPet = pet }
            }
        case let .confirmDelete(petId, name):
            deleteConfirm = DeleteTarget(id: petId, name: name)
        }
        viewModel.pendingEvent = nil
    }

    private struct WizardPage: Identifiable {
        /// The pet to edit; nil adds one.
        let pet: PetDTO?
        var id: String {
            pet?.id ?? "new"
        }
    }

    private struct DeleteTarget: Identifiable, Equatable {
        let id: String
        let name: String
    }
}

#Preview {
    NavigationStack {
        PetsListView(homeId: "preview-home-id")
    }
}
