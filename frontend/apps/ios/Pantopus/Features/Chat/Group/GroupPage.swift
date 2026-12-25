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
            if let room = viewModel.group, let rights = room.group, rights.role != nil, let details = viewModel.groupDetails {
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
                .modifier(GroupPageSizing(inPanel: inPanel))
            }
        }
        // Someone removed while it is open is not told who is in the group now.
        .onChange(of: viewModel.group?.group?.role == nil) { _, isOut in
            if isOut { viewModel.isShowingGroup = false }
        }
        .onChange(of: viewModel.isShowingGroup) { _, isShown in
            if !isShown { viewModel.groupDetails?.closed() }
        }
    }
}

/// As a sheet it takes the whole height: up to 200 names, and what stays below them. The panel beside a conversation needs
/// no size.
private struct GroupPageSizing: ViewModifier {
    let inPanel: Bool

    func body(content: Content) -> some View {
        if inPanel {
            content
        } else {
            content
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .presentationSizingPageOnIPad()
        }
    }
}
