//
//  GroupPage.swift
//  Pantopus
//
//  Where a group's page opens: beside its conversation where there is room, else over it as a sheet, as a chat's details.
//

import SwiftUI

struct GroupPage: ViewModifier {
    @Bindable var viewModel: ChatConversationViewModel
    let onOpenProfile: @MainActor (String) -> Void
    /// They left the group: its conversation closes.
    let onLeft: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.panelBesideOrSheet(isPresented: $viewModel.isShowingGroup, idealWidth: 360) { inPanel in
            if let room = viewModel.group, let rights = room.group, let details = viewModel.groupDetails {
                GroupDetailsView(
                    viewModel: details,
                    room: room,
                    rights: rights,
                    currentUserId: viewModel.currentUserId,
                    onOpenProfile: { userId in
                        if !inPanel { viewModel.isShowingGroup = false }
                        onOpenProfile(userId)
                    },
                    onLeft: {
                        viewModel.isShowingGroup = false
                        if viewModel.isOnScreen { onLeft() }
                    },
                    onClose: { viewModel.isShowingGroup = false }
                )
                .modifier(DetailsSheetSizing(inPanel: inPanel))
            }
        }
    }
}
