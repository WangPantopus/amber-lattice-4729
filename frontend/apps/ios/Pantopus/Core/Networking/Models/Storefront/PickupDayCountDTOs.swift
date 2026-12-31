//
//  PickupDayCountDTOs.swift
//  Pantopus
//
//  One pickup day counted, as the server writes it (`GET /api/businesses/:businessId/pickup-day`,
//  `backend/services/businessCommerce/pickupDay.js`). Its rows are drawn like a mail campaign's results.
//

import Foundation

public struct PickupDayCountDTO: Decodable, Sendable, Hashable {
    /// The day shown, "2026-12-19".
    public let day: String
    /// The shop's own today: no later day can be asked for.
    public let today: String
    public let title: String
    /// Empty for a day without orders.
    public let rows: [CampaignResultsPageDTO.Row]
    public let note: String
}
