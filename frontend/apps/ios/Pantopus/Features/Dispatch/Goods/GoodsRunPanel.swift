//
//  GoodsRunPanel.swift
//  Pantopus
//
//  The runner's side of a chained pickup (Track A Sub-Wave 2C; addendum `ta-goods` 2C.8, 2C.14): a helper who said
//  yes to "Bring in a package" for an item collects it first. On their job page they read the item (its title and one
//  photo), the pickup time, and, only while the server opens them, where it is and how to get it; "Collected" locks
//  the street for everyone. Never the price, an offer or anyone's name. A job that is not a run reads 404 here and
//  shows nothing.
//

import SwiftUI

/// `GET /goods/pickup-run/:runId` → `{ pickup }`.
public struct GoodsRunPickupDTO: Decodable, Sendable, Hashable {
    public let status: String?
    public let title: String?
    public let photos: [DispatchPhotoDTO]
    public let window: DispatchWindowDTO?
    public let address: DispatchAddressDTO?
    public let access: DispatchAccessDTO?
    public let canCollect: Bool

    private enum CodingKeys: String, CodingKey {
        case status, scope, pickup, address, access, actions
    }

    private enum ScopeKeys: String, CodingKey {
        case itemSpecs = "item_specs"
    }

    private enum SpecsKeys: String, CodingKey {
        case title, photos
    }

    private enum PickupKeys: String, CodingKey {
        case window
    }

    private enum ActionKeys: String, CodingKey {
        case collected
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = c.lenient(String.self, forKey: .status)
        let specs = try? c.nestedContainer(keyedBy: ScopeKeys.self, forKey: .scope)
            .nestedContainer(keyedBy: SpecsKeys.self, forKey: .itemSpecs)
        title = specs?.lenient(String.self, forKey: .title)
        photos = specs?.lossyList(DispatchPhotoDTO.self, forKey: .photos) ?? []
        window = (try? c.nestedContainer(keyedBy: PickupKeys.self, forKey: .pickup))?.lenient(DispatchWindowDTO.self, forKey: .window)
        address = c.lenient(DispatchAddressDTO.self, forKey: .address)
        access = c.lenient(DispatchAccessDTO.self, forKey: .access)
        canCollect = (try? c.nestedContainer(keyedBy: ActionKeys.self, forKey: .actions))?.lenient(Bool.self, forKey: .collected) ?? false
    }
}

public struct GoodsRunPickupEnvelope: Decodable, Sendable {
    public let pickup: GoodsRunPickupDTO?

    private enum CodingKeys: String, CodingKey {
        case pickup
    }

    public init(from decoder: any Decoder) throws {
        pickup = try decoder.container(keyedBy: CodingKeys.self).lenient(GoodsRunPickupDTO.self, forKey: .pickup)
    }
}

public extension DispatchGoodsEndpoints {
    /// `GET /goods/pickup-run/:runId` — the runner's pickup. Route `backend/routes/dispatchGoods.js` (2C.14).
    static func runPickup(runId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/dispatch/goods/pickup-run/\(runId)", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /goods/pickup-run/:runId/collected` — the runner has it; the item's street locks for everyone.
    static func runCollected(runId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/dispatch/goods/pickup-run/\(runId)/collected", body: DispatchActBody(), timeout: 30)
    }
}

struct GoodsRunPanel: View {
    let runId: String
    @State private var pickup: GoodsRunPickupDTO?
    @State private var working = false
    @State private var problem: String?

    var body: some View {
        // Something is always drawn so the read runs (an empty Group never appears).
        VStack(alignment: .leading, spacing: 0) {
            if let pickup {
                DispatchPanel(identifier: "goods.run") {
                    DispatchHeading(text: "Collect it first")
                    if !pickup.photos.isEmpty { DispatchPhotoStrip(photos: Array(pickup.photos.prefix(1)), size: 72) }
                    if let title = pickup.title { QuoteAmountRow(label: "What", text: title) }
                    if let when = pickup.window?.shown { QuoteAmountRow(label: "Pickup", text: when) }
                    if let address = pickup.address?.shown {
                        VStack(alignment: .leading, spacing: 4) {
                            DispatchHeading(text: "Where")
                            Text(address).scaledFont(14.5).foregroundStyle(Theme.Color.appText).textSelection(.enabled)
                        }
                        .accessibilityElement(children: .combine)
                    } else if pickup.canCollect {
                        DispatchNote(text: "Where it is shows here around the pickup time.", icon: .clock)
                    } else {
                        DispatchNote(text: "Collected. Bring it to their door.", icon: .checkCircle)
                    }
                    if let note = pickup.access?.instructions, !note.isEmpty {
                        QuoteAmountRow(label: "Note", text: note)
                    } else if let kind = pickup.access?.kind {
                        QuoteAmountRow(label: "Handoff", text: DispatchAccessKind(rawValue: kind)?.label ?? kind)
                    }
                    if pickup.canCollect {
                        PrimaryButton(title: "Collected", isLoading: working) { await collected() }
                            .accessibilityIdentifier("goods.run.collected")
                    }
                    if let problem { DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error) }
                }
            } else {
                Color.clear.frame(height: 0)
            }
        }
        .task { await read() }
    }

    private func read() async {
        let answer: GoodsRunPickupEnvelope? = try? await APIClient.shared.request(DispatchGoodsEndpoints.runPickup(runId: runId))
        pickup = answer?.pickup
    }

    private func collected() async {
        working = true
        problem = nil
        defer { working = false }
        do {
            let answer: GoodsRunPickupEnvelope = try await APIClient.shared.request(DispatchGoodsEndpoints.runCollected(runId: runId))
            pickup = answer.pickup ?? pickup
            await read()
        } catch {
            problem = DispatchFailure.message(error, fallback: "Couldn't save that. Try again.")
        }
    }
}
