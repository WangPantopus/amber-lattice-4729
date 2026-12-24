//
//  ProfileSourcesPageParts.swift
//  Pantopus
//
//  The profile's column on a wide screen, and how the page is cut beside a list.
//

import SwiftUI

/// Beside a list, cuts the page at its own top: only the top, and only there (a page never moves in or out of a list).
struct ProfilePageStaysUnderListBar: ViewModifier {
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList

    func body(content: Content) -> some View {
        if isOpenedBesideList { content.clipShape(TopEdge()) } else { content }
    }

    private struct TopEdge: Shape {
        func path(in rect: CGRect) -> Path {
            let room: CGFloat = 2000
            return Path(CGRect(x: rect.minX - room, y: rect.minY, width: rect.width + 2 * room, height: rect.height + room))
        }
    }
}

enum ProfileWidth {
    /// The profile's column: Apple's reading width, as the web holds its profile.
    static let reading: CGFloat = 672
}

extension View {
    /// The profile's screens on a wide screen (an iPad, the open iPhone Duo): one centred column of Apple's reading
    /// width, as the web holds its profile, instead of the app's wider iPad column. On a phone nothing changes.
    @MainActor func profileColumn() -> some View {
        readableColumn(width: ProfileWidth.reading)
    }
}
