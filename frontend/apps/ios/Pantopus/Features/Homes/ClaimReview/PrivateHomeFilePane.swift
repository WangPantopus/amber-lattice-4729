//
//  PrivateHomeFilePane.swift
//  Pantopus
//
//  A private file open beside the list it was opened from, on a big screen (`BesidePanes`): a claim's documents and a
//  task's attachments. Its name and Close stay on top while the file scrolls; nothing here fetches or keeps the file.
//

import SwiftUI

struct PrivateHomeFilePane<CloseButton: View, File: View>: View {
    let fileName: String
    @ViewBuilder let closeButton: () -> CloseButton
    /// The file, then what can be done with it once it has been read.
    @ViewBuilder let file: () -> File

    var body: some View {
        VStack(spacing: Spacing.s0) {
            HStack(spacing: Spacing.s3) {
                Text(fileName)
                    .font(.headline)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s2)
                closeButton()
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) { file() }
                    // A page of a document at a reading size, not the width of a 13-inch iPad.
                    .frame(maxWidth: 760, alignment: .leading)
                    .frame(maxWidth: .infinity)
                    .padding(Spacing.s4)
            }
            // Another file starts at its top.
            .id(fileName)
        }
    }
}

/// Beside the files while none is open.
struct PrivateHomeFilePaneNote: View {
    let words: String

    var body: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.fileText, size: 28, color: Theme.Color.appTextMuted)
            Text(words)
                .font(.subheadline)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(Spacing.s6)
        .accessibilityElement(children: .combine)
        .centeredClearOfFold()
    }
}

extension View {
    /// For the list of files beside the open one: it comes back to the open file's card. The files are hidden while one
    /// is fetched, which starts the list over at its top.
    func returnsToOpenFile(_ id: String?) -> some View {
        ScrollViewReader { proxy in
            onChange(of: id) { _, id in
                if let id { proxy.scrollTo(id, anchor: .center) }
            }
        }
    }

    /// A file in the list beside the open one: a card, outlined while its file is the one open. Off beside nothing
    /// (`shown` false: phones, one column), where a file is plain lines.
    @ViewBuilder
    func privateHomeFileCard(shown: Bool, isOpen: Bool) -> some View {
        if shown {
            padding(Spacing.s3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(isOpen ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: isOpen ? 2 : 1)
                }
                .accessibilityAddTraits(isOpen ? .isSelected : [])
        } else {
            self
        }
    }
}
