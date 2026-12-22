//
//  MailboxKeys.swift
//  Pantopus
//
//  Mail from an iPad's keyboard and pointer. In the Mailbox and mail search ↑ ↓ go through the mail the list shows and
//  ↩ opens the piece they are on, as a tap does; going over a piece opens nothing, since opening marks it read. A row
//  tints under the pointer. Phones have none of this. Esc closes Mail's full-screen pages and sheets.
//

import SwiftUI

extension EnvironmentValues {
    /// The piece ↑ ↓ are on in this list of mail; nil for none.
    @Entry var mailKeyRow: String?
    /// Whether ↑ ↓ ↩ are this list's now: not the Mailbox's while a search covers it, and neither list's while a screen
    /// other than a piece (a card being written, Hold my mail) is open beside it, which ↩ would replace.
    @Entry var mailListTakesKeys = true
}

/// ↑ ↓ ↩ through a list of mail, on the list itself. Its rows show the piece the keys are on (`mailRowEffects(id:)`).
struct MailListKeys<Row: Hashable>: ViewModifier {
    let proxy: ScrollViewProxy
    /// The rows the list shows, top to bottom, by the ids it scrolls to.
    let rows: @MainActor () -> [Row]
    /// A row's piece.
    let pieceId: @MainActor (Row) -> String
    let open: @MainActor (Row) -> Void
    @State private var row: Row?
    @Environment(\.openMailPieceId) private var openPieceId
    @Environment(\.mailListTakesKeys) private var takesKeys
    @Environment(\.appSceneID) private var sceneID
    @Environment(\.keysRest) private var keysRest

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content
                .environment(\.mailKeyRow, row.map(pieceId))
                // In a view of its own behind the list: moving a row draws that and the two rows, not the list.
                .background { MailListKeyButtons(row: $row, proxy: proxy, rows: rows, pieceId: pieceId, open: open) }
                // The piece opened beside the list has its outline there, and ↑ ↓ go on from it.
                .onChange(of: openPieceId) { _, id in
                    if id != nil { row = nil }
                }
                // ↓ in the search box over the list, mail search's or the Vault's.
                .onKeyPress(.downArrow) { goToFirst() }
        } else {
            content
        }
    }

    /// Leaves the search box for the first piece it found.
    private func goToFirst() -> KeyPress.Result {
        guard WideLayout.isBigScreen, takesKeys, TextEditingState.shared.isEditing(in: sceneID), let first = rows().first,
              TextEditingState.arrowMayLeaveField(keysRest: keysRest) else { return .ignored }
        Keyboard.close()
        row = first
        proxy.scrollTo(first)
        return .handled
    }
}

/// The unseen buttons the keys press.
private struct MailListKeyButtons<Row: Hashable>: View {
    @Binding var row: Row?
    let proxy: ScrollViewProxy
    let rows: @MainActor () -> [Row]
    let pieceId: @MainActor (Row) -> String
    let open: @MainActor (Row) -> Void
    @Environment(\.openMailPieceId) private var openPieceId
    @Environment(\.mailListTakesKeys) private var takesKeys
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        let rows = rows()
        ZStack {
            // While anything is typed (a note beside the Mailbox, the Vault's search) the keys are the text's.
            if takesKeys, !TextEditingState.shared.isEditing(in: sceneID) {
                Color.clear
                    .arrowKeysMove(selection: place(in: rows), through: rows, scrollingWith: proxy) { target in
                        // The piece already open beside the list isn't opened again.
                        if pieceId(target) == openPieceId { row = nil } else { open(target) }
                    }
            }
        }
        .frame(width: 1, height: 1)
        // Another drawer or tab, or the piece has left the list: the keys start again.
        .onChange(of: rows) { _, rows in
            if let row, !rows.contains(row) { self.row = nil }
        }
    }

    /// Where the keys are: the row they went to, else the piece open beside the list.
    private func place(in rows: [Row]) -> Binding<Row?> {
        Binding(
            get: { row ?? rows.first { pieceId($0) == openPieceId } },
            set: { row = $0 }
        )
    }
}

extension MailboxRootViewModel {
    /// The mail ↑ ↓ go through: none while an offer or the Earn wallet is open beside the Mailbox, where ↩ would put a
    /// piece in its place.
    var mailInOrder: [String] {
        openOffer == nil && !showsEarnWallet ? mailOnShow : []
    }

    /// The mail on show, top to bottom: what was sent, or this tab's pieces and the Vault's matches or archived mail.
    var mailOnShow: [String] {
        if showsSent {
            guard case .loaded = sent.state else { return [] }
            return (sent.waiting + sent.days.flatMap(\.pieces)).map(\.id)
        }
        guard !(isLive && showsClosedHome) else { return [] }
        let filed = pieceSections.flatMap(\.pieces)
        switch state {
        case .loading, .error: return []
        case .loaded, .empty:
            guard currentTab == .vault else { return filed.map(\.id) }
            return (vaultResults ?? filed + (openFolder == nil ? archivedPieces : [])).map(\.id)
        }
    }

    /// ↩ on one of them, as a tap on its row.
    func openFromKeys(_ id: String) {
        if showsSent { openSentCard(id) } else { openMail(id) }
    }
}

extension View {
    /// Esc on a page or sheet where words are typed: leaves the text box, then does what the page's ✕ or Cancel does
    /// (`close`). Where that would drop words not sent yet (`dropsWords`) Esc only leaves the text box; ✕ closes.
    func mailClosesOnEscape(
        _ title: String = "Close",
        dropsWords: Bool = false,
        perform close: @escaping @MainActor () -> Void
    ) -> some View {
        modifier(MailEscape(title: title, dropsWords: dropsWords, close: close))
    }
}

private struct MailEscape: ViewModifier {
    let title: String
    let dropsWords: Bool
    let close: @MainActor () -> Void
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content.closesOnEscape(title, enabled: TextEditingState.shared.isEditing(in: sceneID) || !dropsWords) {
            if TextEditingState.shared.isEditing(in: sceneID) { Keyboard.close() } else { close() }
        }
    }
}

extension View {
    /// A piece's row under an iPad's pointer and ↑ ↓: tinted a little around the piece, more while the keys are on it. The
    /// Mailbox stays at the rows in view when it is laid out anew (`MailboxPlaceKeeper`).
    func mailRowEffects(id: String) -> some View {
        modifier(MailRowEffects(id: id))
    }
}

private struct MailRowEffects: ViewModifier {
    let id: String
    @Environment(\.mailKeyRow) private var keyRow
    private static let around: CGFloat = 6

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content
                .padding(Self.around)
                .arrowKeyHighlight(keyRow == id)
                .pointerRowHover(cornerRadius: Radii.md)
                // Drawn past the row's edges, so the row keeps its size and place.
                .padding(-Self.around)
                .modifier(MailRowInView(id: id))
        } else {
            content
        }
    }
}
