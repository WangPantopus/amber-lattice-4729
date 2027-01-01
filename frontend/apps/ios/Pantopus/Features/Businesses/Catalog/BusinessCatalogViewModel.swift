//
//  BusinessCatalogViewModel.swift
//  Pantopus
//
//  Owner catalog manager. Every mutation the React Native `CatalogTab`
//  exposes is live here:
//    · items      POST / PATCH / DELETE `…/catalog/items[/:itemId]`
//    · reorder    POST `…/catalog/items/reorder` (move up / move down)
//    · categories POST / PATCH / DELETE `…/catalog/categories[/:catId]`
//
//  Mutations are awaited (not optimistic) and followed by a re-fetch, so
//  the list always reflects the server's `sort_order` / `status`.
//

import Foundation
import Logging
import Observation

/// View-model for the owner catalog manager.
@MainActor
@Observable
public final class BusinessCatalogViewModel {
    public private(set) var mutationError: String?
    /// The item's count as it is now, where a save was refused because it had moved.
    private(set) var countNow: CatalogCountNow?
    /// Render state.
    public private(set) var state: BusinessCatalogState = .loading

    /// True while a create / update / delete / reorder round-trip is in
    /// flight — dims the reorder chevrons and disables the editor CTA.
    public private(set) var isMutating = false

    /// Surfaced by the view as a bottom toast.
    public var toast: ToastMessage?
    /// The trades' starter lists (Wave D): the server imports catalogs and takes orders, so the import card and the
    /// ordering switches show. Nil from a server that does neither, and the screen is as it was.
    private(set) var importTemplates: CatalogTemplatesResponse?
    /// People can order from the business now; false for someone who may not see its settings.
    private(set) var takesOrders = false
    /// Card orders are accepted right away, but none with an old count.
    private(set) var acceptsByItself = false
    /// The business's public page; nil while it isn't published, or for someone who may not see it here.
    private(set) var pageURL: String?
    /// The ordering settings were read, so `pageURL` says what is so.
    private(set) var knowsPage = false
    /// Items whose stock is being changed.
    var changingStock: Set<String> = []
    /// One client key per intended create, reused while the same item or
    /// category is retried, so a lost reply can't add it twice.
    private var pendingItemCreate: (body: BusinessCatalogItemRequest, id: String)?
    private var pendingCategoryCreate: (name: String, id: String)?

    /// What was archived, once someone asks for it.
    var archived: BusinessCatalogArchive = .unread
    /// Where the business sells, its main location first; empty until they are read, or for someone who may not see them.
    private(set) var places: [Storefront.Place] = []
    /// A photo is being uploaded for the item in the editor.
    var isUploadingPhoto = false

    let businessId: String
    let client: APIClient
    private let logger = Logger(label: "app.pantopus.ios.BusinessCatalog")

    /// - Parameters:
    ///   - businessId: The owned business id.
    ///   - client: Injectable for tests. Internal because `APIClient` is
    ///     module-internal (see `MembersListViewModel.swift:204`).
    init(businessId: String, client: APIClient = .shared) {
        self.businessId = businessId
        self.client = client
    }

    // MARK: - Load

    public func load() async {
        state = .loading
        async let templates: CatalogTemplatesResponse? = try? StorefrontAPI.send(
            CatalogImportEndpoints.templates(businessId: businessId), api: client
        )
        async let locations: BusinessLocationsResponse? = try? client.request(BusinessesEndpoints.locations(businessId: businessId))
        async let commerce: CommerceSettingsResponse? = try? StorefrontAPI.send(
            StorefrontEndpoints.settings(businessId: businessId), api: client
        )
        await fetch()
        let settings = await commerce?.settings
        takesOrders = settings?.orderingEnabled == true
        acceptsByItself = settings.map { $0.autoAcceptPrepaid && $0.prepaidEnabled } == true
        (pageURL, knowsPage) = (settings?.pageURL, settings != nil)
        importTemplates = await templates ?? importTemplates
        if let read = await locations?.locations.filter({ $0.locationType != "mailing_only" }) {
            places = (read.filter { $0.isPrimary == true } + read.filter { $0.isPrimary != true }).map(Storefront.Place.init)
        }
    }

    /// Sold out, or back in stock, in one tap (Wave D); with `option`, only that size or extra.
    func setInStock(_ inStock: Bool, itemId: String, option: CatalogItemStockBody.Option? = nil) async {
        guard !changingStock.contains(itemId) else { return }
        changingStock.insert(itemId)
        defer { changingStock.remove(itemId) }
        do {
            let _: CatalogItemStockResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.setInStock(businessId: businessId, itemId: itemId, inStock: inStock, option: option), api: client
            )
            await fetch()
        } catch let failure as StorefrontFailure {
            toast = ToastMessage(text: failure.message(or: "Couldn't change that. Try again."), kind: .error)
        } catch {}
    }

    public func refresh() async {
        await fetch()
    }

    private func fetch() async {
        let categories: [BusinessCatalogCategoryRow]
        do {
            let response: BusinessCatalogCategoriesResponse = try await client.request(
                BusinessCatalogEndpoints.categories(businessId: businessId)
            )
            categories = response.categories.map {
                BusinessCatalogCategoryRow(
                    id: $0.id,
                    name: $0.name,
                    detail: $0.description?.isEmpty == false ? $0.description : nil
                )
            }
        } catch let error as APIError {
            state = .error(message: message(for: error, fallback: "Couldn't load your catalog"))
            return
        } catch {
            state = .error(message: "Couldn't load your catalog")
            return
        }

        do {
            let rows = try await readItems(status: "active,draft").map(row)
            if rows.isEmpty { await loadArchived() }
            state = rows.isEmpty
                ? .empty(categories: categories)
                : .loaded(BusinessCatalogContent(items: rows, categories: categories))
        } catch let error as APIError {
            state = .error(message: message(for: error, fallback: "Couldn't load your catalog"))
        } catch {
            state = .error(message: "Couldn't load your catalog")
        }
    }

    // MARK: - Items

    /// `POST …/catalog/items`. Returns true when the item was created.
    @discardableResult
    public func createItem(_ draft: BusinessCatalogItemDraft) async -> Bool {
        guard draft.isValid else {
            mutationError = draft.validationError
            toast = ToastMessage(text: draft.validationError ?? "Check the item details.", kind: .error)
            return false
        }
        let body = draft.asRequest()
        if pendingItemCreate?.body != body { pendingItemCreate = (body, UUID().uuidString) }
        let requestId = pendingItemCreate?.id
        let created = await mutate(successText: "Item added") {
            _ = try await self.client.request(
                BusinessCatalogEndpoints.createItem(
                    businessId: self.businessId,
                    body: body.withClientRequestId(requestId)
                ),
                as: BusinessCatalogItemEnvelope.self
            )
        }
        if created { pendingItemCreate = nil }
        return created
    }

    /// `PATCH …/catalog/items/:itemId`. Returns true when the edit stuck.
    @discardableResult
    public func updateItem(id: String, draft: BusinessCatalogItemDraft) async -> Bool {
        guard draft.isValid else {
            mutationError = draft.validationError
            toast = ToastMessage(text: draft.validationError ?? "Check the item details.", kind: .error)
            return false
        }
        countNow = nil
        return await mutate(successText: "Item saved") {
            do {
                _ = try await self.client.request(
                    BusinessCatalogEndpoints.updateItem(
                        businessId: self.businessId,
                        itemId: id,
                        body: draft.asRequest()
                    ),
                    as: BusinessCatalogItemEnvelope.self
                )
            } catch let error as APIError {
                self.countNow = CatalogCountNow(itemId: id, refusedWith: error)
                throw error
            }
        }
    }

    /// `DELETE …/catalog/items/:itemId` — archives the item.
    public func deleteItem(id: String) async {
        await mutate(successText: "Item archived") {
            _ = try await self.client.request(
                BusinessCatalogEndpoints.deleteItem(businessId: self.businessId, itemId: id),
                as: BusinessMutationMessageResponse.self
            )
        }
    }

    /// Move an item one slot up / down and persist the whole ordering via
    /// `POST …/catalog/items/reorder` — the same shape RN's chevrons send.
    public func move(itemId: String, direction: BusinessCatalogMoveDirection) async {
        guard case let .loaded(content) = state else { return }
        guard let index = content.items.firstIndex(where: { $0.id == itemId }) else { return }
        let target = switch direction {
        case .up: index - 1
        case .down: index + 1
        case .top: 0
        case .end: content.items.count - 1
        }
        guard target >= 0, target < content.items.count, target != index else { return }

        var reordered = content.items
        reordered.insert(reordered.remove(at: index), at: target)
        let entries = reordered.enumerated().map {
            BusinessCatalogReorderEntry(id: $1.id, sortOrder: $0)
        }

        // Optimistic local reorder so the list doesn't wait a round-trip.
        state = .loaded(BusinessCatalogContent(items: reordered, categories: content.categories))
        let ok = await mutate(successText: nil) {
            _ = try await self.client.request(
                BusinessCatalogEndpoints.reorderItems(
                    businessId: self.businessId,
                    body: BusinessCatalogReorderRequest(items: entries)
                ),
                as: BusinessMutationMessageResponse.self
            )
        }
        if !ok {
            // Roll back to the pre-move ordering.
            state = .loaded(content)
        }
    }

    // MARK: - Categories

    /// `POST …/catalog/categories`.
    @discardableResult
    public func createCategory(name: String) async -> Bool {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...100).contains(trimmed.count) else {
            mutationError = "Use 1 to 100 characters for the category name."
            toast = ToastMessage(text: "Use 1 to 100 characters for the category name.", kind: .error)
            return false
        }
        if pendingCategoryCreate?.name != trimmed { pendingCategoryCreate = (trimmed, UUID().uuidString) }
        let requestId = pendingCategoryCreate?.id
        let created = await mutate(successText: "Category added") {
            _ = try await self.client.request(
                BusinessCatalogEndpoints.createCategory(
                    businessId: self.businessId,
                    body: BusinessCatalogCategoryRequest(name: trimmed, clientRequestId: requestId)
                ),
                as: BusinessCatalogCategoryResponse.self
            )
        }
        if created { pendingCategoryCreate = nil }
        return created
    }

    /// `PATCH …/catalog/categories/:catId`.
    @discardableResult
    public func renameCategory(id: String, name: String) async -> Bool {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...100).contains(trimmed.count) else {
            mutationError = "Use 1 to 100 characters for the category name."
            toast = ToastMessage(text: "Use 1 to 100 characters for the category name.", kind: .error)
            return false
        }
        return await mutate(successText: "Category renamed") {
            _ = try await self.client.request(
                BusinessCatalogEndpoints.updateCategory(
                    businessId: self.businessId,
                    categoryId: id,
                    body: BusinessCatalogCategoryRequest(name: trimmed)
                ),
                as: BusinessCatalogCategoryResponse.self
            )
        }
    }

    /// `DELETE …/catalog/categories/:catId` — soft-delete.
    public func deleteCategory(id: String) async {
        await mutate(successText: "Category deleted") {
            _ = try await self.client.request(
                BusinessCatalogEndpoints.deleteCategory(
                    businessId: self.businessId,
                    categoryId: id
                ),
                as: BusinessMutationMessageResponse.self
            )
        }
    }

    // MARK: - Plumbing

    /// Run a mutation, surface a toast, then re-fetch. Returns true on
    /// success so callers can keep / dismiss their editor sheet.
    @discardableResult
    func mutate(
        successText: String?,
        _ body: @escaping () async throws -> Void
    ) async -> Bool {
        guard !isMutating else { return false }
        mutationError = nil
        isMutating = true
        defer { isMutating = false }
        do {
            try await body()
            if let successText {
                toast = ToastMessage(text: successText, kind: .success)
            }
            await fetch()
            return true
        } catch let error as APIError {
            let text = message(for: error, fallback: "Something went wrong. Try again.")
            mutationError = text
            logger.warning("Catalog mutation failed: \(error)")
            toast = ToastMessage(text: text, kind: .error)
            return false
        } catch {
            logger.warning("Catalog mutation failed: \(error)")
            mutationError = "Something went wrong. Try again."
            toast = ToastMessage(text: "Something went wrong. Try again.", kind: .error)
            return false
        }
    }

    public func clearMutationError() {
        mutationError = nil
    }

    func message(for error: APIError, fallback: String) -> String {
        switch error {
        case .forbidden:
            "You don't have permission to manage this catalog."
        case .notFound:
            "This business no longer exists."
        default:
            error.errorDescription ?? fallback
        }
    }

    func row(_ dto: BusinessCatalogManagedItemDTO) -> BusinessCatalogItemRow {
        BusinessCatalogItemRow(
            id: dto.id,
            name: dto.name,
            description: dto.description,
            kind: BusinessCatalogKind.from(dto.kind),
            status: BusinessCatalogStatus(rawValue: dto.status ?? "active") ?? .active,
            priceCents: dto.priceCents,
            priceMaxCents: dto.priceMaxCents,
            priceUnit: dto.priceUnit,
            durationMinutes: dto.durationMinutes,
            isFeatured: dto.isFeatured ?? false,
            taxDeductible: dto.taxDeductible ?? false,
            suggestedAmounts: dto.suggestedAmounts ?? [],
            categoryId: dto.categoryId,
            categoryName: dto.category?.name,
            isOrderable: dto.isOrderable ?? false,
            inStock: dto.inStock ?? true,
            stockQuantity: dto.trackInventory == true ? dto.stockQuantity : nil,
            prepMinutes: dto.prepMinutes,
            modifiers: dto.modifiers ?? [],
            externalProvider: dto.externalProvider,
            imageUrl: dto.imageUrl,
            imageFileId: dto.imageFileId,
            soldAt: dto.soldAt ?? [],
            batch: dto.batch,
            countAsk: dto.oldCount?.byHand == true ? .old(dto.details?.countedAt) : dto.countUndated == true ? .undated : nil
        )
    }
}

/// Where an item goes when the catalog is put in order: a step, or straight to an end.
public enum BusinessCatalogMoveDirection: Sendable, Hashable {
    case up
    case down
    case top
    case end
}
