//
//  CatalogItemPhotoDTO.swift
//  Pantopus
//
//  A photo of an item, as the upload answers it.
//

import Foundation

/// `POST /api/upload/catalog-item-media/:businessId` answer: both go on the item when it is saved.
struct CatalogItemPhotoDTO: Decodable, Hashable {
    let url: String
    let fileId: String?

    private enum CodingKeys: String, CodingKey {
        case url
        case fileId = "file_id"
    }
}
