//
//  AddPetPreview.swift
//  Pantopus
//
//  The pet being added, beside the wizard's steps on a big screen (`WizardShell.livePreview`): the page the household
//  opens from Pets, drawn by that page's own parts and growing step by step.
//

import SwiftUI

struct AddPetPreview: View {
    let form: AddPetForm
    /// The pet being edited: what the wizard doesn't ask for stays on its page.
    let existing: PetDTO?
    /// The photo's address once typing has paused, so no half of one is asked for on the way.
    @State private var photoUrl: String?
    @State private var hasAppeared = false

    var body: some View {
        let name = form.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let pet = PetDTO(
            id: "pet-as-typed",
            homeId: "",
            name: name.isEmpty ? "Your pet" : name,
            species: form.species.rawValue,
            breed: form.breed.trimmingCharacters(in: .whitespacesAndNewlines),
            weightLbs: existing?.weightLbs,
            vetName: form.vetName.trimmingCharacters(in: .whitespacesAndNewlines),
            vetPhone: form.vetPhone.trimmingCharacters(in: .whitespacesAndNewlines),
            microchipId: existing?.microchipId,
            photoUrl: photoUrl,
            notes: form.notes
        )
        HomeFormPreview(title: "Its page in Pets", identifier: "addPetPreview") {
            PetPortrait(pet: pet, nameIsExample: name.isEmpty)
            PetCare(pet: pet, isPicture: true)
        }
        .task(id: form.photoUrl) {
            let typed = form.photoUrl.trimmingCharacters(in: .whitespacesAndNewlines)
            // A pet's saved photo shows at once; an address being typed waits for the pause.
            if hasAppeared {
                do { try await Task.sleep(for: .seconds(1)) } catch { return }
            }
            hasAppeared = true
            photoUrl = Self.isWebAddress(typed) ? typed : nil
        }
    }

    private static func isWebAddress(_ text: String) -> Bool {
        guard let url = URL(string: text), let host = url.host() else { return false }
        return url.scheme == "https" && host.contains(".")
    }
}
