//
//  SavedProducts.swift
//  Pantopus
//
//  Saving one product or service of a business from its page: which of its things the person saved, read once for the page,
//  and the bookmark each of them has there. Where the page sets none (its owner's preview) there are no bookmarks.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class SavedProductsModel {
    private(set) var ids: Set<String> = []
    /// "Saved.", "Removed from Saved." or what didn't work.
    var toast: ToastMessage?
    /// The toast says it was saved, with the way to it.
    private(set) var toastOpensSaved = false

    @ObservationIgnored private var saving: Set<String> = []
    /// The taps so far: a read that began before the latest one says what was true then.
    @ObservationIgnored private var taps = 0
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func read(businessId: String) async {
        let before = taps
        guard let answer = try? await api.request(SavedEndpoints.products(businessId: businessId), as: SavedProductIdsDTO.self),
              before == taps, saving.isEmpty else { return }
        ids = Set(answer.ids)
    }

    /// Saves it, or takes it off: shown at once, and put back when it didn't work.
    func toggle(id: String, name: String) async {
        guard !saving.contains(id) else { return }
        saving.insert(id)
        taps += 1
        defer { saving.remove(id) }
        let was = ids.contains(id)
        mark(id, saved: !was)
        do {
            if was {
                _ = try await api.request(SavedEndpoints.remove(kind: Self.kind, id: id), as: SavedRemovedDTO.self)
            } else {
                _ = try await api.request(SavedEndpoints.saveProduct(id: id), as: SavedPlanDTO.self)
            }
            toastOpensSaved = !was
            toast = ToastMessage(text: was ? "Removed from Saved." : "Saved.")
            SavedChange.tell(Self.kind, id, saved: !was)
        } catch {
            mark(id, saved: was)
            toastOpensSaved = false
            toast = ToastMessage(text: was ? "Couldn't take it off Saved. Try again." : "Couldn't save \(name). Try again.", kind: .error)
        }
    }

    /// Taken off, or put back, in the list beside this page.
    func heard(_ change: SavedChange) {
        if change.kind == Self.kind, !saving.contains(change.id) { mark(change.id, saved: change.saved) }
    }

    private func mark(_ id: String, saved: Bool) {
        if saved { ids.insert(id) } else { ids.remove(id) }
    }

    static let kind = "product"
    static let category = "products"
}

extension EnvironmentValues {
    /// What of this business the person saved; nil where nothing can be saved.
    @Entry var savedProducts: SavedProductsModel?
}

/// The bookmark of one product or service.
@MainActor
struct SaveProductButton: View {
    enum Look {
        /// In a row, or a sheet's bar.
        case plain
        /// Over a tile's photo.
        case onPhoto
    }

    let id: String
    let name: String
    var look = Look.plain
    @Environment(\.savedProducts) private var products

    var body: some View {
        if let products {
            let isSaved = products.ids.contains(id)
            Button { Task { await products.toggle(id: id, name: name) } } label: {
                Icon(.bookmark, size: 19, color: isSaved ? Theme.Color.business : Theme.Color.appTextSecondary)
                    .symbolVariant(isSaved ? .fill : .none)
                    .frame(width: look == .plain ? 30 : 36, height: look == .plain ? 30 : 36)
                    .background { if look == .onPhoto { Circle().fill(Theme.Color.appSurface) } }
                    .pointerHighlight(cornerRadius: Radii.pill)
                    .hitArea(horizontal: 7, vertical: 7)
            }
            .buttonStyle(.plain)
            .sensoryFeedback(.selection, trigger: isSaved)
            .accessibilityLabel(isSaved ? "Remove \(name) from Saved" : "Save \(name)")
            .accessibilityAddTraits(isSaved ? [.isButton, .isSelected] : .isButton)
            .accessibilityIdentifier("saveProduct.\(id)")
        }
    }
}

extension View {
    /// Says what a bookmark did. `offersView`: with the way to Saved (not over a sheet, which it would open behind).
    func savedProductToasts(_ products: SavedProductsModel?, offersView: Bool = true, bottom: CGFloat) -> some View {
        overlay(alignment: .bottom) {
            if let products, let toast = products.toast {
                let opens = offersView && products.toastOpensSaved
                ToastView(message: toast, action: opens ? SavedDoor.toastAction(SavedProductsModel.category) : nil)
                    .padding(.bottom, bottom)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .dismissToast(after: toast, minimum: opens ? 6 : 2.5) { products.toast = nil }
            }
        }
    }

    /// The one a link or Saved asked for, among the others on its page.
    func markedOnPage(_ isMarked: Bool) -> some View {
        overlay {
            if isMarked {
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(Theme.Color.business, lineWidth: 2)
                    .allowsHitTesting(false)
            }
        }
        .accessibilityAddTraits(isMarked ? .isSelected : [])
    }
}

/// A business's page on which its products and services can be saved.
struct SavesProducts: ViewModifier {
    /// Nil until the page is there.
    let businessId: String?
    /// Something over the page says what a bookmark did.
    let isQuiet: Bool
    @State private var products = SavedProductsModel()

    func body(content: Content) -> some View {
        content
            .environment(\.savedProducts, products)
            .task(id: businessId) {
                if let businessId { await products.read(businessId: businessId) }
            }
            .hearsSaved { products.heard($0) }
            .savedProductToasts(isQuiet ? nil : products, bottom: Spacing.s16)
    }
}
