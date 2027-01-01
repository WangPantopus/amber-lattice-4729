//
//  ChatBubbleRow+Text.swift
//  Pantopus
//
//  Words in a bubble: links, large emoji, the reply they answer.
//

import SwiftUI

extension ChatBubbleRow {
    @ViewBuilder var replyPreview: some View {
        if let reply = content.replyPreview {
            VStack(alignment: .leading, spacing: 2) {
                Text(reply.senderName)
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(content.side == .outgoing ? Theme.Color.appTextInverse.opacity(0.9) : Theme.Color.primaryInk)
                Text(reply.text)
                    .font(.system(size: 11))
                    .lineLimit(2)
                    .foregroundStyle(content.side == .outgoing ? Theme.Color.appTextInverse.opacity(0.72) : Theme.Color.appTextSecondary)
            }
            .padding(.leading, 7)
            .padding(.vertical, 4)
            .overlay(alignment: .leading) {
                RoundedRectangle(cornerRadius: Radii.xs)
                    .fill(content.side == .outgoing ? Theme.Color.appTextInverse.opacity(0.45) : Theme.Color.primary600)
                    .frame(width: 3)
            }
            .frame(maxWidth: bubbleTextMaxWidth, alignment: .leading)
            .padding(.bottom, 5)
        }
    }

    func emojiBody(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 48))
            .lineSpacing(8)
            .accessibilityLabel(text)
    }

    func textBody(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            replyPreview
            // No explicit width frame — the Text wraps at the width the
            // bubble column proposes (≤ 78% of the row) and hugs its
            // wrapped size so short messages keep small bubbles.
            // A15 `.bubble` type: 13.5pt / 18 line-height.
            Text(linkStyled(text))
                .font(.system(size: 13.5))
                .multilineTextAlignment(.leading)
                .lineSpacing(4.5)
        }
    }

    /// A15.2 — http(s) URLs in the body become tappable links (opening
    /// in the system browser via the `.link` attribute), underlined and
    /// tinted to stay readable on both bubble colours: inverse-ish on
    /// the outgoing blue, `primary600` on the incoming white.
    func linkStyled(_ text: String) -> AttributedString {
        let matches = ChatLinkDetection.linkMatches(in: text)
        guard !matches.isEmpty else { return AttributedString(text) }
        let linkColor = content.side == .outgoing ? Theme.Color.appTextInverse : Theme.Color.primary600
        var result = AttributedString()
        var cursor = text.startIndex
        for match in matches where match.range.lowerBound >= cursor {
            result += AttributedString(String(text[cursor..<match.range.lowerBound]))
            var link = AttributedString(String(text[match.range]))
            link.link = match.url
            link.underlineStyle = .single
            link.foregroundColor = linkColor
            result += link
            cursor = match.range.upperBound
        }
        result += AttributedString(String(text[cursor...]))
        return result
    }

    /// Emoji-only detection via explicit code-point ranges (mirrors
    /// Android's `isEmojiOnly`). `scalar.properties.isEmoji` is wrong
    /// here — UTS #51 marks ASCII digits, `#`, `*`, `©`, `®`, `™` as
    /// Emoji=Yes, so "123" / "#1" / "911" rendered as giant bare emoji.
    /// At least one qualifying emoji scalar is required; variation
    /// selectors, ZWJ, and skin tones count only as glue.
    static func isEmojiOnly(_ text: String) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 30 else { return false }
        var sawEmoji = false
        for scalar in trimmed.unicodeScalars {
            if isQualifyingEmojiScalar(scalar.value) {
                sawEmoji = true
            } else if !isEmojiGlueScalar(scalar.value) {
                return false
            }
        }
        return sawEmoji
    }

    /// Scalars that qualify a message as emoji on their own.
    static func isQualifyingEmojiScalar(_ value: UInt32) -> Bool {
        switch value {
        case 0x1F300...0x1FAFF, // misc symbols & pictographs … symbols extended-A
             0x1F1E6...0x1F1FF, // regional indicators (flags)
             0x2600...0x27BF, // misc symbols + dingbats
             0x2300...0x23FF, // misc technical (⌚ ⏰ …)
             0x2B50, 0x2B55, // star, hollow circle
             0x2190...0x21FF: // arrows
            true
        default:
            false
        }
    }

    /// Modifier scalars allowed between emoji (never qualifying alone).
    static func isEmojiGlueScalar(_ value: UInt32) -> Bool {
        value == 0xFE0F // variation selector-16
            || value == 0x200D // zero-width joiner
            || (0x1F3FB...0x1F3FF).contains(value) // skin tones
    }

    func textWithImagesBody(text: String, imageURLs: [URL], files: [ChatSentFile]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !text.isEmpty {
                textBody(text)
            }
            if !imageURLs.isEmpty {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 72), spacing: 6)], spacing: 6) {
                    ForEach(imageURLs, id: \.absoluteString) { url in
                        CachedAsyncImage(url: url) { phase in
                            switch phase {
                            case let .success(image): image.resizable().scaledToFill()
                            case .failure: PhotoBubblePlaceholder()
                            case .empty: PhotoBubblePlaceholder()
                            @unknown default: PhotoBubblePlaceholder()
                            }
                        }
                        .frame(width: 72, height: 72)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    }
                }
                .frame(maxWidth: bubbleTextMaxWidth, alignment: .leading)
            }
            // The PDFs sent to the assistant, one chip each.
            ForEach(Array(files.enumerated()), id: \.offset) { _, file in
                attachmentFileRow(filename: file.name, sizeLabel: file.sizeLabel)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("chatAISentFile")
            }
        }
    }

    func systemLinkPill(label: String, sub: String, accent: ChatBubbleContent.SystemLinkAccent) -> some View {
        let fg = accentForeground(accent)
        let bg = accentBackground(accent)
        return HStack(spacing: Spacing.s2) {
            Icon(.info, size: 12, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                .frame(width: 24, height: 24)
                .background(fg)
                .clipShape(Circle())
            HStack(spacing: 5) {
                Text(label)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(sub)
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(fg)
                    .lineLimit(1)
            }
            Icon(.chevronRight, size: 13, strokeWidth: 2.4, color: fg)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(bg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                .stroke(fg.opacity(0.2), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
        .frame(maxWidth: bubbleMaxWidth)
    }

    func accentForeground(_ accent: ChatBubbleContent.SystemLinkAccent) -> Color {
        switch accent {
        case .primary: Theme.Color.primary600
        case .success: Theme.Color.success
        case .warning: Theme.Color.warning
        case .error: Theme.Color.error
        }
    }

    func accentBackground(_ accent: ChatBubbleContent.SystemLinkAccent) -> Color {
        switch accent {
        case .primary: Theme.Color.primary50
        case .success: Theme.Color.successBg
        case .warning: Theme.Color.warningBg
        case .error: Theme.Color.errorBg
        }
    }
}
