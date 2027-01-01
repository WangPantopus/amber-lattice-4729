//
//  StorefrontLink.swift
//  Pantopus
//
//  A link into a business's storefront, as its web page takes it: `/b/:username?item=…&order=1` opens one item, and
//  `/b/:username?order=1&bag=1&prefill=…` opens the bag with the things an assistant put together (Phase C1). What a
//  link names is checked against what the business sells now; anything wrong in it is dropped without a word, and the
//  page opens as it would have.
//

import Foundation

struct StorefrontLink: Equatable {
    /// One thing to put in the bag, by its ids only: names and prices are the business's own, as they are now.
    struct Entry: Equatable, Decodable {
        let id: String
        let quantity: Int
        let options: [String]

        static let mostOfOne = 20

        private enum CodingKeys: String, CodingKey {
            case id
            case quantity = "qty"
            case options = "mods"
        }

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id).lowercased()
            quantity = try c.decode(Int.self, forKey: .quantity)
            options = try c.decodeIfPresent([String].self, forKey: .options) ?? []
        }
    }

    var itemId: String?
    var opensBag = false
    var entries: [Entry] = []
    /// When to pick it up, if that time is still offered.
    var pickupAt: Date?
    /// Where the person came from, kept for the order.
    var source: BusinessPageSource?
    /// Pantopus's own suggestion (contract 14, section 5): the place it is for, and the price that was shown.
    var suggestion: Suggestion?
    /// Another shop named beside something sold out (StorefrontElsewhere).
    var isElsewhere = false

    struct Suggestion: Equatable {
        let locationId: String?
        let seenCents: Int?
    }

    /// The mark of a suggestion's link: the order keeps it, and the page's own numbers call the visit a direct one.
    static let suggested = "assistant"
    /// The mark of that shop's link; the page's own numbers call the visit a direct one too.
    static let elsewhere = "elsewhere"

    /// A shop's page with what Pantopus suggested, as the server writes it. Any other address is no button.
    @MainActor
    static func isSuggestion(_ path: String) -> Bool {
        guard path.range(of: "^/b/[A-Za-z0-9_.-]{1,60}\\?[^#\\s]*$", options: .regularExpression) != nil,
              let url = URL(string: path), StorefrontLink(url)?.suggestion != nil else { return false }
        return DeepLinkRouter.shared.canResolve(path: path)
    }

    /// The things it names, each once.
    var asked: [String] {
        let named = entries.isEmpty ? [itemId].compactMap(\.self) : entries.map(\.id)
        return named.reduce(into: []) { ids, id in if !ids.contains(id) { ids.append(id) } }
    }

    /// Nil when the address asks for nothing here.
    init?(_ url: URL) {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? {
            items.first { $0.name == name }?.value.flatMap { $0.isEmpty ? nil : $0 }
        }
        itemId = value("item").flatMap(UUID.init(uuidString:))?.uuidString.lowercased()
        opensBag = value("bag") == "1"
        entries = value("prefill").map(Self.entries) ?? []
        pickupAt = StorefrontTime.date(value("pickup_at"))
        source = value("source").flatMap(BusinessPageSource.init(rawValue:)).flatMap { $0 == .businessPage ? nil : $0 }
        isElsewhere = value("source") == Self.elsewhere
        if value("source") == Self.suggested {
            suggestion = Suggestion(
                locationId: value("location").flatMap(UUID.init(uuidString:))?.uuidString.lowercased(),
                seenCents: value("seen").flatMap(Int.init).flatMap { (1...9_999_999).contains($0) ? $0 : nil }
            )
        }
        guard itemId != nil || opensBag || !entries.isEmpty || source != nil || suggestion != nil else { return nil }
    }

    // MARK: - What is in `prefill`

    private static let longest = 1200
    private static let most = 20

    /// base64url of a JSON list. A list that can't be read is no list; an entry that can't be is left out.
    static func entries(_ value: String) -> [Entry] {
        guard value.count <= longest, value.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil,
              let data = base64URL(value),
              let list = try? JSONDecoder().decode([Readable].self, from: data), list.count <= most else { return [] }
        return list.compactMap(\.entry)
    }

    /// Reads whatever stands there, so one bad entry doesn't lose the rest.
    private struct Readable: Decodable {
        let entry: Entry?

        init(from decoder: any Decoder) throws {
            entry = try? Entry(from: decoder)
        }
    }

    private static func base64URL(_ value: String) -> Data? {
        var plain = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        plain += String(repeating: "=", count: (4 - plain.count % 4) % 4)
        return Data(base64Encoded: plain)
    }

    // MARK: - Against what is sold

    /// The entries that can be bought now, as lines of the bag.
    func lines(from storefront: Storefront) -> [StorefrontBagLine] {
        var lines: [StorefrontBagLine] = []
        for entry in entries {
            guard let line = Self.line(entry, from: storefront) else { continue }
            if let same = lines.firstIndex(where: { $0.id == line.id }) {
                lines[same].quantity = min(StorefrontBagLine.mostOfOne, lines[same].quantity + line.quantity)
            } else {
                lines.append(line)
            }
        }
        return lines
    }

    private static func line(_ entry: Entry, from storefront: Storefront) -> StorefrontBagLine? {
        guard (1...Entry.mostOfOne).contains(entry.quantity),
              let item = storefront.item(entry.id), item.canOrder, item.inStock else { return nil }
        let wanted = Set(entry.options)
        var options: [StorefrontBagOption] = []
        for group in item.options {
            let picked = group.left.filter { wanted.contains($0.id) }
            guard picked.count <= group.maxSelect, !group.required || !picked.isEmpty else { return nil }
            options += picked.map { StorefrontBagOption(id: $0.id, name: $0.name, priceDeltaCents: $0.priceDeltaCents) }
        }
        // A choice the item doesn't have any more: what was meant can't be known.
        guard Set(options.map(\.id)) == wanted else { return nil }
        return StorefrontBagLine(
            itemId: item.id,
            name: item.name,
            imageURL: item.imageURL?.absoluteString,
            priceCents: item.priceCents ?? 0,
            options: options,
            note: nil,
            quantity: entry.quantity
        )
    }
}
