//
//  MapsAsk.swift
//  Pantopus
//
//  Every way out of Pantopus to a map asks which app to use, Apple Maps or Google Maps, each time (the founder,
//  2026-12-27): none is chosen for the person. The question opens from the button that was tapped (DialogPlace.swift).
//

import MapKit
import SwiftUI

/// A place to show outside Pantopus: a point, or the words to look up (an address, a business's name).
struct MapsPlace: Hashable {
    private enum Spot: Hashable {
        case point(latitude: Double, longitude: Double)
        case words(String)
    }

    private let spot: Spot
    private let name: String?
    /// The way there, or only where it is.
    private let showsWay: Bool
    /// The way by car, whatever the app last showed.
    private var byCar = false

    static func point(latitude: Double, longitude: Double, name: String? = nil, showsWay: Bool = true) -> MapsPlace {
        MapsPlace(spot: .point(latitude: latitude, longitude: longitude), name: name, showsWay: showsWay)
    }

    static func point(_ coordinate: CLLocationCoordinate2D, name: String? = nil, showsWay: Bool = true) -> MapsPlace {
        point(latitude: coordinate.latitude, longitude: coordinate.longitude, name: name, showsWay: showsWay)
    }

    static func words(_ words: String, showsWay: Bool = true, byCar: Bool = false) -> MapsPlace {
        MapsPlace(spot: .words(words), name: nil, showsWay: showsWay, byCar: byCar)
    }

    @MainActor
    func open(in app: MapsApp) {
        switch (app, spot) {
        case let (.apple, .point(latitude, longitude)):
            let point = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
            let item = MKMapItem(placemark: MKPlacemark(coordinate: point))
            item.name = name.flatMap { $0.isEmpty ? nil : $0 }
            item.openInMaps(launchOptions: showsWay
                ? [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault]
                : nil)
        case let (.apple, .words(words)):
            open("https://maps.apple.com/?\(byCar ? "dirflg=d&" : "")\(showsWay ? "daddr" : "q")=", words)
        case let (.google, .point(latitude, longitude)):
            openInGoogle("\(latitude),\(longitude)")
        case let (.google, .words(words)):
            openInGoogle(words)
        }
    }

    /// Google's own links: its app where the phone has it, its website where not.
    @MainActor
    private func openInGoogle(_ query: String) {
        let page = showsWay ? "dir/?api=1&\(byCar ? "travelmode=driving&" : "")destination" : "search/?api=1&query"
        open("https://www.google.com/maps/\(page)=", query)
    }

    /// Everything but letters and digits is encoded: a "+", "&" or "#" left in an address would change it.
    @MainActor
    private func open(_ link: String, _ query: String) {
        guard let words = query.addingPercentEncoding(withAllowedCharacters: .alphanumerics),
              let url = URL(string: link + words) else { return }
        UIApplication.shared.open(url)
    }
}

enum MapsApp: String, CaseIterable, Identifiable {
    case apple, google

    var id: String {
        rawValue
    }

    var title: String {
        switch self {
        case .apple: "Apple Maps"
        case .google: "Google Maps"
        }
    }
}

/// A button that leads out to a map. Its action calls `ask` with the place, and the choice of app opens at the button.
struct MapsAsk<Content: View>: View {
    @ViewBuilder let content: (_ ask: @escaping @MainActor (MapsPlace) -> Void) -> Content
    @State private var place: MapsPlace?

    var body: some View {
        content { place = $0 }
            .dialogsOpenHere { anchor in
                anchor.confirmationDialog(
                    "Open in",
                    isPresented: Binding(get: { place != nil }, set: { if !$0 { place = nil } }),
                    titleVisibility: .visible,
                    presenting: place
                ) { place in
                    ForEach(MapsApp.allCases) { app in
                        Button(app.title) { place.open(in: app) }
                            .accessibilityIdentifier("mapsAsk.\(app.rawValue)")
                    }
                    Button("Cancel", role: .cancel) {}
                }
            }
    }
}
