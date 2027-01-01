//
//  ShopWatchEndpoints.swift
//  Pantopus
//
//  A person's shop watches. Route `backend/routes/marketplace.js`.
//

import Foundation

public enum ShopWatchEndpoints {
    /// `GET /api/marketplace/watches` — for words and for exact items, newest first.
    public static func list() -> Endpoint {
        Endpoint(method: .get, path: "/api/marketplace/watches")
    }

    /// `POST /api/marketplace/watches` — watches one exact item. 400 `WATCH_MET` when it is so already, `WATCH_LIMIT` when all
    /// places are taken.
    public static func start(_ body: StartShopWatchBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/marketplace/watches", body: body)
    }

    /// `PATCH /api/marketplace/watches/:id` — pauses it or lets it go on, or starts it again for so many days from now.
    public static func change(id: String, _ body: ChangeShopWatchBody) -> Endpoint {
        Endpoint(method: .patch, path: "/api/marketplace/watches/\(id)", body: body)
    }

    /// `POST /api/marketplace/watches/pause` — pauses all of them, or lets all go on.
    public static func pauseAll(_ paused: Bool) -> Endpoint {
        Endpoint(method: .post, path: "/api/marketplace/watches/pause", body: ChangeShopWatchBody(paused: paused))
    }
}
