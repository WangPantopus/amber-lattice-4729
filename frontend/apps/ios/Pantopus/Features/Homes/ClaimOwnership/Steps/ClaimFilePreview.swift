//
//  ClaimFilePreview.swift
//  Pantopus
//
//  The document just picked for a claim, beside the step on a big screen (an iPad window, the open iPhone Duo), so the
//  person sees that it is the right one and can be read before it is sent. Phones show the file's name and size alone,
//  as before.
//

import SwiftUI

struct ClaimFilePreview: View {
    let file: ClaimPickedFile

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Check that it's easy to read", style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
            PickedFilePage(
                data: file.data,
                mimeType: file.mimeType,
                filename: file.filename,
                unavailable: "There's no preview of this file. It can still be sent."
            )
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("claimOwnership_filePreview")
    }
}
