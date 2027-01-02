//
//  OrderDeliveryPhoto.swift
//  Pantopus
//
//  The photo an order was left at the door with, for its buyer and for the shop: when it was taken and what the server says of the place,
//  and on a tap the photo itself. Its link ends after ten minutes, so each opening asks for a new one, and nothing of it is kept. Only the
//  buyer sees where it was taken, on Pantopus's own map.
//

import MapKit
import SwiftUI

/// "Photo at the door · Taken at 2:14 PM · At the address", which opens it.
@MainActor
struct OrderDeliveryPhotoRow: View {
    let proof: OrderDeliveryProofDTO
    /// The shop's clock on the shop's ticket; nil: the phone's.
    var zone: TimeZone?
    let identifier: String
    let load: @MainActor () async throws -> OrderDeliveryPhotoDTO
    @State private var isOpen = false

    var body: some View {
        Button { isOpen = true } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.camera, size: 18, color: Theme.Color.business)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Photo at the door")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(verbatim: [OrderDeliveryPhotoWords.short(proof, in: zone), proof.nearText].compactMap(\.self)
                        .joined(separator: " \u{00B7} "))
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the photo")
        .accessibilityIdentifier(identifier)
        .sheet(isPresented: $isOpen) {
            OrderDeliveryPhotoSheet(zone: zone, load: load)
        }
    }
}

enum OrderDeliveryPhotoWords {
    /// "Taken at 2:14 PM", or "Uploaded at 2:14 PM" for one from a computer.
    static func short(_ proof: OrderDeliveryProofDTO, in zone: TimeZone?) -> String? {
        StorefrontTime.date(proof.takenAt ?? proof.at).map { date in
            "\(proof.isUpload ? "Uploaded" : "Taken") at \(StorefrontTime.moment(date, in: zone))"
        }
    }

    /// With its day; and for one that waited for a connection, whose clock said so and when it came.
    static func whole(_ proof: OrderDeliveryProofDTO, in zone: TimeZone?) -> [String] {
        func said(_ iso: String?) -> String? {
            StorefrontTime.date(iso).map { date in
                var day = Date.FormatStyle.dateTime.weekday(.wide).month(.wide).day()
                if let zone { day.timeZone = zone }
                return "\(date.formatted(day)) at \(StorefrontTime.clock(date, in: zone))"
            }
        }
        guard let arrived = said(proof.at) else { return [] }
        if proof.isUpload { return ["Uploaded \(arrived)"] }
        guard let taken = said(proof.takenAt) else { return ["Taken \(arrived)"] }
        return ["Taken \(taken), by the phone\u{2019}s clock", "It had no connection. Pantopus got it \(arrived)."]
    }
}

@MainActor
private struct OrderDeliveryPhotoSheet: View {
    let zone: TimeZone?
    let load: @MainActor () async throws -> OrderDeliveryPhotoDTO
    @State private var photo: OrderDeliveryPhotoDTO?
    @State private var problem: String?
    @State private var map: ChatLocationCard?
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 640

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let photo {
                        shown(photo)
                    } else if let problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                            .accessibilityIdentifier("orderDeliveryPhoto.problem")
                        GhostButton(title: "Try again") { await read() }
                    } else {
                        Shimmer(height: 320, cornerRadius: Radii.lg)
                        Shimmer(width: 220, height: 18)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Photo at the door")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
        }
        .task { await read() }
        .fullScreenCover(item: $map) { ChatLocationMapView(card: $0).sheetLeavesScreenColumn() }
        // A customer's door, and where it is.
        .hiddenInAppSwitcher()
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .closesOnEscape { dismiss() }
        .accessibilityIdentifier("orderDeliveryPhoto")
    }

    private func read() async {
        problem = nil
        do {
            photo = try await load()
        } catch let failure as StorefrontFailure {
            problem = failure.message(or: "The photo couldn\u{2019}t be shown. Try again.")
        } catch {}
    }

    @ViewBuilder
    private func shown(_ photo: OrderDeliveryPhotoDTO) -> some View {
        DeliveryPhotoImage(url: photo.url, label: "The photo of your order at the door", identifier: "orderDeliveryPhoto.image")
        VStack(alignment: .leading, spacing: 3) {
            ForEach(OrderDeliveryPhotoWords.whole(photo.proof, in: zone), id: \.self) { words in
                Text(verbatim: words)
            }
            if let near = photo.proof.nearText {
                Text(verbatim: near)
                    .accessibilityIdentifier("orderDeliveryPhoto.near")
            }
        }
        .scaledFont(15)
        .foregroundStyle(Theme.Color.appText)
        .fixedSize(horizontal: false, vertical: true)
        if let place = photo.place { spot(place) }
    }

    /// Where it was taken, and the large map on a tap.
    @ViewBuilder
    private func spot(_ place: OrderDeliveryPhotoDTO.Place) -> some View {
        let card = ChatLocationCard(
            latitude: place.latitude, longitude: place.longitude, address: "Where the photo of your order was taken"
        )
        if card.hasPoint {
            Button { map = card } label: {
                Map(
                    initialPosition: .region(MKCoordinateRegion(center: card.coordinate, latitudinalMeters: 400, longitudinalMeters: 400)),
                    interactionModes: []
                ) {
                    Annotation("", coordinate: card.coordinate, anchor: .center) { ContentDetailMapPin(color: Theme.Color.business) }
                }
                .frame(height: 180)
                .allowsHitTesting(false)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Map of where the photo was taken")
            .accessibilityHint("Opens it large")
            .accessibilityIdentifier("orderDeliveryPhoto.map")
            Text("Only you see where it was taken. The shop doesn\u{2019}t.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}

/// A photo by a link that ends: in memory only, and large on a tap.
@MainActor
struct DeliveryPhotoImage: View {
    let url: URL
    let label: String
    let identifier: String
    @State private var isLarge = false

    var body: some View {
        Button { isLarge = true } label: {
            CachedAsyncImage(url: url, keepsOnDisk: false) { phase in
                switch phase {
                case let .success(image):
                    image
                        .resizable()
                        .scaledToFit()
                        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                case .failure:
                    Text("The photo couldn\u{2019}t be loaded. Close this and open it again.")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity, minHeight: 200)
                default:
                    Shimmer(height: 320, cornerRadius: Radii.lg)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: 460)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityHint("Opens it large")
        .accessibilityIdentifier(identifier)
        .fullScreenCover(isPresented: $isLarge) {
            MediaViewerView(items: [PostMediaItem(id: identifier, kind: .image, url: url)])
                .sheetLeavesScreenColumn()
        }
    }
}
