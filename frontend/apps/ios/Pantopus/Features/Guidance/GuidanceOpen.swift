//
//  GuidanceOpen.swift
//  Pantopus
//
//  This app open, for what has to leave a person their first minutes in the app (the briefings and suggestions
//  notices, `BriefingNoticeView`). Android: `GuidanceRepository.firstMinutesOver`.
//

import Foundation

struct GuidanceOpen {
    /// The account's first app open on this phone (also while that isn't known yet).
    var isFirst = true
    var beganAt: Date?

    /// Three minutes in: a notice may ask something of someone on their first open.
    var firstMinutesOver: Bool {
        beganAt.map { Date.now.timeIntervalSince($0) >= 3 * 60 } ?? false
    }
}
