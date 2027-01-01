//
//  CatalogImportEndpoints.swift
//  Pantopus
//
//  Importing a catalog and keeping it in step with the shop's till (Wave D, wire contract §4 and §6.1). Photos and
//  files go through `MultipartUploader+CatalogImport`. Send these through `StorefrontAPI.send`.
//

import Foundation

public enum CatalogImportEndpoints {
    static func base(_ businessId: String) -> String {
        "/api/businesses/\(businessId)/catalog/import"
    }

    /// `POST …/catalog/import/url { url }` (`catalog.edit`) — answers within about four seconds, with the items or a job
    /// still running. Route `backend/routes/businessCatalogImport.js`.
    public static func fromWebsite(businessId: String, url: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId))/url", body: CatalogImportURLBody(url: url))
    }

    /// `GET …/catalog/import/templates` — starter lists by trade, the business's own first. Route
    /// `backend/routes/businessCatalogImport.js`.
    public static func templates(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(businessId))/templates")
    }

    /// `POST …/catalog/import/template { template_key }`. Route `backend/routes/businessCatalogImport.js`.
    public static func fromTemplate(businessId: String, key: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId))/template", body: CatalogImportTemplateBody(templateKey: key))
    }

    /// `GET …/catalog/import/jobs/:jobId` — asked every second and a half while it runs. Route
    /// `backend/routes/businessCatalogImport.js`.
    public static func job(businessId: String, jobId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(businessId))/jobs/\(jobId)", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST …/catalog/import/jobs/:jobId/publish` — safe to send again. It copies the photos first, so it may take
    /// twenty seconds and more. Route `backend/routes/businessCatalogImport.js`.
    public static func publish(businessId: String, jobId: String, body: CatalogImportPublishBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId))/jobs/\(jobId)/publish", body: body, timeout: 60)
    }
}

public enum PosSyncEndpoints {
    private static func base(_ businessId: String, _ provider: PosProvider? = nil) -> String {
        "/api/businesses/\(businessId)/pos" + (provider.map { "/\($0.rawValue)" } ?? "")
    }

    /// `GET …/pos/connections` (`catalog.edit`). Route `backend/routes/businessPosSync.js` (businessRouter).
    public static func connections(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(businessId))/connections", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST …/pos/:provider/connect { shop_domain?, return_to }` (`catalog.manage`) — where to sign in, or for Stripe
    /// Products the finished sync. Route `backend/routes/businessPosSync.js` (businessRouter).
    public static func connect(businessId: String, provider: PosProvider, shopDomain: String?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base(businessId, provider))/connect",
            body: PosConnectBody(shopDomain: shopDomain),
            timeout: 60
        )
    }

    /// `POST …/pos/:provider/connect/finish { ticket }` (`catalog.manage`) — within ten minutes of signing in. Route
    /// `backend/routes/businessPosSync.js` (businessRouter).
    public static func finishConnecting(businessId: String, provider: PosProvider, ticket: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId, provider))/connect/finish", body: PosConnectFinishBody(ticket: ticket))
    }

    /// `POST …/pos/:provider/sync` (`catalog.edit`), once a minute. Route `backend/routes/businessPosSync.js`.
    public static func sync(businessId: String, provider: PosProvider) -> Endpoint {
        Endpoint(method: .post, path: "\(base(businessId, provider))/sync", timeout: 60)
    }

    /// `PATCH …/pos/:provider` (`catalog.manage`). Route `backend/routes/businessPosSync.js`.
    public static func update(businessId: String, provider: PosProvider, body: PosSettingsBody) -> Endpoint {
        Endpoint(method: .patch, path: base(businessId, provider), body: body)
    }

    /// `DELETE …/pos/:provider?keep_items=` (`catalog.manage`) — keeping them leaves the items to be edited here.
    /// Route `backend/routes/businessPosSync.js`.
    public static func disconnect(businessId: String, provider: PosProvider, keepsItems: Bool) -> Endpoint {
        Endpoint(method: .delete, path: base(businessId, provider), query: ["keep_items": keepsItems ? "true" : "false"])
    }
}
