//
//  PlanSaveButton.swift
//  Pantopus
//
//  Save on a plan's page: keeps the plan in Saved without asking to join it.
//

import SwiftUI

struct PlanSaveButton: View {
    let planId: String
    /// As the plan was read.
    let saved: Bool
    /// What to tell the person, and whether it was just saved ("View" opens Saved).
    let onSettled: @MainActor (_ words: String, _ isSaved: Bool) -> Void
    /// Their own last answer here, over what the page was read with.
    @State private var mine: Bool?
    @State private var isSaving = false

    private var isOn: Bool {
        mine ?? saved
    }

    var body: some View {
        Button { Task { await toggle() } } label: {
            Icon(.bookmark, size: 20, color: isOn ? Theme.Color.primaryInk : Theme.Color.appText)
                .frame(width: 44, height: 44)
                .background(Circle().fill(isOn ? AnyShapeStyle(Theme.Color.primary100) : AnyShapeStyle(.regularMaterial)))
                .shadow(color: .black.opacity(0.12), radius: 5, x: 0, y: 2)
                .contentShape(Circle())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isOn ? "Saved. Remove from Saved" : "Save")
        .accessibilityIdentifier("planSave")
    }

    private func toggle() async {
        guard !isSaving else { return }
        isSaving = true
        defer { isSaving = false }
        let was = isOn
        mine = !was
        do {
            if was {
                _ = try await APIClient.shared.request(SavedEndpoints.remove(kind: "plan", id: planId), as: SavedRemovedDTO.self)
            } else {
                _ = try await APIClient.shared.request(SavedEndpoints.savePlan(id: planId), as: SavedPlanDTO.self)
            }
            onSettled(was ? "Removed from Saved." : "Saved.", !was)
        } catch {
            mine = was
            onSettled(was ? "Couldn't take it off Saved. Try again." : "Couldn't save this plan. Try again.", false)
        }
    }
}
