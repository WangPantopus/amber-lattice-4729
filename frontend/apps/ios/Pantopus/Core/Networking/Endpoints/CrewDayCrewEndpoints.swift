//
//  CrewDayCrewEndpoints.swift
//  Pantopus
//
//  A crew's side of Crew Day, `backend/routes/crewDays.js` under `/api/crew-days`: its days, one day, one home.
//

import Foundation

/// The team a form asks about, and what the day would be, so the answer can say what is in the way for that team.
struct CrewDayJobsTeam {
    let id: String
    /// Nil: all the team has.
    let equipment: [String]?
    let service: String
    let place: CrewDayPoint?
    let radius: Int

    var query: [String: String] {
        var query = ["team_id": id, "service": service, "radius_m": String(radius)]
        query["equipment_ids"] = equipment?.joined(separator: ",")
        if let place {
            query["latitude"] = String(place.latitude)
            query["longitude"] = String(place.longitude)
        }
        return query
    }
}

/// The crew's yes to an offer; a team left out is not sent. With a group it names what the crew just read, so nobody says yes
/// to one that changed meanwhile.
struct CrewDayConfirmBody: Encodable {
    let discoverable: Bool
    let teamId: String?
    private let stops: Int?
    private let totalCents: Int?
    private let version: String?
    private let guarantee: Bool?

    init(discoverable: Bool, teamId: String?, group: CrewDayGroupDTO? = nil) {
        self.discoverable = discoverable
        self.teamId = teamId
        stops = group?.stops
        totalCents = group?.totalCents
        version = group?.version
        guarantee = group?.can?.guarantee == true ? true : nil
    }

    private enum CodingKeys: String, CodingKey {
        case discoverable, stops, version, guarantee
        case teamId = "team_id"
        case totalCents = "total_cents"
    }
}

enum CrewDayCrewEndpoints {
    private static let base = CrewDayEndpoints.base

    private static func home(_ id: String) -> String {
        "\(base)/homes/\(id)"
    }

    static func packages(businessId: String, service: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/business/\(businessId)/packages/\(service)")
    }

    static func scope(home id: String, answers: CrewDayFit) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/scope", body: ["answers": answers])
    }

    // MARK: Its days

    /// `GET /business/:businessId`. Route `backend/routes/crewDays.js:133`.
    static func list(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/business/\(businessId)", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /business/:businessId/my-stops`: this worker's own stops, opaque. 404 with `NOT_ON_TEAM` once they aren't on the team.
    static func myStops(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/business/\(businessId)/my-stops")
    }

    /// `GET /my-stops/:id`: may a kept report go? Any date, no business, no trace.
    static func mayReport(home id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/my-stops/\(id)")
    }

    /// `GET /business/:businessId/jobs?date=`: its other jobs on a date, and what the first paid days take then. `day` is the day
    /// being edited, which doesn't stand in its own way; `rainFor` the visit's date, where the one asked about is its rain date.
    /// With `start` and `end` it also says whether those hours are in daylight, and whether the saved day's people are free.
    static func jobs(
        businessId: String,
        date: String,
        day: String? = nil,
        rainFor: String? = nil,
        start: String? = nil,
        end: String? = nil,
        team: CrewDayJobsTeam? = nil
    ) -> Endpoint {
        var query = ["date": date, "day": day, "rain_for": rainFor, "start": start, "end": end].compactMapValues { $0 }
        query.merge(team?.query ?? [:]) { first, _ in first }
        return Endpoint(method: .get, path: "\(base)/business/\(businessId)/jobs", query: query)
    }

    /// `POST /`: a new day, opened at once or kept as a draft. Route `backend/routes/crewDays.js:135`.
    static func create(_ body: CrewDayFormBody) -> Endpoint {
        Endpoint(method: .post, path: base, body: body)
    }

    /// `POST /requests/:id/decline`. Route `backend/routes/crewDays.js:128`.
    static func decline(requestId: String, businessId: String, note: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/requests/\(requestId)/decline", body: ["note": note, "business_id": businessId])
    }

    // MARK: One day

    /// `GET /:id/crew`. Route `backend/routes/crewDays.js:141`.
    static func day(_ id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/\(id)/crew", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PATCH /:id`. Route `backend/routes/crewDays.js:142`.
    static func edit(day id: String, _ body: CrewDayEditBody) -> Endpoint {
        Endpoint(method: .patch, path: "\(base)/\(id)", body: body)
    }

    /// `POST /:id/open` and `/confirm`. Routes `backend/routes/crewDays.js:143` and `:144`.
    /// `notTaxed`: the crew's word about its work, where it wasn't given before.
    static func open(day id: String, notTaxed: Bool = false) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/open", body: notTaxed ? ["not_taxed": true] : [:])
    }

    static func confirm(day id: String, homes: Int, dispatchGuard: @escaping @MainActor @Sendable () throws -> Void) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/confirm", body: ["homes": homes], timeout: 45, dispatchGuard: dispatchGuard)
    }

    /// `POST /:id/cancel`. Route `backend/routes/crewDays.js:145`.
    static func cancel(day id: String, reason: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/cancel", body: ["reason": reason], timeout: 45)
    }

    /// `POST /:id/propose-dates`: moves the whole day. Route `backend/routes/crewDays.js:146`.
    static func move(day id: String, _ body: CrewDayDatesBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/propose-dates", body: body, timeout: 45)
    }

    /// `POST /:id/message-all`. The same `number` again is the same message. Route `backend/routes/crewDays.js:147`.
    static func messageAll(day id: String, text: String, number: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/message-all", body: ["text": text, "client_request_id": number])
    }

    /// `GET /business/:id/grow`: the coming days that still take homes. A server from before it doesn't know the address.
    static func grow(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/business/\(businessId)/grow")
    }

    /// `GET /business/:id/results?before=`: how finished days went, for whoever may see money there.
    static func results(businessId: String, before: String? = nil) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/business/\(businessId)/results", query: before.map { ["before": $0] } ?? [:])
    }

    /// `GET /business/:id/guest-ratings`: 404 for who may not see the business's reviews.
    static func guestRatings(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/business/\(businessId)/guest-ratings")
    }

    /// `GET /business/:id/results/seasons`: settled days of the last two years.
    static func seasons(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/business/\(businessId)/results/seasons")
    }

    static func result(day id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/\(id)/result")
    }

    static func setCosts(day id: String, _ body: CrewDayOwnCostsBody) -> Endpoint {
        Endpoint(method: .put, path: "\(base)/\(id)/own-costs", body: body)
    }

    static func statement(day id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/\(id)/statement")
    }

    /// The same as a file.
    static func statementFile(day id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/\(id)/statement.csv", headers: ["Accept": "text/csv"])
    }

    /// `PUT /:id/walk-ups`: whether homes may join on the day itself.
    static func walkUps(day id: String, isOn: Bool, spareMinutes: Int) -> Endpoint {
        Endpoint(method: .put, path: "\(base)/\(id)/walk-ups", body: WalkUps(on: isOn, spareMinutes: spareMinutes))
    }

    private struct WalkUps: Encodable {
        let on: Bool
        let spareMinutes: Int

        private enum CodingKeys: String, CodingKey {
            case on
            case spareMinutes = "spare_minutes"
        }
    }

    /// `GET /:id/past-customers`: homes near this day that said they want to hear.
    static func past(day id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/\(id)/past-customers")
    }

    /// `POST /:id/invite-chosen`: an address of its own, since a server from before the choice would write to everybody.
    static func invite(day id: String, chosen ids: [String]) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/invite-chosen", body: ["ids": ids], timeout: 45)
    }

    /// `POST /:id/route/order`. Route `backend/routes/crewDays.js:149`.
    static func order(day id: String, homeIds: [String]) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/route/order", body: ["booking_ids": homeIds])
    }

    /// `POST /:id/running-late`. The same `number` again is the same word. Route `backend/routes/crewDays.js:150`.
    static func runningLate(day id: String, minutes: Int, date: String, number: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base)/\(id)/running-late",
            body: Late(minutes: minutes, date: date, clientRequestId: number)
        )
    }

    private struct Late: Encodable {
        let minutes: Int
        let date: String
        let clientRequestId: String

        private enum CodingKeys: String, CodingKey {
            case minutes, date
            case clientRequestId = "client_request_id"
        }
    }

    // MARK: One home

    /// `GET /homes/:id`. Route `backend/routes/crewDays.js:156`.
    static func read(home id: String) -> Endpoint {
        Endpoint(method: .get, path: home(id), cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /homes/:id/messages`. Route `backend/routes/crewDays.js:157`.
    static func message(home id: String, text: String) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/messages", body: ["text": text])
    }

    /// `POST /homes/:id/quote`. Route `backend/routes/crewDays.js:161`.
    static func quote(home id: String, totalCents: Int, scope: String, minutes: Int?) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/quote", body: Quote(totalCents: totalCents, scope: scope, minutes: minutes))
    }

    /// `POST /homes/:id/decline` and `/release`. Routes `backend/routes/crewDays.js:162` and `:163`.
    static func decline(home id: String, note: String) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/decline", body: ["note": note])
    }

    static func release(home id: String, note: String) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/release", body: ["note": note], timeout: 45)
    }

    /// `POST /homes/:id/extra`, taken back with `DELETE`. Routes `backend/routes/crewDays.js:164` and `:165`.
    static func extra(home id: String, _ body: CrewDayExtraBody) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/extra", body: body)
    }

    /// `POST /homes/:id/extra-note`: what a worker found, for whoever may price it.
    static func extraNote(home id: String, _ body: CrewDayExtraBody) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/extra-note", body: body)
    }

    static func withdrawExtra(home id: String) -> Endpoint {
        Endpoint(method: .delete, path: "\(home(id))/extra")
    }

    /// `POST /homes/:id/problem-answer`: what the crew offers about a report.
    static func answerProblem(home id: String, _ body: CrewDayProblemAnswerBody) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/problem-answer", body: body)
    }

    /// `POST /homes/:id/problem-done`: the return visit is finished.
    static func problemDone(home id: String, note: String, photoPaths: [String]) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/problem-done", body: Returned(note: note, photoPaths: photoPaths))
    }

    private struct Returned: Encodable {
        let note: String
        let photoPaths: [String]

        private enum CodingKeys: String, CodingKey {
            case note
            case photoPaths = "photo_paths"
        }
    }

    /// `POST /homes/:id/photos/take-out`: one photo of a report that was sent. `instead` takes its place where it was the
    /// report's only one. Route `backend/routes/crewDays.js:333`.
    static func takeOutPhoto(
        home id: String, path: String, instead: String?, dispatchGuard: @escaping @MainActor @Sendable () throws -> Void
    ) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(home(id))/photos/take-out",
            body: TakenOut(path: path, photoPaths: instead.map { [$0] }),
            retries: false,
            dispatchGuard: dispatchGuard
        )
    }

    private struct TakenOut: Encodable {
        let path: String
        let photoPaths: [String]?

        private enum CodingKeys: String, CodingKey {
            case path
            case photoPaths = "photo_paths"
        }
    }

    /// `POST /homes/:id/problem-appeal`: support's decision looked at again, once.
    static func appeal(home id: String, note: String) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/problem-appeal", body: ["note": note])
    }

    /// `POST /homes/:id/propose-dates`. Route `backend/routes/crewDays.js:166`.
    static func offerTime(home id: String, _ body: CrewDayDatesBody) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/propose-dates", body: body, timeout: 45)
    }

    /// `POST /homes/:id/ask`: one more `photo`, or to see the `address`, while a price is worked out.
    static func ask(home id: String, kind: String, note: String = "") -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/ask", body: note.isEmpty ? ["kind": kind] : ["kind": kind, "note": note])
    }

    static func endAsk(home id: String, ask: String) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/ask-end", body: ["id": ask])
    }

    /// `POST /homes/:id/ask-date-answer`. A yes may place the hold for the new date first.
    static func answerDate(home id: String, _ body: CrewDayDateAnswerBody) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/ask-date-answer", body: body, timeout: 45)
    }

    /// `POST /homes/:id/on-the-way`. Route `backend/routes/crewDays.js:167`.
    static func onTheWay(home id: String, from: Date, to: Date) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/on-the-way", body: [
            "eta_start": from.formatted(.iso8601),
            "eta_end": to.formatted(.iso8601)
        ])
    }

    /// `POST /homes/:id/start`. Route `backend/routes/crewDays.js:168`.
    static func start(home id: String, dispatchGuard: @escaping @MainActor @Sendable () throws -> Void) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/start", body: [String: String](), dispatchGuard: dispatchGuard)
    }

    /// `POST /homes/:id/cant-get-in`. Route `backend/routes/crewDays.js:169`.
    static func cantGetIn(home id: String, note: String) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/cant-get-in", body: ["note": note])
    }

    /// `POST /homes/:id/done`: photos and a summary. Route `backend/routes/crewDays.js:170`.
    /// `capturedAt` is when the photos were taken, by the phone's own clock; it decides nothing.
    static func done(
        home id: String,
        body: Done,
        dispatchGuard: @escaping @MainActor @Sendable () throws -> Void
    ) -> Endpoint {
        Endpoint(method: .post, path: "\(home(id))/done", body: body, dispatchGuard: dispatchGuard)
    }

    private struct Quote: Encodable {
        let totalCents: Int
        let scope: String
        let minutes: Int?

        private enum CodingKeys: String, CodingKey {
            case scope, minutes
            case totalCents = "total_cents"
        }
    }

    /// `POST /business/:businessId/worth`: whether the discount is worth it, for the form as it stands. Keeps nothing. Route
    /// `backend/routes/crewDays.js:222`.
    static func worth(businessId: String, _ body: CrewDayWorthItBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/business/\(businessId)/worth", body: body)
    }

    // MARK: Offers and usual terms

    static func offer(toRequest id: String, _ body: CrewDayOfferBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/requests/\(id)/offers", body: body)
    }

    static func calendar(offer id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/offers/\(id)/calendar", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// The crew's yes: only now a day opens, at the terms it offered. `teamId` where another team goes than the one offered.
    static func confirm(offer id: String, discoverable: Bool, teamId: String? = nil, group: CrewDayGroupDTO? = nil) -> Endpoint {
        let body = CrewDayConfirmBody(discoverable: discoverable, teamId: teamId, group: group)
        return Endpoint(method: .post, path: "\(base)/offers/\(id)/confirm", body: body, timeout: 45)
    }

    static func decline(offer id: String, note: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/offers/\(id)/decline", body: ["note": note])
    }

    static func withdraw(offer id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/offers/\(id)/withdraw", body: [String: String]())
    }

    /// The crew's yes before the homes are there. The day may open in that very moment. Route `backend/routes/crewDays.js:277`.
    static func sayYesAhead(offer id: String, _ body: CrewDayYesAheadBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/offers/\(id)/yes-ahead", body: body, timeout: 45)
    }

    static func takeYesBack(offer id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/offers/\(id)/yes-ahead/take-back", body: [String: String]())
    }

    /// Replaces the whole template of one kind of work.
    static func saveUsual(businessId: String, service: String, _ fields: CrewDayFormBody.Fields) -> Endpoint {
        Endpoint(method: .put, path: "\(base)/business/\(businessId)/templates/\(service)", body: fields)
    }

    static func forgetUsual(businessId: String, service: String) -> Endpoint {
        Endpoint(method: .delete, path: "\(base)/business/\(businessId)/templates/\(service)")
    }

    struct Done: Encodable {
        let photoPaths: [String]
        let summary: String
        let capturedAt: String?
        let proof: [String: [String]]?
        let proofNote: String?

        private enum CodingKeys: String, CodingKey {
            case summary, proof
            case proofNote = "proof_note"
            case photoPaths = "photo_paths"
            case capturedAt = "captured_at"
        }
    }
}
