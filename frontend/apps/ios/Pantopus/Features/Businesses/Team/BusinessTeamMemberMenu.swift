//
//  BusinessTeamMemberMenu.swift
//  Pantopus
//
//  What the ••• on a team member's card offers whoever manages the team. A phone asks from the screen; an iPad and the
//  open Duo at the button itself (`DialogPlace`).
//

import SwiftUI

struct BusinessTeamMemberMenu: ViewModifier {
    enum Choice {
        case changeRole
        case permissions
        case makeOwner
        case remove
    }

    /// Whose it is; nil once it is closed.
    @Binding var target: BusinessTeamMemberRow?
    let place: DialogPlace
    let onPick: @MainActor (Choice, BusinessTeamMemberRow) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            target?.name ?? "",
            isPresented: place.isPresented($target),
            titleVisibility: .visible,
            presenting: target
        ) { row in
            Button("Change role") { onPick(.changeRole, row) }
                .accessibilityIdentifier("businessTeam.changeRole")
            Button("Manage permissions") { onPick(.permissions, row) }
                .accessibilityIdentifier("businessTeam.managePermissions")
            if row.canBecomeOwner {
                Button("Make owner") { onPick(.makeOwner, row) }
                    .accessibilityIdentifier("businessTeam.transfer")
            }
            Button("Remove from team", role: .destructive) { onPick(.remove, row) }
                .accessibilityIdentifier("businessTeam.remove")
            Button("Cancel", role: .cancel) {}
        }
    }
}
