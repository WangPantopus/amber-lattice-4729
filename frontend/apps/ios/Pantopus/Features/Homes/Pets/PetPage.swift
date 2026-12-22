//
//  PetPage.swift
//  Pantopus
//
//  One pet, open beside the list on a big screen (`ListOfRowsView.opensBeside`): the photo large, what kind of pet, the
//  vet to call and the notes in full, for whoever looks after it, with Edit and Remove. What the row and the editor show
//  already, read at once. Phones, the closed Duo and narrow windows keep the list, whose row opens the editor.
//

import SwiftUI

struct PetPage: View {
    let viewModel: PetsListViewModel
    let petId: String

    var body: some View {
        let pet = viewModel.cachedPet(withId: petId)
        // Who it is, and past it what to know when looking after it.
        TwoPartPage {
            if let pet {
                PetPortrait(pet: pet)
            }
        } rest: {
            if let pet {
                PetCare(pet: pet)
                VStack(spacing: Spacing.s3) {
                    PrimaryButton(title: "Edit \(pet.name)") {
                        viewModel.pendingEvent = .openEdit(petId: petId)
                    }
                    .accessibilityIdentifier("petPage_edit")
                    DestructiveButton(title: "Remove \(pet.name)") {
                        viewModel.pendingEvent = .confirmDelete(petId: petId, name: pet.name)
                    }
                    .accessibilityIdentifier("petPage_remove")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("petPage")
    }
}

/// The photo large, with the name and the kind of pet under it. The wizard that adds a pet shows it too.
struct PetPortrait: View {
    let pet: PetDTO
    /// The name is an example yet: nothing is typed.
    var nameIsExample = false

    /// Large, with room for the name under it.
    private static let photoHeight: CGFloat = 320

    var body: some View {
        photo
        header
    }

    private var photo: some View {
        let palette = PetSpecies.parse(pet.species).palette
        let shape = RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        return LinearGradient(
            colors: [palette.iconBackground.start, palette.iconBackground.end],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        .frame(height: Self.photoHeight)
        .overlay {
            CachedAsyncImage(url: pet.photoUrl.flatMap { $0.isEmpty ? nil : URL(string: $0) }) { phase in
                if case let .success(image) = phase {
                    image.resizable().scaledToFill()
                } else {
                    Icon(palette.icon, size: 96, color: Theme.Color.appTextInverse)
                }
            }
        }
        .clipShape(shape)
        .accessibilityHidden(true)
    }

    private var header: some View {
        let species = PetSpecies.parse(pet.species)
        return VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(pet.name)
                .pantopusTextStyle(.h2)
                .foregroundStyle(nameIsExample ? Theme.Color.appTextMuted : Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text([species.label, pet.breed].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " · "))
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The vet to call, the pet's weight and chip, and the notes in full; what to add while there are neither vet nor notes.
struct PetCare: View {
    let pet: PetDTO
    /// In the wizard this only shows how the page will read: nothing there calls, and its steps ask for the rest.
    var isPicture = false

    @Environment(\.openURL) private var openURL

    private var facts: [KeyFactRow] {
        let facts: [(String, String?)] = [
            ("Vet", pet.vetName),
            ("Phone", pet.vetPhone),
            ("Weight", pet.weightLbs.map { "\($0.formatted()) lbs" }),
            ("Microchip", pet.microchipId)
        ]
        return facts.compactMap { label, value in
            value.flatMap { $0.isEmpty ? nil : KeyFactRow(id: label, label: label, value: $0, isCode: label == "Microchip") }
        }
    }

    /// The number to call. The field is free text, so the first number in it, without an extension or a second one. None for
    /// a number with letters in it ("1-800-PET-MEDS"): without them it would call somebody else.
    private var vetCall: URL? {
        guard let text = pet.vetPhone else { return nil }
        let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.phoneNumber.rawValue)
        let found = detector?.firstMatch(in: text, options: [], range: NSRange(text.startIndex..., in: text))?.phoneNumber
        // A short local number isn't recognized as one; it is all the field holds.
        let number = found ?? text
        guard !number.contains(where: \.isLetter) else { return nil }
        return number.split { ";,".contains($0) }.first.flatMap { BusinessMapOpen.call(String($0)) }
    }

    var body: some View {
        let facts = facts
        let notes = pet.notes?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !facts.isEmpty {
            KeyFactsPanel(rows: facts)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("petPage_vet")
        }
        if !isPicture, let url = vetCall {
            GhostButton(title: "Call the vet") { openURL(url) }
                .accessibilityIdentifier("petPage_callVet")
        }
        if !notes.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Notes")
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(notes)
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .homeFormPreviewCard()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("petPage_notes")
        }
        if !isPicture, notes.isEmpty, !facts.contains(where: { $0.id == "Vet" || $0.id == "Phone" }) {
            Text("Add the vet and a few notes, so whoever looks after \(pet.name) has what they need.")
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .homeFormPreviewCard()
        }
    }
}
