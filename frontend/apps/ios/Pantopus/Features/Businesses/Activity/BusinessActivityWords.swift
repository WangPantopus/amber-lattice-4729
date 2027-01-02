//
//  BusinessActivityWords.swift
//  Pantopus
//
//  What the activity log (`BusinessActivityLogViewModel`) says of each logged action.
//

import Foundation

/// Each logged action in plain words, the same on iPhone, Android and the web (`ActivityTab.tsx`). One this app has no words
/// for yet says where it happened, never its code.
enum BusinessActivityWords {
    private static let known: [String: String] = [
        "create_business": "Set up the business",
        "delete_business": "Deleted the business",
        "update_profile": "Updated the profile",
        "publish": "Published the page",
        "unpublish": "Took the page down",
        "create_location": "Added a location",
        "update_location": "Changed a location",
        "delete_location": "Removed a location",
        "create_mailing_address": "Saved the mailing address",
        "set_hours": "Changed the weekly hours",
        "assistant.paused": "Paused Pantopus\u{2019}s help",
        "assistant.resumed": "Resumed Pantopus\u{2019}s help",
        "create_special_hours": "Added holiday hours",
        "update_special_hours": "Changed holiday hours",
        "delete_special_hours": "Removed holiday hours",
        "create_catalog_item": "Added an item",
        "update_catalog_item": "Changed an item",
        "delete_catalog_item": "Archived an item",
        "reorder_catalog": "Reordered the items",
        "bulk_update_catalog": "Changed several items",
        "catalog_booking_request": "Asked to book a service",
        "catalog.booking_on": "Turned on online booking for a service",
        "catalog.booking_off": "Turned off online booking for a service",
        "catalog.import_published": "Published an imported catalog",
        "catalog.sold_out": "Marked an item sold out",
        "catalog.back_in_stock": "Put an item back in stock",
        "catalog.batch_offered": "Offered a batch",
        "catalog.batch_changed": "Changed a batch",
        "catalog.batch_taken_back": "Stopped orders for a batch",
        "catalog.batch_ended": "Sold an item without a batch again",
        "commerce.settings_update": "Changed the order settings",
        "orders.accept": "Accepted an order",
        "orders.completed": "Handed over an order",
        "orders.no_show": "Marked an order not picked up",
        "orders.decline": "Declined an order",
        "orders.cancel": "Cancelled an order",
        "pos.connect": "Connected a POS",
        "pos.update": "Changed a connected POS",
        "pos.disconnect": "Disconnected a POS",
        "loyalty.save": "Changed the punch card",
        "create_page": "Added a page",
        "publish_page": "Published a page",
        "restore_revision": "Brought back an older version of a page",
        "delete_page": "Deleted a page",
        "invite_member": "Invited someone to the team",
        "create_invite": "Invited someone to the team",
        "renew_invite": "Sent a team invite again",
        "accept_invite": "Joined the team",
        "decline_invite": "Declined a team invite",
        "update_seat": "Changed someone's place on the team",
        "remove_member": "Removed someone from the team",
        "remove_seat": "Removed someone from the team",
        "self_leave": "Left the team",
        "change_role": "Changed someone's role",
        "apply_role_preset": "Changed someone's role",
        "toggle_permission": "Changed someone's permissions",
        "transfer_ownership": "Transferred ownership",
        "finance.invoice_send": "Sent an invoice",
        "finance.invoice_void": "Cancelled an invoice",
        "finance.pay_link_create": "Made a payment link",
        "finance.refund": "Refunded a customer",
        "finance.counter_qr_tips": "Changed tips at the counter",
        "quotes.send": "Sent a quote",
        "quotes.revise": "Changed a quote",
        "quotes.withdraw": "Withdrew a quote",
        "quotes.bill": "Sent a quote's final bill",
        "quotes.book_visit": "Booked a quote's visit",
        "quotes.unschedule": "Took a quote's visit off the calendar",
        "quotes.deadline_cancel": "Closed an unscheduled quote and refunded its deposit",
        "customers.meta_update": "Updated a customer's note or tags",
        "review.responded": "Replied to a review",
        "review.response_edited": "Changed a reply to a review",
        "review.response_removed": "Removed a reply to a review",
        "pulse.reply": "Replied on Pulse",
        "pulse.reply_deleted": "Deleted a reply on Pulse",
        "moments.post": "Shared a Business Moment",
        "moments.reply": "Replied to a Moment",
        "moments.deleted": "Deleted a Business Moment",
        "plans.post": "Posted a plan",
        "plans.edit": "Changed a plan",
        "plans.cancel": "Cancelled a plan",
        "plans.accept": "Accepted someone into a plan",
        "plans.decline": "Declined someone for a plan",
        "plans.remove": "Removed someone from a plan",
        "coupons.redeem": "Redeemed a coupon",
        "mail_campaign.create": "Started a mail campaign",
        "mail_campaign.update": "Changed a mail campaign",
        "mail_campaign.funded": "Paid for a mail campaign",
        "mail_campaign.fund_started": "Started paying for a mail campaign",
        "mail_campaign.pause": "Paused a mail campaign",
        "mail_campaign.resume": "Resumed a mail campaign",
        "mail_campaign.end": "Ended a mail campaign",
        "mail_campaign.send_note": "Sent a note to customers",
        "stripe_connect": "Set up payouts",
        "entity_fee_set": "Pantopus fee set for this kind of business",
        "set_fee_override": "Pantopus fee changed",
        "update_private": "Updated the legal details",
        "upload_verification_evidence": "Sent verification documents",
        "review_verification": "Reviewed the verification documents",
        "admin_review_verification": "Reviewed the verification documents",
        "self_attest": "Confirmed the business's details",
        "business_claim.proved": "Proved the business is theirs",
        "business_claim.kyb_mismatch": "Flagged a payout account in another name",
        "business_file.confirm": "Confirmed a line in the business file",
        "business_file.fix": "Corrected a line in the business file",
        "business_file.hide": "Hid a line in the business file",
        "business_file.unhide": "Showed a line in the business file again",
        "business_file.respond": "Answered a line in the business file",
        "business_file.unrespond": "Removed an answer in the business file",
        "claim_founding_offer": "Claimed the founding offer",
        "assistant.visit_moved": "Approved a new time for a visit"
    ]

    /// Where an action without words of its own happened, by what its code contains; the first that fits.
    private static let areas: [(name: String, marks: [String])] = [
        ("Orders", ["orders", "commerce"]),
        ("Quotes", ["quote"]),
        ("Money", ["finance", "stripe", "fee", "invoice"]),
        ("Loyalty & Offers", ["mail_campaign", "coupon", "loyalty"]),
        ("the legal details", ["business_file", "business_claim", "verification", "legal"]),
        ("Reviews", ["review"]),
        ("Customers", ["customers"]),
        ("the business's posts", ["moments", "pulse", "plans"]),
        ("the team", ["member", "invite", "role", "permission", "seat", "ownership"]),
        ("Locations & hours", ["location", "hours", "address"]),
        ("the catalog", ["catalog", "pos."]),
        ("the public page", ["page", "profile", "publish"])
    ]

    static func words(for entry: BusinessActivityEntryDTO) -> String {
        let area = areas.first { $0.marks.contains(where: entry.action.contains) }?.name ?? "the business"
        let words = known[entry.action] ?? "Changed something in \(area)"
        return entry.detail.map { "\(words): \($0)" } ?? words
    }

    static func icon(for action: String) -> PantopusIcon {
        if action.hasPrefix("finance") || action.hasPrefix("quotes") || action == "stripe_connect" { return .receiptText }
        if action.hasPrefix("mail_campaign") || action.hasPrefix("coupons") { return .mail }
        if action.hasPrefix("orders") || action.hasPrefix("commerce") { return .shoppingBag }
        if action.contains("location") { return .mapPin }
        if action.contains("hours") { return .clock }
        if action.contains("catalog") { return .tag }
        let team = ["member", "invite", "role", "permission", "leave", "ownership"]
        if team.contains(where: action.contains) { return .users }
        return action.hasPrefix("review") ? .star : .pencil
    }
}
