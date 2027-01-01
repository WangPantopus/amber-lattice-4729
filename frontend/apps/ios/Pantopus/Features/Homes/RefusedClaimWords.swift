//
//  RefusedClaimWords.swift
//  Pantopus
//
//  What a claim Pantopus turned down says, in the website's words (`RefusedHomes.tsx`): in My homes and on the page the
//  notice about it opens.
//

import Foundation

extension RefusedClaimDTO {
    var isResident: Bool {
        claimType == "resident"
    }

    /// "Pantopus couldn't confirm from your document that you own this home (December 26)."
    var words: String {
        let what = isResident ? "you live here" : "you own this home"
        let day = Self.day(refusedAt).map { " (\($0))" } ?? ""
        return "Pantopus couldn't confirm from your document that \(what)\(day)."
    }

    /// The reviewer's own words, in quotation marks.
    var quotedReason: String? {
        guard let reason = reason?.trimmingCharacters(in: .whitespacesAndNewlines), !reason.isEmpty else { return nil }
        return "\u{201C}\(reason)\u{201D}"
    }

    /// "You can send another document from January 2.", while a new claim still has to wait.
    func waits(now: Date = Date()) -> String? {
        guard let date = Self.date(canClaimAgainAt), date > now, let day = Self.day(canClaimAgainAt) else { return nil }
        return "You can send another document from \(day)."
    }

    /// For the page that takes the next document, while it still has to wait.
    var waitsOnUpload: String? {
        waits().map { "Your last document for this home wasn't approved. \($0)" }
    }

    private static func date(_ raw: String?) -> Date? {
        guard let raw else { return nil }
        let precise = ISO8601DateFormatter()
        precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return precise.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
    }

    private static func day(_ raw: String?) -> String? {
        date(raw)?.formatted(.dateTime.month(.wide).day().locale(Locale(identifier: "en_US")))
    }
}

extension MyOwnershipClaimsResponse {
    /// The refused claims still worth showing: not one for a Home the person owns by now, or is known to live in by now.
    func refusedClaims(beside homes: [MyHome]) -> [RefusedClaimDTO] {
        (refused ?? []).filter { claim in
            !homes.contains {
                $0.id == claim.homeId
                    && ($0.ownershipStatus == "verified" || (claim.isResident && $0.accessKind == "shared" && claim.needsProof != true))
            }
        }
    }
}
