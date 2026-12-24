//
//  MultipartFile+Photo.swift
//  Pantopus
//
//  A photo goes out as the kind it is. The photo picker and a drag hand it over as it was taken (an iPhone's own photos
//  are HEIC, screenshots PNG), and the server refuses a file whose bytes aren't of the kind its upload names.
//

import Foundation

extension MultipartFile {
    /// `data` as the file `name` with its kind's ending, told by its first bytes: every kind the server takes, HEIC
    /// too, which it turns into a JPEG itself. A JPEG when they don't say.
    static func photo(_ data: Data, fieldName: String = "file", name: String) -> MultipartFile {
        let head = [UInt8](data.prefix(12))
        let kind: (mimeType: String, ending: String) = if head.starts(with: [0x89, 0x50, 0x4E, 0x47]) {
            ("image/png", "png")
        } else if head.starts(with: Array("GIF8".utf8)) {
            ("image/gif", "gif")
        } else if head.starts(with: Array("RIFF".utf8)), head.suffix(4).elementsEqual(Array("WEBP".utf8)) {
            ("image/webp", "webp")
        } else if head.dropFirst(4).starts(with: Array("ftypavi".utf8)) {
            // A picture dragged from a website: AVIF has the same container as HEIC.
            ("image/avif", "avif")
        } else if head.dropFirst(4).starts(with: Array("ftyp".utf8)) {
            ("image/heic", "heic")
        } else {
            ("image/jpeg", "jpg")
        }
        return MultipartFile(fieldName: fieldName, filename: "\(name).\(kind.ending)", mimeType: kind.mimeType, data: data)
    }
}
