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
        let kind = photoKind(of: data) ?? ("image/jpeg", "jpg")
        return MultipartFile(fieldName: fieldName, filename: "\(name).\(kind.ending)", mimeType: kind.mimeType, data: data)
    }

    /// The file as it is sent. A picture's kind often comes from the photo library, which can say HEIC and hand over a
    /// JPEG: where its bytes say another kind than its label, the bytes are right.
    var labelledByItsBytes: MultipartFile {
        guard mimeType.hasPrefix("image/"), let kind = Self.photoKind(of: data), kind.mimeType != mimeType else { return self }
        if kind.mimeType == "image/heic", mimeType == "image/heif" { return self }
        let name = (filename as NSString).deletingPathExtension
        return MultipartFile(fieldName: fieldName, filename: "\(name).\(kind.ending)", mimeType: kind.mimeType, data: data)
    }

    private static func photoKind(of data: Data) -> (mimeType: String, ending: String)? {
        let head = [UInt8](data.prefix(12))
        if head.starts(with: [0xFF, 0xD8, 0xFF]) { return ("image/jpeg", "jpg") }
        if head.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return ("image/png", "png") }
        if head.starts(with: Array("GIF8".utf8)) { return ("image/gif", "gif") }
        if head.starts(with: Array("RIFF".utf8)), head.suffix(4).elementsEqual(Array("WEBP".utf8)) { return ("image/webp", "webp") }
        // A picture dragged from a website: AVIF has the same container as HEIC.
        if head.dropFirst(4).starts(with: Array("ftypavi".utf8)) { return ("image/avif", "avif") }
        if head.dropFirst(4).starts(with: Array("ftyp".utf8)) { return ("image/heic", "heic") }
        return nil
    }
}
