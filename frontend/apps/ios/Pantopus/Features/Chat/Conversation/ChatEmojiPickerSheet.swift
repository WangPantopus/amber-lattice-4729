//
//  ChatEmojiPickerSheet.swift
//  Pantopus
//
//  Compact emoji picker opened from the chat composer's emoji button
//  (Phase 3). A grid of curated common emoji, 8 across on a phone and
//  more across a wider screen (an iPad, the open iPhone Duo) so each keeps
//  about a phone's cell — tapping one appends it to the composer.
//  Embedded below the composer so the draft stays visible; drag the
//  heading down to dismiss.
//

import SwiftUI

struct ChatEmojiPickerSheet<DismissGesture: Gesture>: View {
    /// Appends the tapped emoji to the composer. The panel stays open
    /// so multiple emoji can be picked in one pass.
    let onPick: @MainActor (String) -> Void
    let onDismiss: @MainActor () -> Void
    let dismissGesture: DismissGesture

    /// Curated common-emoji set (8 × 8).
    private let emoji: [String] = [
        "😀", "😃", "😄", "😁", "😆", "😅", "😂", "🤣",
        "😊", "😇", "🙂", "😉", "😍", "🥰", "😘", "😎",
        "🤔", "🤨", "😐", "😴", "😬", "🙄", "😢", "😭",
        "😤", "😡", "🥳", "🤩", "🤗", "🤭", "🫡", "🙃",
        "👍", "👎", "👏", "🙌", "🙏", "💪", "🤝", "👋",
        "❤️", "🧡", "💛", "💚", "💙", "💜", "🤍", "💔",
        "🔥", "⭐", "✨", "🎉", "🎊", "🎁", "💯", "✅",
        "🏠", "🔧", "🛠️", "📦", "🚚", "🌳", "🐕", "☀️"
    ]

    /// The grid's width, for its number of columns.
    @State private var gridWidth: CGFloat = 0
    /// The widest an emoji's cell grows before the grid adds a column: every phone fits 8 within it. (Computed: a
    /// generic type can't hold a stored static.)
    private static var widestCell: CGFloat {
        56
    }

    /// 8 on a phone; on a wider screen as many as keep each cell within `widestCell`, instead of 8 stretched ones.
    private var columnCount: Int {
        max(8, Int((gridWidth + Spacing.s1) / (Self.widestCell + Spacing.s1)))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack {
                Text("Emoji")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
                Button(action: onDismiss) {
                    Icon(.chevronDown, size: 20, color: Theme.Color.appTextMuted)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("Hide emoji")
                .accessibilityIdentifier("chatEmojiDismiss")
            }
            .contentShape(Rectangle())
            .gesture(dismissGesture)
            ScrollView {
                LazyVGrid(
                    columns: Array(repeating: GridItem(.flexible(), spacing: Spacing.s1), count: columnCount),
                    spacing: Spacing.s1
                ) {
                    ForEach(emoji, id: \.self) { symbol in
                        Button { onPick(symbol) } label: {
                            Text(symbol)
                                .font(.system(size: 28))
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.plain)
                        .pointerHighlight(cornerRadius: Radii.md)
                        .accessibilityLabel(symbol)
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { gridWidth = $0 }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s4)
        .padding(.bottom, Spacing.s4)
        .background(Theme.Color.appSurface)
        .accessibilityIdentifier("chatEmojiPicker")
    }
}
