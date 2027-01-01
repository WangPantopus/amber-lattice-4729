//
//  MomentsViewerKeys.swift
//  Pantopus
//
//  Watching on an iPad with a keyboard: Escape closes, ← and → go to the Moment before and after. While anything is
//  typed (a reply, a public reply beside the Moment, the search over the map) the arrows are the text's and Escape only
//  ends the typing; over an open row of reactions it closes that, and so it does a pin's or a dot's card, the answers to
//  an item, or Seen by beside the Moment. The keys rest while a sheet or a dialog is up over the viewer. Phones have
//  none of this.
//

import SwiftUI

/// The viewer's keys, unseen, behind it: the whole screen, a card beside the Moments map, or the new Pulse's window.
struct MomentsViewerKeys: View {
    let session: MomentsWatchSession
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        if WideLayout.mayBeBigScreen {
            let isTyping = TextEditingState.shared.isEditing(in: sceneID)
            Color.clear
                .frame(width: 1, height: 1)
                .closesOnEscape {
                    if isTyping {
                        Keyboard.close()
                    } else if session.showsReactions {
                        session.showsReactions = false
                    } else if !closesWhatIsOpen() {
                        session.model.close()
                    }
                }
                .unseenShortcut("Previous Moment", KeyboardShortcut(.leftArrow, modifiers: []), enabled: !isTyping) {
                    session.model.previous()
                }
                .unseenShortcut("Next Moment", KeyboardShortcut(.rightArrow, modifiers: []), enabled: !isTyping) {
                    session.model.next()
                }
        }
    }

    /// Closes what is open over this Moment or beside it, if anything is.
    private func closesWhatIsOpen() -> Bool {
        guard let id = session.model.moment?.id else { return false }
        if MomentPinsStore.shared.holds(id) {
            MomentPinsStore.shared.closeCard()
        } else if MomentDotPrompt.shared.open?.momentId == id {
            MomentDotPrompt.shared.open = nil
        } else if MomentPlayStore.shared.answered(on: id) != nil {
            MomentPlayStore.shared.answersOf = nil
        } else if session.showsSeenBy, session.model.isMine {
            session.showsSeenBy = false
        } else {
            return false
        }
        return true
    }
}
