//
//  BusinessCatalogViewModel+Items.swift
//  Pantopus
//
//  The whole catalog, however long it is; what was archived, and putting it back; showing and hiding an item; and an
//  item's photo.
//

import Foundation

/// What a business archived, read only when someone looks for it.
enum BusinessCatalogArchive: Equatable {
    case unread
    case loading
    case loaded([BusinessCatalogItemRow])
    case failed(String)
}

/// Every item of a business with a status, page by page. The list used to be the first page alone, so a shop's hundred and
/// first item could not be seen or changed.
enum BusinessCatalogPages {
    private static let page = 500

    static func items(businessId: String, status: String, client: APIClient) async throws -> [BusinessCatalogManagedItemDTO] {
        var items: [BusinessCatalogManagedItemDTO] = []
        var seen: Set<String> = []
        var offset = 0
        while true {
            let response: BusinessCatalogManagedItemsResponse = try await client.request(
                BusinessCatalogEndpoints.items(businessId: businessId, status: status, limit: page, offset: offset)
            )
            // An item moved between two pages comes twice.
            items += response.items.filter { seen.insert($0.id).inserted }
            guard response.items.count == page else { return items }
            offset += page
        }
    }
}

extension BusinessCatalogViewModel {
    func readItems(status: String) async throws -> [BusinessCatalogManagedItemDTO] {
        try await BusinessCatalogPages.items(businessId: businessId, status: status, client: client)
    }

    func loadArchived() async {
        if case .loaded = archived {} else { archived = .loading }
        do {
            archived = try await .loaded(readItems(status: BusinessCatalogStatus.archived.rawValue).map(row))
        } catch let error as APIError {
            archived = .failed(message(for: error, fallback: "Couldn't load your archived items"))
        } catch {
            archived = .failed("Couldn't load your archived items")
        }
    }

    /// Shown on the page, hidden as a draft, or put back from the archive.
    func setStatus(_ status: BusinessCatalogStatus, of row: BusinessCatalogItemRow) async {
        let wasArchived = row.status == .archived
        let said = switch status {
        case .active: wasArchived ? "\(row.name) is back on your page" : "\(row.name) is on your page"
        case .draft: "\(row.name) is a draft now, off your page"
        case .archived: "\(row.name) is archived"
        }
        let changed = await mutate(successText: said) {
            let _: BusinessCatalogBulkResponse = try await self.client.request(
                BusinessCatalogEndpoints.setStatus(businessId: self.businessId, itemIds: [row.id], status: status.rawValue)
            )
        }
        if changed, wasArchived { await loadArchived() }
    }

    /// Uploads a picked photo; nil when it couldn't be, with why in a toast.
    func uploadPhoto(_ picked: Data?) async -> CatalogItemPhotoDTO? {
        guard !isUploadingPhoto else { return nil }
        isUploadingPhoto = true
        defer { isUploadingPhoto = false }
        let jpeg: Data? = if let picked {
            await Task.detached(priority: .userInitiated) { MailCampaignPhotoEncoder.jpeg(from: picked) }.value
        } else {
            nil
        }
        guard let jpeg else {
            toast = ToastMessage(text: "That photo couldn\u{2019}t be read. Try another one.", kind: .error)
            return nil
        }
        do {
            return try await MultipartUploader.shared.uploadCatalogItemPhoto(businessId: businessId, jpeg: jpeg)
        } catch let error as APIError {
            toast = ToastMessage(text: message(for: error, fallback: "Couldn't upload that photo. Try again."), kind: .error)
        } catch {
            toast = ToastMessage(text: "Couldn't upload that photo. Try again.", kind: .error)
        }
        return nil
    }
}
