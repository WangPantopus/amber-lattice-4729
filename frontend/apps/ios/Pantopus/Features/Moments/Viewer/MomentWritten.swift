//
//  MomentWritten.swift
//  Pantopus
//
//  What a person has begun on a Moment and not sent: the answer to a question box, a board's note, the number of a guess,
//  "Not right?" on a named thing. In the viewer it is the viewer's, and so is the sheet it is written in
//  (`MomentsViewerSheets`): opening or folding the iPhone Duo draws the cards anew, and a sheet closed with its card, the
//  words with it. On a post's photo the card keeps its own and shows its own sheet.
//

import Observation
import SwiftUI

extension EnvironmentValues {
    /// The Moment viewer around an item's or a dot's card; nil on a post's photo.
    @Entry var momentsViewer: MomentsViewerModel?
}

/// Kept for as long as its Moment shows, as a card is.
@Observable
@MainActor
final class MomentWritten {
    /// On one item: its words or its guess, and why they didn't go.
    struct Item {
        var words = ""
        var value: Double?
        var problem: String?
        /// How often it went through.
        var sent = 0
    }

    /// On a named thing: what it is and how they know, what the sheet opened with, and what came back.
    struct Fix {
        let id = UUID()
        /// The dot it is about: each of a Moment's dots has a card, and only this one's takes the answer.
        private(set) var dot: String?
        var name = ""
        var note = ""
        var isSending = false
        var problem: String?
        /// The card with this correction on it, for the dot's card under the sheet.
        var card: MomentFieldCardDTO?
        private var opened = ["", ""]

        init() {}

        init(on dot: MomentDotDTO, from mine: MomentFieldCardDTO.Correction?) {
            self.dot = dot.id
            (name, note) = (mine?.name ?? "", mine?.note ?? "")
            opened = [name, note]
        }

        /// Typed, and not sent yet.
        var isChanged: Bool {
            [name, note] != opened
        }

        var isUnnamed: Bool {
            name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
    }

    var fix = Fix()
    private var items: [String: Item] = [:]

    subscript(item: MomentPlayItem, on moment: MomentDTO) -> Item {
        get { items["\(moment.id)/\(item.id)"] ?? Item() }
        set { items["\(moment.id)/\(item.id)"] = newValue }
    }

    /// The viewer went on from the Moment, or closed.
    func clear() {
        if !items.isEmpty { items = [:] }
        fix = Fix()
    }

    /// Sends a question box's answer, or a board's note with where the person stands: `place`, else where they stood. Nil
    /// when it went through, else the words.
    func send(_ item: MomentPlayItem, on moment: MomentDTO, at place: CGPoint? = nil) async -> String? {
        let store = MomentPlayStore.shared
        // As answered by now: a face put on a board may have landed after its note was opened.
        let now = store.items(moment).first { $0.id == item.id } ?? item
        let words = self[item, on: moment].words.trimmingCharacters(in: .whitespacesAndNewlines)
        var body = MomentPlayAnswerBody()
        if item.kind == .board {
            guard let x = place.map({ Double($0.x) }) ?? now.mine?.x, let y = place.map({ Double($0.y) }) ?? now.mine?.y else { return nil }
            (body.x, body.y, body.note) = (x, y, words.isEmpty ? nil : words)
        } else {
            body.text = words
        }
        let problem = await store.answer(body, item: now, on: moment.id)
        self[item, on: moment].problem = problem
        if problem == nil { self[item, on: moment].sent += 1 }
        if problem == nil, item.kind == .question { self[item, on: moment].words = "" }
        return problem
    }

    /// Sends "Not right?"; true when it went through.
    func sendFix(of dot: MomentDotDTO, on moment: MomentDTO) async -> Bool {
        guard !fix.isSending, !fix.isUnnamed else { return false }
        (fix.isSending, fix.problem) = (true, nil)
        let sent = fix
        let name = sent.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let note = sent.note.trimmingCharacters(in: .whitespacesAndNewlines)
        var card: MomentFieldCardDTO?
        var problem: String?
        do {
            card = try await StudioPlayAPI.send(
                StudioPlayEndpoints.correctCard(postId: moment.id, dot: dot.id, name: name, note: note.isEmpty ? nil : note),
                as: FieldCardEnvelope.self
            ).card
        } catch {
            problem = MomentFieldCardView.words(for: error)
        }
        // The viewer has gone on: what is begun now is about something else.
        guard fix.id == sent.id else { return false }
        (fix.isSending, fix.card, fix.problem) = (false, card, problem)
        return problem == nil
    }
}

/// The field on an item's card, which opens the sheet its words are written in, above the keyboard.
struct MomentPlayWriting: View {
    let moment: MomentDTO
    let item: MomentPlayItem
    let written: MomentWritten
    /// The card's own sheet, on a post's photo.
    @State private var open = false
    @Environment(\.momentsViewer) private var viewer

    var body: some View {
        let typed = written[item, on: moment].words
        let words = typed.isEmpty ? item.mine?.note ?? "" : typed
        MomentPlayWriteField(
            words: words,
            placeholder: item.writeHint,
            id: item.kind == .board ? "moments.play.board.note" : "moments.play.question.field"
        ) {
            if typed != words { written[item, on: moment].words = words }
            if let viewer { viewer.over = .write(moment, item) } else { open = true }
        }
        .sheet(isPresented: $open) {
            MomentPlayWriteSheet(moment: moment, item: item, written: written) { open = false }
        }
    }
}

extension MomentPlayItem {
    /// What the field for its words says while it is empty.
    var writeHint: String {
        kind == .board ? "A note (optional)" : "Your answer"
    }
}
