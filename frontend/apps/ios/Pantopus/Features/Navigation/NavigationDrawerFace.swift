//
//  NavigationDrawerFace.swift
//  Pantopus
//
//  Whose menu it is, on the side menu's card and in its switcher (2026-12-21): the person's photo or the business's
//  logo, over their initials while it loads and when there is none. A Home, and a person with no name yet, keep the
//  pillar's icon.
//

import SwiftUI

struct NavigationDrawerFace: View {
    let pillar: NavigationDrawerPillar
    var name = ""
    var photo: URL?
    /// The menu's card: a filled circle. The switcher's rows are a tinted square.
    var isCard = false

    private var ink: Color {
        isCard ? Theme.Color.appTextInverse : pillar.tint
    }

    private var initials: String {
        name.split(separator: " ")
            .compactMap(\.first)
            .filter { $0.isLetter || $0.isNumber }
            .prefix(2)
            .map { String($0).uppercased() }
            .joined()
    }

    var body: some View {
        ZStack {
            isCard ? pillar.tint : pillar.tintBackground
            if initials.isEmpty {
                Icon(pillar.icon, size: 19, strokeWidth: 2.2, color: ink)
            } else {
                Text(initials)
                    .font(.system(size: 14.5, weight: .bold))
                    .foregroundStyle(ink)
            }
            if let photo {
                CachedAsyncImage(url: photo) { image in
                    // A logo with a clear background doesn't show the letters through it.
                    image.resizable().scaledToFill().background(Theme.Color.appSurface)
                } placeholder: {
                    Color.clear
                }
            }
        }
        .frame(width: 38, height: 38)
        .clipShape(RoundedRectangle(cornerRadius: isCard ? 19 : Radii.md))
        .accessibilityHidden(true)
    }
}
