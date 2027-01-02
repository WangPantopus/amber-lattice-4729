//
//  CrewDayEndpoints.swift
//  Pantopus
//
//  Crew Day, `backend/routes/crewDays.js` under `/api/crew-days`: the invitation and a household's visit. In the app a
//  person is always signed in, so the household is the account: an email code and a private link's token stay the web's.
//

import Foundation

enum CrewDayEndpoints {
    static let base = "/api/crew-days"

    private static func visit(_ id: String) -> String {
        "\(base)/visits/\(id)"
    }

    /// `GET /api/ai/health`: whether Ask Pantopus can read Crew Days. Route `backend/routes/ai.js`.
    static var askReads: Endpoint {
        Endpoint(method: .get, path: "/api/ai/health", timeout: 8, retries: false)
    }

    // MARK: The invitation

    /// `GET /public/:code`. Route `backend/routes/crewDays.js:38`.
    static func invitation(code: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/public/\(code)")
    }

    /// `POST /public/:code/opened`: counts one opening, nothing about who. Route `backend/routes/crewDays.js:39`.
    static func opened(code: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base)/public/\(code)/opened",
            body: [String: String](),
            authenticated: false,
            namesDevice: false
        )
    }

    /// `POST /public/:code/quote`: the price for a home, kept nowhere. Route `backend/routes/crewDays.js:40`.
    static func price(code: String, _ body: CrewDayPriceBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/public/\(code)/quote", body: body)
    }

    /// `POST /public/:code/start`: a question, a price or a place in line. Route `backend/routes/crewDays.js:51`.
    static func start(code: String, _ body: CrewDayDetailsBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/public/\(code)/start", body: body)
    }

    /// `GET /public/business/:businessId`. Route `backend/routes/crewDays.js:42`.
    static func ofBusiness(_ businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/public/business/\(businessId)")
    }

    // MARK: A household

    /// `GET /mine`: Your Crew Days. Route `backend/routes/crewDays.js:70`.
    static func mine() -> Endpoint {
        Endpoint(method: .get, path: "\(base)/mine")
    }

    /// `GET /today`. Route `backend/routes/crewDays.js:71`.
    static func today() -> Endpoint {
        Endpoint(method: .get, path: "\(base)/today")
    }

    /// `POST /:id/dismiss`: "Not for me" on Today, for good. Route `backend/routes/crewDays.js:129`.
    static func dismiss(dayId: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(dayId)/dismiss", body: [String: String]())
    }

    /// `POST /requests`: asks one crew, or any, for a day. Route `backend/routes/crewDays.js:126`.
    static func ask(_ body: CrewDayAskBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/requests", body: body)
    }

    /// `POST /requests/:id/withdraw`. Route `backend/routes/crewDays.js:127`.
    static func withdraw(requestId: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/requests/\(requestId)/withdraw", body: [String: String]())
    }

    static func homeSave(visit id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(visit(id))/home-save")
    }

    /// `shown`: what the preview said of who can read it and of the price. If either changed since, nothing is saved.
    static func saveToHome(visit id: String, showsPrice: Bool, shown: String?) -> Endpoint {
        struct Body: Encodable {
            let showPrice: Bool
            let shown: String?

            private enum CodingKeys: String, CodingKey {
                case shown
                case showPrice = "show_price"
            }
        }
        return Endpoint(method: .post, path: "\(visit(id))/home-save", body: Body(showPrice: showsPrice, shown: shown))
    }

    // MARK: A street's request

    /// One request, as its own home, one that joined or a neighbor reads it. Route `backend/routes/crewDays.js`, `/requests/:id`.
    static func request(_ id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/requests/\(id)")
    }

    static func change(request id: String, _ change: CrewDayRequestChange) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/requests/\(id)/change", body: change)
    }

    /// "Count me in", for one home. It books, holds and charges nothing.
    static func join(request id: String, homeId: String, fit: CrewDayFit) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/requests/\(id)/interest", body: CrewDayInterestBody(homeId: homeId, fit: fit))
    }

    /// `GET /questions`: what a home is asked for each kind of work. An older server has no such page.
    static func questions() -> Endpoint {
        Endpoint(method: .get, path: "\(base)/questions")
    }

    /// Out again: for one home, or for all of theirs.
    static func leave(request id: String, homeId: String?) -> Endpoint {
        Endpoint(method: .delete, path: "\(base)/requests/\(id)/interest", query: homeId.map { ["home_id": $0] } ?? [:])
    }

    static func notInterested(request id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/requests/\(id)/not-interested", body: [String: String]())
    }

    /// `choose`, `change-mind`, `recommend` or `ask-again`: each answers with the whole request.
    static func offer(_ id: String, _ step: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/offers/\(id)/\(step)", body: [String: String]())
    }

    static func recommend(offer id: String, _ isOn: Bool) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/offers/\(id)/recommend", body: ["on": isOn])
    }

    /// This home's own yes to an offer, its first choice, or its yes taken back: answers with the whole request.
    /// `POST /offers/:id/works`. Route `backend/routes/crewDays.js`.
    static func works(offer id: String, _ body: CrewDayWorksBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/offers/\(id)/works", body: body)
    }

    /// `GET /visits/:id`. Route `backend/routes/crewDays.js:81`.
    static func read(visit id: String, fresh: Bool = false) -> Endpoint {
        Endpoint(method: .get, path: visit(id), cachePolicy: fresh ? .reloadIgnoringLocalCacheData : .useProtocolCachePolicy)
    }

    /// `POST /visits/:id/details`: which home, what fits it and its note. Route `backend/routes/crewDays.js:86`.
    static func details(visit id: String, _ body: CrewDayDetailsBody) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/details", body: body)
    }

    /// `POST /visits/:id/messages`. Route `backend/routes/crewDays.js:87`.
    static func message(visit id: String, text: String) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/messages", body: ["text": text])
    }

    /// `POST /visits/:id/card-setup`: what Stripe's card sheet opens with. Route `backend/routes/crewDays.js:91`.
    /// `packageRevision`: the version of a price with the tax on top, before it is reserved.
    static func cardSetup(visit id: String, applePayNow: Bool, packageRevision: String? = nil) -> Endpoint {
        let body = CrewDayCardSetupBody(device: applePayNow ? ["apple_pay": "now"] : nil, packageRevision: packageRevision)
        return Endpoint(method: .post, path: "\(visit(id))/card-setup", body: body, retries: false)
    }

    static func bankSetup(visit id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/bank-setup", body: [String: String](), retries: false)
    }

    static func bank(visit id: String, permission: CrewDayDebitSetup.Permission) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/bank", body: permission, retries: false)
    }

    static func bankOff(
        visit id: String,
        withdrawal: CrewDayDebitWithdrawal,
        dispatchGuard: @escaping @MainActor @Sendable () throws -> Void
    ) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/bank-off", body: withdrawal, retries: false, dispatchGuard: dispatchGuard)
    }

    /// `POST /visits/:id/reserve`: accepts one quote, for the total it showed. Route `backend/routes/crewDays.js:92`.
    static func reserve(visit id: String, _ body: CrewDayReserveBody) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/reserve", body: body, timeout: 45)
    }

    /// `POST /visits/:id/card`: another card, tried at once. Route `backend/routes/crewDays.js:93`.
    static func card(visit id: String, _ body: CrewDayCardBody) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/card", body: body, timeout: 45)
    }

    /// `POST /visits/:id/card-check`: what Stripe says after the bank's approval. Route `backend/routes/crewDays.js:95`.
    /// `shown` is the server's code of the card and the hold this is about: another one by then, and nothing is taken for it.
    static func cardCheck(visit id: String, shown: String? = nil) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/card-check", body: shown.map { ["shown": $0] } ?? [:], timeout: 45)
    }

    /// `POST /visits/:id/leave`. Route `backend/routes/crewDays.js:96`.
    static func leave(visit id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/leave", body: [String: String](), timeout: 45)
    }

    /// `PUT /visits/:id/access`: an empty note takes it back. Route `backend/routes/crewDays.js:97`.
    static func access(visit id: String, note: String) -> Endpoint {
        Endpoint(method: .put, path: "\(visit(id))/access", body: ["note": note])
    }

    /// `POST /visits/:id/gate-ready`. Route `backend/routes/crewDays.js:98`.
    static func gateReady(visit id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/gate-ready", body: [String: String]())
    }

    /// `POST /visits/:id/new-date`: a date offered, or `cancel`. Route `backend/routes/crewDays.js:99`.
    static func newDate(visit id: String, _ body: CrewDayNewDateBody) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/new-date", body: body, timeout: 45)
    }

    /// `POST /visits/:id/share-address`: whether the crew reads the house number while it works out a price.
    static func shareAddress(visit id: String, isOn: Bool) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/share-address", body: ["on": isOn])
    }

    /// `POST /visits/:id/extra-answer`: for exactly the total it saw, with the visit's card or another one for the extra alone.
    /// Route `backend/routes/crewDays.js:100`.
    static func answerExtra(visit id: String, extra: CrewDayExtraDTO, approve: Bool, setupIntentId: String? = nil) -> Endpoint {
        let answer = ExtraAnswer(id: extra.id, approve: approve, totalCents: extra.totalCents, setupIntentId: setupIntentId)
        return Endpoint(method: .post, path: "\(visit(id))/extra-answer", body: answer, timeout: 45)
    }

    /// `POST /visits/:id/ask-answer`: yes or no to another time. A yes that moves the hold may take the bank a while.
    static func answerAsk(visit id: String, _ body: CrewDayAskAnswerBody) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/ask-answer", body: body, timeout: 45)
    }

    /// `POST /visits/:id/instead`: the household's yes to another open day. The old hold goes before a new one is asked for.
    static func move(visit id: String, to day: CrewDayInsteadDTO) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/instead", body: CrewDayInsteadBody(day), timeout: 60)
    }

    /// `POST /visits/:id/instead-no`: that day isn't shown again. It answers nothing else.
    static func notInstead(visit id: String, code: String) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/instead-no", body: ["code": code])
    }

    /// `POST /visits/:id/ask-end`: the household takes its question back.
    static func endAsk(visit id: String, ask: String) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/ask-end", body: ["id": ask])
    }

    /// `POST /visits/:id/ask-date`: days that would suit a home that has reserved.
    static func askDate(visit id: String, _ body: CrewDayWishBody) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/ask-date", body: body)
    }

    /// `POST /visits/:id/hear-again`: whether this crew may write when it is back.
    static func hearAgain(visit id: String, isOn: Bool) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/hear-again", body: ["on": isOn])
    }

    /// `POST /visits/:id/looks-good`. Route `backend/routes/crewDays.js:101`.
    /// `shown`: the sentence beside the button, where it asks the card anew.
    static func looksGood(visit id: String, shown: CrewDayPayDTO?) -> Endpoint {
        let body = CrewDayChargeBody(chargeOk: CrewDayChargeOk(shown))
        return Endpoint(method: .post, path: "\(visit(id))/looks-good", body: body, timeout: 45)
    }

    /// `POST /visits/:id/tries/:number/settle`: what became of that very tap. One that never arrived is closed in the same step.
    static func settle(visit id: String, number: UUID) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(visit(id))/tries/\(number.uuidString.lowercased())/settle",
            body: [String: String](),
            timeout: 45
        )
    }

    /// `POST /visits/:id/pay`: a payment that waits, on the card that is saved. It may answer with the bank's own approval.
    static func pay(visit id: String, shown: CrewDayPayDTO) -> Endpoint {
        let body = CrewDayChargeBody(chargeOk: CrewDayChargeOk(shown))
        return Endpoint(method: .post, path: "\(visit(id))/pay", body: body, timeout: 45)
    }

    /// `POST /visits/:id/problem`. Route `backend/routes/crewDays.js:105`.
    static func problem(visit id: String, kind: String, note: String, photoPaths: [String]) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/problem", body: Problem(kind: kind, note: note, photoPaths: photoPaths))
    }

    /// The same with nothing said yet: it opens the case, and so pauses the charge, at once. What is wrong follows.
    static func pause(visit id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/problem", body: [String: String]())
    }

    /// `POST /visits/:id/problem-withdraw`: it was a mistake, and the time to look goes on.
    static func takeBackProblem(visit id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/problem-withdraw", body: [String: String]())
    }

    /// `POST /visits/:id/problem-answer`: yes or no to the crew's offer, for exactly the total it saw, or a hand from support.
    /// `shown`: the sentence beside a yes that asks the card anew.
    static func answerOffer(
        visit id: String,
        offer: CrewDayProblemDTO.Offer?,
        answer: String,
        shown: CrewDayPayDTO? = nil
    ) -> Endpoint {
        let total = answer == "accept" && offer?.kind == "lower_price" ? offer?.totalCents : nil
        return Endpoint(
            method: .post,
            path: "\(visit(id))/problem-answer",
            body: OfferAnswer(
                offerId: offer?.id,
                answer: answer,
                totalCents: total,
                chargeOk: answer == "accept" ? CrewDayChargeOk(shown) : nil
            ),
            timeout: 45
        )
    }

    private struct OfferAnswer: Encodable {
        let offerId: String?
        let answer: String
        let totalCents: Int?
        let chargeOk: CrewDayChargeOk?

        private enum CodingKeys: String, CodingKey {
            case answer
            case chargeOk = "charge_ok"
            case offerId = "offer_id"
            case totalCents = "total_cents"
        }
    }

    /// `POST /visits/:id/problem-appeal`: support's decision looked at again, once.
    static func appeal(visit id: String, note: String) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/problem-appeal", body: ["note": note])
    }

    /// `PUT /visits/:id/photos`: the photos for its price. Route `backend/routes/crewDays.js:106`.
    static func photos(visit id: String, paths: [String]) -> Endpoint {
        Endpoint(method: .put, path: "\(visit(id))/photos", body: ["photo_paths": paths])
    }

    /// `POST /visits/:id/uploads/left-out`, or a crew's `/homes/:id/…`: a photo that isn't wanted any more goes from the
    /// storage, unless something of the visit still names it a while later.
    static func leftOut(_ path: String, of place: CrewDayPhotoPlace) -> Endpoint {
        let whose = switch place {
        case let .price(id), let .report(id): visit(id)
        case let .work(id), let .extra(id), let .answer(id): "\(base)/homes/\(id)"
        }
        return Endpoint(method: .post, path: "\(whose)/uploads/left-out", body: ["path": path])
    }

    /// `POST /visits/:id/reminder`: one reminder, in half a year or a year. Route `backend/routes/crewDays.js`.
    static func remind(visit id: String, isOn: Bool, months: Int) -> Endpoint {
        Endpoint(method: .post, path: "\(visit(id))/reminder", body: Remind(on: isOn, months: months))
    }

    private struct Remind: Encodable {
        let on: Bool
        let months: Int
    }

    /// The same switch on a server from before the choice. `PATCH /visits/:id`. Route `backend/routes/crewDays.js:107`.
    static func remind(visit id: String, isOn: Bool) -> Endpoint {
        Endpoint(method: .patch, path: visit(id), body: ["remind_next_season": isOn])
    }

    private struct ExtraAnswer: Encodable {
        let id: String
        let approve: Bool
        let totalCents: Int
        let setupIntentId: String?

        private enum CodingKeys: String, CodingKey {
            case id, approve
            case totalCents = "total_cents"
            case setupIntentId = "setup_intent_id"
        }
    }

    private struct Problem: Encodable {
        let kind: String
        let note: String
        let photoPaths: [String]

        private enum CodingKeys: String, CodingKey {
            case kind, note
            case photoPaths = "photo_paths"
        }
    }
}
