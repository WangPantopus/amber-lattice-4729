//
//  MomentsViewerSheets.swift
//  Pantopus
//
//  What a chip under the viewer's header opens over it ("Pulse, reinvented"): the replies, a guess, a Retake, a sky piece, a
//  pinboard, the scene from every phone; one at a time, and the Moment holds still under it. The viewer says what is open
//  and shows it, not the chip: a fold, a turn or a table draws the chips anew, and what was open closed with its chip or
//  held the Moment still with nothing over it (I-H11). With two windows each viewer has its own.
//

import SwiftUI

enum MomentOver: Identifiable, Equatable {
    case replies(MomentDTO)
    case guess(MomentDTO)
    case retake(String)
    case sky(String)
    case pinboard(String)
    case crowd(String)

    var id: String {
        switch self {
        case let .replies(moment): "replies.\(moment.id)"
        case let .guess(moment): "guess.\(moment.id)"
        case let .retake(id): "retake.\(id)"
        case let .sky(id): "sky.\(id)"
        case let .pinboard(id): "pinboard.\(id)"
        case let .crowd(id): "crowd.\(id)"
        }
    }
}

extension MomentsViewerModel {
    /// What is open over this viewer; nothing while the switch is off, as its chips aren't drawn then.
    var shownOver: MomentOver? {
        PulseReinventedFlags.shared.isOn ? over : nil
    }
}

/// On the viewer's layout, inside its dark, where the chips are.
struct MomentsViewerSheets: ViewModifier {
    let model: MomentsViewerModel
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { model.shownOver }, set: { model.over = $0 })) { sheet($0) }
    }

    @ViewBuilder
    private func sheet(_ over: MomentOver) -> some View {
        switch over {
        case let .replies(moment):
            MomentRepliesSheet(moment: moment, canReply: moment.together.replies?.canReply ?? false)
                .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        case let .guess(moment):
            MomentGuessSheet(moment: moment) { result in
                model.over = nil
                model.guessed(result, momentId: moment.id)
            } onClose: {
                model.over = nil
            }
            .presentationSizingPageOnIPad()
        case let .retake(id):
            MomentRetakeView(id: id) { retake in
                leave()
                RetakePrompt.shared.addFrame(to: retake)
            }
            .presentationSizingPageOnIPad()
            .presentationDragIndicator(.visible)
        case let .sky(id):
            MomentConvergenceView(id: id)
                .presentationSizingPageOnIPad()
                .presentationDragIndicator(.visible)
        case let .pinboard(id):
            MomentPinboardView(id: id, viewer: model) { board in
                leave()
                PinboardPrompt.shared.addPiece(to: board)
            }
            .presentationSizingPageOnIPad()
            .presentationDragIndicator(.visible)
        case let .crowd(id):
            MomentCrowdView(id: id)
                .presentationSizingPageOnIPad()
                .presentationDragIndicator(.visible)
        }
    }

    /// The Pulse tab presents the Studio: from a viewer over another tab (a profile's ring, a chat) nothing opened, and the
    /// Studio came up by itself the next time Pulse was opened.
    private func leave() {
        model.close()
        if rootTabs?.selected != RootTab.pulseHome { rootTabs?.selected = RootTab.pulseHome }
    }
}
