//
//  ContentDetailLocationMap.swift
//  Pantopus
//
//  Where a task or a listing is, for the small map on its page: an exact spot, or a circle with the place somewhere in it.
//

import Foundation

/// Interactive mini map for where a task or something for sale is — tap to
/// open a full-screen explorer with pan and zoom (mirrors the RN / web gig
/// detail map).
public struct ContentDetailLocationMap: Sendable, Hashable {
    public enum Subject: Sendable, Hashable {
        case task, listing
    }

    public let latitude: Double
    public let longitude: Double
    /// When true, render a privacy circle (`areaRadius`) instead of an exact pin.
    public let isApproximate: Bool
    public let footnote: String
    public let category: GigsCategory
    public let subject: Subject

    public init(
        latitude: Double,
        longitude: Double,
        isApproximate: Bool,
        footnote: String,
        category: GigsCategory,
        subject: Subject = .task
    ) {
        self.latitude = latitude
        self.longitude = longitude
        self.isApproximate = isApproximate
        self.footnote = footnote
        self.category = category
        self.subject = subject
    }

    /// In meters. The server moves a listing's point by at most about 1,250 m, so its circle always has the place in it.
    var areaRadius: Double {
        subject == .task ? 500 : 1250
    }

    /// Under "Approximate area". A listing's words only say "near", as on Android and the website.
    var areaWords: String {
        subject == .task
            ? "The circle covers about 500 m around the actual location."
            : "It\u{2019}s somewhere near here, not at this exact spot."
    }

    var spokenName: String {
        if subject == .listing { return "Map of about where it is" }
        return isApproximate ? "Approximate task location map" : "Task location map"
    }
}
