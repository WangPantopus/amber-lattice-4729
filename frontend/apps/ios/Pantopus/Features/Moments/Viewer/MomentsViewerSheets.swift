//
//  MomentsViewerSheets.swift
//  Pantopus
//
//  What a chip under the viewer's header opens over it ("Pulse, reinvented"): the replies, a guess, a Retake, a sky piece, a
//  pinboard, the scene from every phone; and what an item's or a dot's card opens: writing on it, "Not right?", the field
//  guide. One at a time, and the Moment holds still under it. The viewer says what is open and shows it, not the chip or the
//  card: a fold, a turn or a table draws them anew, and what was open closed with its chip or held the Moment still with
//  nothing over it (I-H11). With two windows each viewer has its own.
//

import SwiftUI

enum MomentOver: Identifiable, Equatable {
    case replies(MomentDTO)
    case guess(MomentDTO)
    case retake(String)
    case sky(String)
    case pinboard(String)
    case crowd(String)
    /// An answer to a question box, or a board's note (`MomentWritten` holds the words).
    case write(MomentDTO, MomentPlayItem)
    /// "Not right?" on what a dot named.
    case fix(MomentDTO, MomentDotDTO)
    case guide

    var id: String {
        switch self {
        case let .replies(moment): "replies.\(moment.id)"
        case let .guess(moment): "guess.\(moment.id)"
        case let .retake(id): "retake.\(id)"
        case let .sky(id): "sky.\(id)"
        case let .pinboard(id): "pinboard.\(id)"
        case let .crowd(id): "crowd.\(id)"
        case let .write(moment, item): "write.\(moment.id).\(item.id)"
        case let .fix(moment, dot): "fix.\(moment.id).\(dot.id)"
        case .guide: "guide"
        }
    }
}

extension MomentsViewerModel {
    /// What is open over this viewer; nothing while the switch is off, as its chips aren't drawn then.
    var shownOver: MomentOver? {
        PulseReinventedFlags.shared.isOn ? over : nil
    }
}

/// On the viewer's layout, inside its dark, where the chips and the cards are.
struct MomentsViewerSheets: ViewModifier {
    let model: MomentsViewerModel
    @Binding var sendingInChat: ChatItemRef?
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    func body(content: Content) -> some View {
        content
            .environment(\.momentsViewer, model)
            .sheet(item: Binding(get: { model.shownOver }, set: { model.over = $0 })) { sheet($0) }
            .sendsInChat($sendingInChat)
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
                .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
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
        case let .write(moment, item):
            MomentPlayWriteSheet(moment: moment, item: item, written: model.written) { close(over) }
        case let .fix(moment, dot):
            MomentFixSheet(moment: moment, dot: dot, written: model.written) { close(over) }
        case .guide:
            MomentsFieldGuide { close(over) }
                .overViewerSheet()
        }
    }

    /// Only the one that is done: closed by hand while it sent, another may be open by the time its answer comes.
    private func close(_ over: MomentOver) {
        if model.over?.id == over.id { model.over = nil }
    }

    /// The Pulse tab presents the Studio: from a viewer over another tab (a profile's ring, a chat) nothing opened, and the
    /// Studio came up by itself the next time Pulse was opened.
    private func leave() {
        model.close()
        if rootTabs?.selected != RootTab.pulseHome { rootTabs?.selected = RootTab.pulseHome }
    }
}
