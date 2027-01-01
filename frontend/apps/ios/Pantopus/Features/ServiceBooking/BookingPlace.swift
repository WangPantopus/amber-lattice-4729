//
//  BookingPlace.swift
//  Pantopus
//
//  Where a booking happens (business Wave C): for a business's booking, the
//  server's words and nothing made up; for a person's or a home's, as before.
//

import Foundation

@MainActor
enum BookingPlace {
    struct Line {
        let title: String?
        let sub: String?
        let icon: PantopusIcon
    }

    /// `usualSub` goes under a video or phone call's own line.
    static func line(whereText: String?, ownerType: String?, mode: String?, detail: String?, usualSub: String?) -> Line {
        if let whereText { return Line(title: whereText, sub: nil, icon: .mapPin) }
        let isBusiness = ownerType?.lowercased() == "business"
        if isBusiness, !["phone", "video", "custom"].contains((mode ?? "").lowercased()) {
            return Line(title: nil, sub: nil, icon: .mapPin)
        }
        let usual = DiscoveryLocation.label(mode: mode, detail: detail)
        return Line(title: usual ?? "Details to follow", sub: usual == nil ? nil : usualSub, icon: .video)
    }

    static var isSignedIn: Bool {
        if case .signedIn = AuthManager.shared.state { return true }
        return false
    }
}
