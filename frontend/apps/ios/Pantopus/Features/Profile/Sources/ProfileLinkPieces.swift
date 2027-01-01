//
//  ProfileLinkPieces.swift
//  Pantopus
//
//  Which Work pieces a link for one purpose shows (CONTRACT.md P6): every
//  piece, or the ones its maker ticks, each with its title, kind, year and
//  picture. Drawn under Work in the link's editor; only the owner sees it.
//

import SwiftUI

extension ProfileShareDTO {
    /// The pieces a link can be given now.
    var pickablePieces: [ProfileLinkPieceDTO] {
        linkPieces.filter(\.canShow)
    }

    /// "3 of 5 pieces" for a link whose pieces were chosen; nil for one that shows them all.
    func chosenText(_ link: ProfileShareLinkDTO) -> String? {
        guard link.parts["work"] == true, let pieces = link.pieces else { return nil }
        guard !pieces.isEmpty else { return "no pieces" }
        let total = pickablePieces.count
        return "\(pieces.count) of \(total) \(total == 1 ? "piece" : "pieces")"
    }
}

struct ProfileLinkPiecesChooser: View {
    let share: ProfileShareDTO
    /// Nil: every piece the link may show.
    @Binding var pieces: [String]?

    private var ticked: Set<String> {
        Set(pieces ?? [])
    }

    var body: some View {
        option(
            "All pieces",
            detail: "The ones you show to anyone with your link, and those you add later",
            on: pieces == nil,
            id: "profileShareLinkPieces_all"
        ) { pieces = nil }
        option("Choose pieces", detail: countText, on: pieces != nil, id: "profileShareLinkPieces_choose") {
            // Choosing starts from what the link shows now, so nothing changes until a tick does.
            if pieces == nil {
                pieces = share.pickablePieces.filter { $0.audience == "anyone" && $0.with == nil }.map(\.id)
            }
        }
        if pieces != nil {
            if let note = share.linkPiecesNote, share.linkPieces.contains(where: { ticked.contains($0.id) && $0.audience != "anyone" }) {
                Text(note)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("profileShareLinkPieces_note")
            }
            ForEach(share.linkPieces) { piece in
                ProfileLinkPieceRow(piece: piece, on: ticked.contains(piece.id)) { toggle(piece.id) }
            }
        }
    }

    private var countText: String? {
        guard pieces != nil else { return nil }
        let can = share.pickablePieces
        let count = can.filter { ticked.contains($0.id) }.count
        return count == 0 ? "None chosen, so this link shows no Work" : "\(count) of \(can.count) chosen"
    }

    private func toggle(_ id: String) {
        var next = ticked
        if next.remove(id) == nil { next.insert(id) }
        pieces = share.linkPieces.map(\.id).filter(next.contains)
    }

    private func option(_ title: String, detail: String?, on: Bool, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(on ? .checkCircle : .circle, size: 22, color: on ? Theme.Color.primaryInk : Theme.Color.appTextSecondary)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).scaledFont(15).foregroundStyle(Theme.Color.appText)
                    if let detail {
                        Text(detail)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges()
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(id)
    }
}

private struct ProfileLinkPieceRow: View {
    let piece: ProfileLinkPieceDTO
    let on: Bool
    let onToggle: () -> Void

    @State private var coverFailed = false

    /// "Built · 2026 · With Maria Kovács".
    private var about: String {
        [ProfilePieceCover.kindWord(piece.kind), piece.year, piece.with.map { "With \($0)" }].compactMap(\.self).joined(separator: " · ")
    }

    private var chosen: Bool {
        on && piece.canShow
    }

    var body: some View {
        Button(action: onToggle) {
            HStack(spacing: Spacing.s3) {
                tick
                if let url = piece.coverURL, !coverFailed { picture(url) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(piece.title)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(piece.canShow ? Theme.Color.appText : Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if !about.isEmpty { Text(about).scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary) }
                    if let note = piece.note {
                        Text(note)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges()
        .disabled(!piece.canShow)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("profileShareLinkPiece_\(piece.id)")
    }

    private var tick: some View {
        RoundedRectangle(cornerRadius: 5, style: .continuous)
            .fill(chosen ? Theme.Color.primarySolid : .clear)
            .strokeBorder(chosen ? .clear : Theme.Color.appTextSecondary, lineWidth: 1.5)
            .frame(width: 22, height: 22)
            .overlay { if chosen { Icon(.check, size: 15, color: Theme.Color.appTextInverse) } }
    }

    private func picture(_ url: URL) -> some View {
        Theme.Color.appSurfaceSunken
            .frame(width: 44, height: 44)
            .overlay {
                CachedAsyncImage(url: url) { phase in
                    switch phase {
                    case let .success(image): image.resizable().scaledToFill()
                    case .failure: Color.clear.onAppear { coverFailed = true }
                    default: Color.clear
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .accessibilityHidden(true)
    }
}
