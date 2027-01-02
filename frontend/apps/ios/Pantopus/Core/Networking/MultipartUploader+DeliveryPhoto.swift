//
//  MultipartUploader+DeliveryPhoto.swift
//  Pantopus
//
//  The photo of an order left at the door (field `photo`, up to 15 MB): `POST /api/businesses/:businessId/orders/:orderId/delivery-photo`,
//  route backend/routes/businessOrders.js. The answer is the order. Where it was taken goes in the body alone, never in a path or a log.
//

import Foundation

extension MultipartUploader {
    /// `session`: the sign-in it goes out with, or not at all. Throws a `StorefrontFailure`, as every other step of an order does. The same
    /// photo sent again after a lost answer is kept once.
    @MainActor
    func uploadDeliveryPhoto(_ jpeg: Data, of photo: DeliveryPhotos.Waiting, session: Int) async throws -> BusinessOrderDTO {
        var fields = [
            "client_request_id": photo.id,
            "seen": String(photo.seen),
            "source": "camera",
            "taken_at": photo.takenAt.formatted(.iso8601)
        ]
        if let place = photo.place {
            fields["latitude"] = String(place.latitude)
            fields["longitude"] = String(place.longitude)
            // As the phone gives it: the server judges what it is good for.
            fields["accuracy_m"] = String(place.accuracyMeters)
        }
        let path = StorefrontEndpoints.deliveryPhotoPath(businessId: photo.businessId, orderId: photo.orderId)
        return try await uploadOrderPhoto(jpeg, to: path, fields: fields, session: session)
    }

    /// What was packed, and the number of its seal: `POST …/orders/:orderId/delivery-seal`, same route file.
    @MainActor
    func uploadPackedPhoto(_ jpeg: Data, businessId: String, order: BusinessOrderDTO, number: String, requestId: String) async throws
        -> BusinessOrderDTO {
        try await uploadOrderPhoto(
            jpeg,
            to: StorefrontEndpoints.deliverySealPath(businessId: businessId, orderId: order.id),
            fields: [
                "client_request_id": requestId,
                "number": number,
                "seen": String(order.delivery?.rev ?? 0),
                "seen_left_out": String(order.delivery?.leftOut.count ?? 0),
                // Another one is a colleague's, and isn't replaced.
                "seen_seal": order.delivery?.seal?.at ?? ""
            ],
            session: AuthManager.shared.requestSessionGeneration
        )
    }

    /// A photo of what came back, for the customer to see: `POST …/orders/:orderId/return/photo` with the return's `id`, same route file.
    @MainActor
    func uploadReturnPhoto(_ jpeg: Data, businessId: String, orderId: String, returnId: String) async throws -> BusinessOrderDTO {
        try await uploadOrderPhoto(
            jpeg,
            to: "\(StorefrontEndpoints.shopReturnPath(businessId: businessId, orderId: orderId))/photo",
            fields: ["id": returnId],
            session: AuthManager.shared.requestSessionGeneration
        )
    }

    @MainActor
    private func uploadOrderPhoto(_ jpeg: Data, to path: String, fields: [String: String], session: Int) async throws -> BusinessOrderDTO {
        let boundary = "PantopusBoundary-\(UUID().uuidString)"
        let file = MultipartFile(fieldName: "photo", filename: "photo.jpg", mimeType: "image/jpeg", data: jpeg)
        let answer: (Data, HTTPURLResponse)
        do {
            answer = try await performUpload(
                to: apiBaseURL.appendingPathComponent(path),
                boundary: boundary,
                body: Self.buildBody(boundary: boundary, file: file, fields: fields),
                expectedSessionGeneration: session,
                // At a door the connection is often slow: no limit in total, only on nothing moving.
                patient: true
            )
        } catch let error as APIError {
            throw StorefrontAPI.failure(from: error)
        } catch is URLError {
            throw StorefrontFailure.unanswered(message: "Please try again.")
        }
        let status = answer.1.statusCode
        guard (200..<300).contains(status) else {
            let refusal = StorefrontAPI.refusal(status: status, body: answer.0)
            // A session that ended, or a fault without a reason, isn't an answer about this photo.
            throw status == 401 || refusal.code == nil && status >= 500
                ? StorefrontFailure.unanswered(message: "Please try again.") : .refused(refusal)
        }
        let order: BusinessOrderResponse = try StorefrontAPI.decode(answer.0)
        return order.order
    }
}
