//
//  ProfileCoverSheets.swift
//  Pantopus
//
//  What a tap on the top of a profile opens: the picture there on the whole screen, or, on your own page without one,
//  the window to set it up.
//

import SwiftUI

@Observable
@MainActor
final class ProfileCoverOpening {
    /// The picture open on the whole screen (`ProfileCoverScreen`).
    var opened: ProfileCoverDTO?
    /// The window that sets, changes or moves your own. The page keeps it, so a fold or a turn keeps what was placed.
    private(set) var editor: ProfileCoverEditorModel?
    /// The top on this device, as it was tapped.
    private var top = ProfileCoverTop()

    /// `canSet`: your own page, not a preview of it.
    func open(_ cover: ProfileCoverDTO?, canSet: Bool, top: ProfileCoverTop) {
        self.top = top
        if let cover {
            opened = cover
        } else if canSet {
            edit()
        }
    }

    func edit() {
        editor = ProfileCoverEditorModel(top: top, current: opened)
    }

    func closeEditor() {
        editor = nil
    }
}

struct ProfileCoverSheets: ViewModifier {
    let page: ProfilePageModel
    let header: ProfilePageHeaderDTO
    let avatarColor: ProfileAvatarColor
    let canChange: Bool

    private var cover: ProfileCoverOpening {
        page.cover
    }

    private var whole: Binding<ProfileCoverDTO?> {
        Binding(get: { cover.opened }, set: { cover.opened = $0 })
    }

    /// Changing a picture that is there happens over it, in its own screen.
    private var setup: Binding<Bool> {
        Binding(
            get: { cover.editor != nil && cover.opened == nil },
            set: { if !$0, cover.opened == nil { cover.closeEditor() } }
        )
    }

    func body(content: Content) -> some View {
        content
            .fullScreenCover(item: whole) { picture in
                ProfileCoverScreen(page: page, cover: picture, header: header, avatarColor: avatarColor, canChange: canChange)
                    .sheetLeavesScreenColumn()
            }
            .sheet(isPresented: setup) { setupWindow }
    }

    @ViewBuilder private var setupWindow: some View {
        if let model = cover.editor {
            ProfileCoverEditor(
                model: model,
                name: header.name,
                portraitURL: header.portraitURL,
                avatarColor: avatarColor,
                onSaved: { await page.coverChanged() },
                onFinished: { _ in cover.closeEditor() }
            )
            .presentationSizingPageOnIPad()
        }
    }
}
