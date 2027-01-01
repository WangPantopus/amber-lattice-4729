//
//  CrewDayStopDTOs.swift
//  Pantopus
//
//  Work that stops before it is finished (`backend/services/crewDay/stops.js`): why, who was told, and what was done until then.
//

import Foundation

/// Why the work stops, as the server knows it. The words are what the worker taps.
enum CrewDayStopReason: String, Codable, CaseIterable, Identifiable {
    case hurt, unsafe, weBroke = "we_broke", wrongHome = "wrong_home", time, weather, other

    var id: String {
        rawValue
    }

    /// Danger, damage or a wrong home can stop a visit that hasn't begun, too.
    var isEarly: Bool {
        [.hurt, .unsafe, .weBroke, .wrongHome].contains(self)
    }
}

/// What may be done at a home on its day without having read anything that morning (`on_day`). It allows nothing by itself:
/// the server checks everything when it arrives.
struct CrewDayOnDayDTO: Decodable, Hashable {
    struct Reason: Decodable, Hashable {
        @Kept var key: String
        /// False: only for work that has begun.
        @Kept var beforeStart: Bool

        private enum CodingKeys: String, CodingKey {
            case key
            case beforeStart = "before_start"
        }
    }

    /// Midnight where the visit is, and the next one.
    let from: String
    let until: String
    @Kept var report: Bool
    @KeptList var stop: [Reason]
}

/// A stop as its crew reads it.
struct CrewDayStopDTO: Decodable, Hashable {
    struct Report: Decodable, Hashable {
        @Kept var done: [String]
        @KeptPart var note: String?
        @KeptList var photos: [CrewDayPhotoDTO]
        @KeptPart var atText: String?

        private enum CodingKeys: String, CodingKey {
            case done, note, photos
            case atText = "at_text"
        }
    }

    @Kept var reason: String
    @Kept var reasonText: String
    @Kept var atText: String
    /// "Pressed 10:42 AM, received 11:05 AM", where the two lie apart.
    @KeptPart var timesText: String?
    /// Danger, damage or a wrong home: Pantopus support answers before anybody goes on.
    @Kept var urgent: Bool
    @Kept var cleared: Bool
    /// Who was told. The server's words only: this phone never says it by itself.
    @KeptPart var toldText: String?
    @KeptPart var holdText: String?
    @KeptPart var note: String?
    @KeptPart var report: Report?

    /// Nobody goes on here until support says so.
    var waits: Bool {
        urgent && !cleared
    }

    private enum CodingKeys: String, CodingKey {
        case reason, urgent, cleared, note, report
        case reasonText = "reason_text"
        case atText = "at_text"
        case timesText = "times_text"
        case toldText = "told_text"
        case holdText = "hold_text"
    }
}

/// The same stop as the household reads it.
struct CrewDayVisitStopDTO: Decodable, Hashable {
    @Kept var reasonText: String
    @Kept var atText: String
    @KeptPart var holdText: String?

    private enum CodingKeys: String, CodingKey {
        case reasonText = "reason_text"
        case atText = "at_text"
        case holdText = "hold_text"
    }
}

/// What became of a stop. Every part may be missing: the page is null for somebody who isn't on the route any more, and an
/// older server says nothing about the stop itself. Any answer at all means that the server has it.
struct CrewDayStopAnswer: Decodable {
    struct Sent: Decodable, Hashable {
        /// `stopped`, `again` or `support`.
        @Kept var taken: String
        @Kept var text: String
    }

    @KeptPart var home: CrewDayHomePageDTO?
    @KeptPart var stopSent: Sent?

    private enum CodingKeys: String, CodingKey {
        case home
        case stopSent = "stop_sent"
    }
}

/// A reason, and nothing else that has to be there.
struct CrewDayStopBody: Encodable, Hashable {
    let reason: String
    let note: String?
    /// When Stop was pressed, by this phone's clock. People read it; every deadline runs from when the stop arrived.
    let capturedAt: String

    private enum CodingKeys: String, CodingKey {
        case reason, note
        case capturedAt = "captured_at"
    }
}

struct CrewDayStopReportBody: Encodable, Hashable {
    let done: [String]
    let note: String?
    let photoPaths: [String]

    private enum CodingKeys: String, CodingKey {
        case done, note
        case photoPaths = "photo_paths"
    }
}
