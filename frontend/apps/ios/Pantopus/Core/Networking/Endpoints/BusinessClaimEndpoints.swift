//
//  BusinessClaimEndpoints.swift
//  Pantopus
//
//  Fast business onboarding: find a business, read its public facts, prove
//  it's yours, and the business file. Every route answers 404 while its
//  switch (`business_claim`, `business_file`) is off for the caller.
//  Routes `backend/routes/businessClaim.js` (build contract §5).
//

import Foundation

public enum BusinessClaimEndpoints {
    // MARK: - Find

    /// `GET /api/businesses/find?q=&lat=&lng=&business_id=` — at most eight merged results; `q` may be a name, a
    /// phone or a licence/UBI/EIN number. Route `backend/routes/businessClaim.js` (`/find`).
    public static func find(
        query: String,
        latitude: Double? = nil,
        longitude: Double? = nil,
        businessId: String? = nil
    ) -> Endpoint {
        var params = ["q": query]
        if let latitude, let longitude {
            params["lat"] = String(format: "%.5f", latitude)
            params["lng"] = String(format: "%.5f", longitude)
        }
        if let businessId { params["business_id"] = businessId }
        return Endpoint(method: .get, path: "/api/businesses/find", query: params)
    }

    /// `POST /api/businesses/from-website` — a business on no list, from its own website: what is listed with that
    /// website first, the website's own result (`web:<address>`) last, in Find's shape. A site that can't be read is
    /// refused with a sentence to show. Route `backend/routes/businessClaim.js` (`/from-website`).
    public static func fromWebsite(_ url: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/from-website", body: BusinessFromWebsiteRequest(url: url))
    }

    /// `POST /api/businesses/enrich-preview` — the record's, the listing's and the website's facts, each with its
    /// source and date. Route `backend/routes/businessClaim.js` (`/enrich-preview`).
    public static func enrichPreview(candidateId: String, source: String, websiteURL: String? = nil) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/enrich-preview",
            body: BusinessEnrichPreviewRequest(candidateId: candidateId, source: source, websiteUrl: websiteURL)
        )
    }

    // MARK: - Prove it

    /// `POST /api/businesses/:businessId/claim/phone/start` — a code to the record's or listing's own phone,
    /// never one the app sends. Route `backend/routes/businessClaim.js` (`/:businessId/claim/phone/start`).
    public static func phoneStart(businessId: String, recordId: String?, catalogId: String?, channel: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/claim/phone/start",
            body: ClaimPhoneStartRequest(recordId: recordId, catalogId: catalogId, channel: channel)
        )
    }

    /// `POST /api/businesses/:businessId/claim/domain/start` — a code to an address at the record's domain.
    public static func domainStart(businessId: String, email: String, recordId: String?, catalogId: String?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/claim/domain/start",
            body: ClaimDomainStartRequest(email: email, recordId: recordId, catalogId: catalogId)
        )
    }

    /// `POST /api/businesses/:businessId/claim/dns/start` — a TXT record and a meta tag to put on the website.
    public static func dnsStart(businessId: String, recordId: String?, catalogId: String?, domain: String?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/claim/dns/start",
            body: ClaimTargetRequest(recordId: recordId, catalogId: catalogId, domain: domain)
        )
    }

    /// `POST /api/businesses/:businessId/claim/mail/start` — a postcard with a code to the business's street.
    public static func mailStart(businessId: String, recordId: String?, catalogId: String?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/claim/mail/start",
            body: ClaimTargetRequest(recordId: recordId, catalogId: catalogId, domain: nil)
        )
    }

    /// `POST /api/businesses/:businessId/claim/<method>/confirm` — `phone`, `domain`, `dns` or `mail`.
    public static func confirm(businessId: String, method: ClaimProofRoute, evidenceId: String, code: String?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/claim/\(method.rawValue)/confirm",
            body: ClaimConfirmRequest(evidenceId: evidenceId, code: code)
        )
    }

    /// `GET /api/businesses/:businessId/claim/status` — the business's standing and any proof waiting for a code.
    public static func status(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/claim/status")
    }

    // MARK: - Business file

    /// `GET /api/businesses/:businessId/file` (`business_file`). Route `backend/routes/businessClaim.js`.
    public static func file(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/file")
    }

    /// `PATCH /api/businesses/:businessId/file` — Confirm, Fix, Hide or Show again one line.
    public static func fileAction(businessId: String, key: String, action: String, value: String? = nil) -> Endpoint {
        Endpoint(
            method: .patch,
            path: "/api/businesses/\(businessId)/file",
            body: BusinessFileActionRequest(key: key, action: action, value: value)
        )
    }

    /// `POST /api/businesses/:businessId/file/website-check` — reads the business's own website and answers what it
    /// says differently from the page. Nothing is saved.
    public static func websiteCheck(businessId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/file/website-check")
    }
}

/// The path segment of a claim route.
public enum ClaimProofRoute: String, Sendable {
    case phone, domain, dns, mail
}
