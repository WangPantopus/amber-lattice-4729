//
//  PulsePostWindowLink.swift
//  Pantopus
//
//  The window a post's card opens from its right-click menu, where the app can have more than one (`AppWindowLink`).
//

import SwiftUI

extension PulsePostCardContent {
    /// The post in a window of its own, named by its title or whose it is.
    var windowLink: AppWindowLink {
        .post(id: id, title: title.flatMap { $0.isEmpty ? nil : $0 } ?? "\(authorName)'s post")
    }
}
