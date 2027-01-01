//
//  BusinessMapTop.swift
//  Pantopus
//
//  The business map's top line (build contract §1, the drawn phone screens): the side menu button at the left, the
//  search box ("Coffee, plumber, a name…"), and under them one row of chips that scrolls: the twelve groups, then Open
//  now, On Pantopus and Verified. A rail of small round buttons down the right edge: locate me, zoom in, zoom out.
//

import SwiftUI

struct BusinessMapTopLine: View {
    let list: BusinessMapListModel
    let map: BusinessMapModel
    let onSearch: () -> Void
    let onClear: () -> Void
    var onFocusChange: (Bool) -> Void = { _ in }
    var onTextChange: (String) -> Void = { _ in }
    /// The place typed couldn't be found: the box is typed in again, under the words that say so.
    var typesAgain = false
    /// Back to the screen under the map; nil (nothing is under it) keeps the side menu's button.
    var onBack: (@MainActor () -> Void)?
    @FocusState private var typing: Bool

    var body: some View {
        HStack(spacing: Spacing.s2) {
            if let onBack {
                Button(action: onBack) {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: Spacing.s12, height: Spacing.s12)
                        .background(Circle().fill(.regularMaterial))
                        .shadow(color: .black.opacity(0.12), radius: 5, x: 0, y: 2)
                        .contentShape(Circle())
                        .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("businessMap.back")
            } else {
                NavigationMenuButton(accessibilityIdentifier: "businessMap.menu", floating: true)
            }
            searchBox
        }
        .padding(.horizontal, Spacing.s3)
        .onChange(of: typing) { _, now in onFocusChange(now) }
        .onChange(of: list.text) { _, now in onTextChange(now) }
        .onChange(of: typesAgain) { _, now in if now { typing = true } }
        .offersKeys(search: AppCommandAction(title: list.findsItems ? "Search Items Nearby" : "Search Businesses") { typing = true })
    }

    private var searchBox: some View {
        @Bindable var list = list
        return HStack(spacing: Spacing.s2) {
            Icon(.search, size: 18, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
            TextField(
                list.findsItems ? "Sourdough, latte, haircut\u{2026}" : "Search businesses, services, or addresses\u{2026}",
                text: $list.text
            )
            .pulseFont(sized: 15)
            .foregroundStyle(Theme.Color.appText)
            .focused($typing)
            .submitLabel(.search)
            .autocorrectionDisabled()
            .onSubmit(onSearch)
            .accessibilityLabel(list.findsItems ? "Search items nearby" : "Search businesses or addresses")
            .accessibilityIdentifier("businessMap.search")
            if !list.text.isEmpty || list.isSearching {
                Button {
                    onClear()
                    Keyboard.close()
                } label: {
                    Icon(.x, size: 16, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear the search")
                .accessibilityIdentifier("businessMap.search.clear")
            }
        }
        .padding(.leading, Spacing.s4)
        .padding(.trailing, list.text.isEmpty && !list.isSearching ? Spacing.s4 : 2)
        .frame(minHeight: Spacing.s12)
        .typesInFieldOnTap($typing)
        .background(Capsule().fill(Theme.Color.appSurface))
        .shadow(color: .black.opacity(0.16), radius: 5, y: 2)
    }
}

/// The one row of chips: a group narrows the map to its kind (a second tap clears it); Open now, On Pantopus and
/// Verified are filters on top.
struct BusinessMapChips: View {
    let filters: BusinessMapEndpoints.Filters
    /// "Items nearby" is on: the search looks for what people sell.
    var findsItems = false
    var onItems: (Bool) -> Void = { _ in }
    let onChange: (BusinessMapEndpoints.Filters) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                chip("Items nearby", id: "items", on: findsItems) { onItems(!findsItems) }
                ForEach(BusinessMapGroup.chips) { group in
                    chip(group.label, id: group.rawValue, on: filters.groups.contains(group.rawValue)) {
                        var next = filters
                        next.groups = filters.groups == [group.rawValue] ? [] : [group.rawValue]
                        onChange(next)
                    }
                }
                chip("Open now", id: "open_now", on: filters.openNow) {
                    var next = filters
                    next.openNow.toggle()
                    onChange(next)
                }
                chip("On Pantopus", id: "on_pantopus", on: filters.onPantopus) {
                    var next = filters
                    next.onPantopus.toggle()
                    onChange(next)
                }
                chip("Verified", id: "verified", on: filters.verified) {
                    var next = filters
                    next.verified.toggle()
                    onChange(next)
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s1)
        }
        .accessibilityIdentifier("businessMap.chips")
    }

    private func chip(_ title: String, id: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .pulseFont(sized: 14, weight: .semibold)
                .foregroundStyle(on ? Color.white : Theme.Color.appText)
                .lineLimit(1)
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .background(Capsule().fill(on ? Theme.Color.primarySolid : Theme.Color.appSurface))
                .overlay(Capsule().stroke(on ? Theme.Color.primarySolid : Theme.Color.appBorder, lineWidth: 1))
                .shadow(color: .black.opacity(0.08), radius: 3, y: 1)
                .contentShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("businessMap.chip.\(id)")
    }
}

/// "Search this area", under the chips once the map has moved away from the area searched.
struct BusinessMapSearchThisArea: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Icon(.refreshCw, size: 14, strokeWidth: 2.4, color: .white)
                Text("Search this area")
                    .pulseFont(sized: 14, weight: .semibold)
                    .foregroundStyle(.white)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 40)
            .background(Capsule().fill(Theme.Color.primarySolid))
            .shadow(color: .black.opacity(0.18), radius: 5, y: 2)
            .pointerLift(cornerRadius: Radii.pill)
            .frame(minHeight: 44)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessMap.searchThisArea")
    }
}

/// The rail down the right edge, as the Pulse map's: round buttons 36 drawn in 44 to the finger; it fades while the
/// map moves.
struct BusinessMapRail: View {
    let map: BusinessMapModel

    var body: some View {
        VStack(spacing: Spacing.s2) {
            button(.locateFixed, label: "Show where I am", id: "locate") { map.goToPhone() }
            button(.plus, label: "Zoom in", id: "zoomIn") { map.zoom(by: 0.5) }
            button(.minus, label: "Zoom out", id: "zoomOut") { map.zoom(by: 2) }
        }
        .opacity(map.moving ? 0.4 : 1)
        .animation(.easeOut(duration: 0.2), value: map.moving)
        .modifier(ReinventedLocationOffAlert())
        .accessibilityIdentifier("businessMap.rail")
    }

    private func button(_ icon: PantopusIcon, label: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 18, strokeWidth: 2.2, color: Theme.Color.appText)
                .frame(width: 36, height: 36)
                .background(Circle().fill(.regularMaterial))
                .overlay(Circle().stroke(Theme.Color.appBorder.opacity(0.6), lineWidth: 0.5))
                .shadow(color: .black.opacity(0.12), radius: 3, y: 1)
                .pointerLift(cornerRadius: Radii.pill)
                .frame(width: 44, height: 44)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier("businessMap.rail.\(id)")
    }
}
