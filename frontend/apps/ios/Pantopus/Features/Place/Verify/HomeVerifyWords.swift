//
//  HomeVerifyWords.swift
//  Pantopus
//
//  The words of "confirm a home without documents" (VERIFY2, contract section
//  4), in one place, with its dates. Web and Android say the same. Drawn only
//  while `verify-options` answers `version: 2`.
//

import Foundation

enum HomeVerifyWords {
    // MARK: The sheet

    static let sheetTitle = "Confirm you live here"
    static let sheetText = "It takes about a minute. We check your name and this address against records, only when you ask."
    /// While a bill or lease is the only way: a person reads it, so no minute and no records.
    static let sheetTextByAPerson = "A bill or lease works. It needs your name and this address, and a person at Pantopus reviews it."
    static let mainButton = "Confirm I live here"
    static let otherWays = "Other ways to confirm"
    static let privateLink = "I need to keep my address private"

    static let phoneRow = "We text a code, then check that your name, number and address belong together."
    static let idRow = "A photo of your ID and a selfie. Your ID needs to show this address."
    @MainActor static var locationRow: String {
        "We check your \(DeviceWords.plainName)'s location once, and once more on another night."
    }

    static let documentRow = "It needs your name and this address."

    // MARK: A check that didn't match

    static let noMatchTitle = "We couldn't confirm this automatically"
    static let noMatchText = "That's common after a move, on a family phone plan, or when your ID shows an older address. "
        + "Nothing changed. Pick another way."

    // MARK: The ID check

    static let idTitle = "Confirm with your ID"
    static let idText = "Stripe takes a photo of your ID and a selfie to check they match. We compare the name and address on it "
        + "with your account and this home."
    static let idKept = "We keep yes or no and the date, never your ID or its number."
    static let continueToStripe = "Continue to Stripe"
    static let checkingID = "Checking your ID. This usually takes under a minute."
    static let idTryAgain = "Stripe couldn't read that. Try again in good light."

    // MARK: At home, the second reading

    static let nightReading = "We'll check once more on another night, when you open Pantopus at home between 9 PM and 6 AM."
    static let nightReadingLapse = "If that doesn't happen within 14 days, the Verified mark comes off until it does."

    // MARK: Someone who owns the home

    static let ownerIDRow = "No deed needed. We compare the name on your ID with the county's owner of record."
    static let ownerDocument = "Upload a deed or tax bill"
    static let ownerDocumentRow = "A person at Pantopus reviews it."
    static let ownerConsent = "Stripe checks your ID. We send only this address to a property-records service and compare the "
        + "owner's name ourselves. We keep yes or no, never the name."
    static let ownerWaitingTitle = "You're confirmed as the owner of record"
    static let ownerNoMatch = "We couldn't match your name to the county record. That's common with a trust, a company or a "
        + "recent sale. Add a deed, closing statement or tax bill and a person will review it."
    static let addDocument = "Add a document"
    static let withAPerson = "A person at Pantopus is looking at this. We'll tell you when it's done."

    /// The same words for everyone: they never say whether anyone else is at the home.
    static func ownerWaiting(opens: String?) -> String {
        ownerOpens(opens) + " We tell anyone on Pantopus at this home. If nobody objects, there's nothing else to do."
    }

    static func ownerOpens(_ day: String?) -> String {
        day.map { "Your owner tools open on \($0)." } ?? "Your owner tools open in 7 days."
    }

    // MARK: Keeping an address private

    static let privateTitle = "Keeping your address private"
    static let privateText = [
        "Some people need their address kept out of records checks, for example in an address confidentiality program. "
            + "Don't use the phone, ID or location checks.",
        "A lease or bill works. When you add it from here, only a person at Pantopus reads it. You can cover the account numbers."
    ]
    static let privateButton = "Add a lease or bill"
    static let privateMail = "help@pantopus.com"

    // MARK: Dates

    /// "December 31", with the year when it isn't this one.
    static func day(_ iso: String?, timeZone: TimeZone = .current, now: Date = Date()) -> String? {
        PlacePresentation.parseISO(iso).map { day($0, timeZone: timeZone, now: now) }
    }

    /// The day of a `YYYY-MM-DD` date, the same day wherever the person is.
    static func calendarDay(_ text: String, now: Date = Date()) -> String? {
        let written = PlaceFormatters.date("yyyy-MM-dd", timeZone: .gmt, fixed: true)
        return written.date(from: String(text.prefix(10))).map { day($0, timeZone: .gmt, now: now) }
    }

    private static func day(_ date: Date, timeZone: TimeZone, now: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
        return PlaceFormatters.date(sameYear ? "MMMM d" : "MMMM d, yyyy", timeZone: timeZone, fixed: true).string(from: date)
    }
}

/// Stripe's hosted identity page, as the server hands it over.
enum StripeIdentityPage {
    /// Only an https page is opened. A debug build also opens the local rig's stand-in page.
    static func url(_ raw: String?) -> URL? {
        guard let raw, let url = URL(string: raw) else { return nil }
        if url.scheme?.lowercased() == "https" { return url }
        #if DEBUG
        if url.scheme?.lowercased() == "http", ["localhost", "127.0.0.1"].contains(url.host ?? "") { return url }
        #endif
        return nil
    }
}
