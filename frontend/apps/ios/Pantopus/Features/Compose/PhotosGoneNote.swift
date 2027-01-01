//
//  PhotosGoneNote.swift
//  Pantopus
//
//  Photos on a form that weren't up yet are gone once the phone closes the app, or with a draft saved before: the form says so.
//

import SwiftUI

struct PhotosGone: Equatable {
    /// None is left on the form; else the ones that are up already.
    let isAll: Bool
    /// They saved the form themselves.
    var isDraft = false

    var words: String {
        let which = isAll ? "your photos" : "some of your photos"
        if isDraft { return "This draft was saved before \(which) were added. Add them again." }
        return "The app was closed, and \(which) are gone from this form. Add them again."
    }
}

struct PhotosGoneNote: View {
    let gone: PhotosGone

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.info, size: 18, color: Theme.Color.info)
            Text(gone.words)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.info)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.infoBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("compose.photosGone")
    }
}
