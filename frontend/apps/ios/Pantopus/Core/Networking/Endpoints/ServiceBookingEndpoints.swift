//
//  ServiceBookingEndpoints.swift
//  Pantopus
//
//  Booking a business's service online (business Wave C, behind
//  `public_scheduling`): the owner's switch, paying for a booking, and what
//  the business does when the visit is over. Shapes in `ServiceBookingDTOs.swift`.
//

import Foundation

public enum ServiceBookingEndpoints {
    /// `GET /api/businesses/:businessId/catalog/items/:itemId/booking` — route `backend/routes/businesses.js`.
    public static func booking(businessId: String, itemId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/catalog/items/\(itemId)/booking")
    }

    /// `POST /api/businesses/:businessId/catalog/items/:itemId/booking` — route `backend/routes/businesses.js`.
    public static func setBooking(businessId: String, itemId: String, body: ServiceBookingRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/catalog/items/\(itemId)/booking", body: body)
    }

    /// `POST /api/businesses/:businessId/catalog/items/:itemId/ways` — route `backend/routes/businesses.js`: what else
    /// customers can do with the service. Answers as `booking` does; the same press twice changes nothing.
    public static func setWays(businessId: String, itemId: String, body: ServiceWaysRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/catalog/items/\(itemId)/ways", body: body)
    }

    /// `POST /api/public/booking/:manageToken/confirm-payment` — route `backend/routes/schedulingPublic.js`. Safe to repeat.
    public static func confirmPayment(
        manageToken: String,
        dispatchGuard: (@MainActor @Sendable () throws -> Void)? = nil
    ) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/public/booking/\(Endpoint.pathSegment(manageToken))/confirm-payment",
            dispatchGuard: dispatchGuard
        )
    }

    /// `POST /api/public/booking/:manageToken/pay` → `{ booking, paid, clientSecret }` — route
    /// `backend/routes/schedulingPublic.js`: a booking its customer left unpaid. Safe to repeat.
    public static func pay(
        manageToken: String,
        dispatchGuard: (@MainActor @Sendable () throws -> Void)? = nil
    ) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/public/booking/\(Endpoint.pathSegment(manageToken))/pay",
            dispatchGuard: dispatchGuard
        )
    }

    /// `POST /api/scheduling/my-bookings/:bookingId/manage` → `{ manageToken }` — route `backend/routes/scheduling.js`: the
    /// signed-in customer's own booking, on any device. Asked when a row is tapped; asking again answers the same token.
    public static func manageMine(
        bookingId: String,
        dispatchGuard: (@MainActor @Sendable () throws -> Void)? = nil
    ) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/scheduling/my-bookings/\(bookingId)/manage",
            dispatchGuard: dispatchGuard
        )
    }

    /// `POST /api/scheduling/my-bookings/:bookingId/new-time { start_at, accept }` — route `backend/routes/scheduling.js`:
    /// the customer's answer to a time the business suggested. The same yes twice is answered like the first.
    public static func answerNewTime(bookingId: String, body: BookingNewTimeBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/scheduling/my-bookings/\(Endpoint.pathSegment(bookingId))/new-time", body: body)
    }

    /// `POST /api/scheduling/bookings/:bookingId/complete` — route `backend/routes/scheduling.js`: the visit is done.
    public static func complete(bookingId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/scheduling/bookings/\(bookingId)/complete")
    }

    /// `POST /api/scheduling/bookings/:bookingId/collect-balance` — route `backend/routes/scheduling.js`: an ordinary
    /// invoice for what's left. A second tap answers the same one. `expectedBalanceCents`: the sum that was shown.
    public static func collectBalance(bookingId: String, clientRequestId: String, expectedBalanceCents: Int?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/scheduling/bookings/\(bookingId)/collect-balance",
            body: CollectBalanceRequest(clientRequestId: clientRequestId, expectedBalanceCents: expectedBalanceCents)
        )
    }

    /// `POST /api/quotes/:quoteId/cancel` — route `backend/routes/quotes.js`: the customer calls off a job whose visit was
    /// unscheduled; its deposit comes back in full (decision 1). No body.
    public static func cancelQuoteJob(quoteId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/quotes/\(Endpoint.pathSegment(quoteId))/cancel")
    }
}
