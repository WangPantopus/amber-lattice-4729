//
//  MomentsPostSheet+Place.swift
//  Pantopus
//
//  The Post sheet's place row (the name others will read; for an exact pin it
//  opens the short list of names, or the place picker around the pin, the
//  Pulse composer's, founder 2026-11-11), the place picker itself, the
//  "Taken Oct 3" line for an old album photo or video, the Live line for the
//  camera's own shot (board L1), "Show elevation" and "Show the weather".
//

import SwiftUI

extension MomentsPostSheet {
    /// The short list of names, or the place picker it can open. On an iPad the names are a card, and the picker is as
    /// wide as a page, for its map beside the list. Lists have no height of their own, so both are given one there (phones
    /// keep their detents).
    var placeSheet: some View {
        Group {
            if model.findsPlace, let anchor = model.placePickerAnchor {
                placeFinder(anchor: anchor)
                    .frame(idealHeight: 620)
                    .presentationSizingPageFittedOnIPad([.large])
            } else {
                MomentsPlacePicker(model: model) { model.picksPlace = false }
                    .frame(idealHeight: MomentsSheetHeight.list)
                    .presentationDetentsFittingContentOnIPad([.medium])
            }
        }
        .presentationBackground(Theme.Color.appSurface)
    }

    private func placeFinder(anchor: MediaCaptureLocation) -> some View {
        let reach = model.pickWithinM
        return PlacePickerSheet(
            currentTag: model.pickedVenue.map {
                PostPlaceTag(name: $0.name, latitude: $0.latitude, longitude: $0.longitude, placeId: $0.placeId, kind: "poi")
            },
            anchoredAt: anchor,
            placeFilter: { place in
                (place.placeId?.hasPrefix("osm:") ?? false) && (place.distanceM ?? .infinity) <= reach
            },
            onSelect: { tag in
                model.pickVenue(tag)
                model.picksPlace = false
            },
            onRemove: {
                model.clearVenue()
                model.picksPlace = false
            },
            onDismiss: {
                model.findsPlace = false
                model.picksPlace = false
            }
        )
    }

    /// "Taken Oct 3 · Everyone will see this date": an album photo or video from more than a day ago.
    func takenRow(_ taken: String) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(.calendar, size: 18, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
            Text(taken)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text("Everyone will see this date")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Spacing.s1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(taken). Everyone will see this date.")
        .accessibilityIdentifier("moments.post.taken")
    }

    /// "Live · Taken here just now. Everyone will see that." (board L1): a photo or video the camera made just now,
    /// here. While the Sky's "Share later" is picked it will read Taken here when it's shared, and says so
    /// (coordinator, 2026-11-20).
    var liveRow: some View {
        let later = model.sharesAt != nil
        let lead = later ? "Taken here" : "Live"
        let rest = later ? "Everyone will see that." : "Taken here just now. Everyone will see that."
        let words = Text(lead)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(later ? Theme.Color.appText : MomentsPalette.liveDot)
        let more = Text(rest)
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.appTextSecondary)
        return HStack(spacing: Spacing.s2) {
            if later {
                Icon(.mapPin, size: 18, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
            } else {
                MomentsLiveSign(size: 18, color: MomentsPalette.liveDot)
            }
            Text("\(words)  \(more)")
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(lead). \(rest)")
        .accessibilityIdentifier("moments.post.live")
    }

    /// The place row; for an exact pin a button with a chevron: the short list of names when more than one fits the
    /// pin (with "Find another place" under them), else the place picker right away.
    @ViewBuilder var placeRow: some View {
        if !model.canFindPlace {
            placeLine(canChange: false)
                .accessibilityElement(children: .combine)
        } else {
            Button {
                if model.placeChoices.isEmpty { model.findsPlace = true } else { model.picksPlace = true }
            } label: { placeLine(canChange: true).contentShape(Rectangle()).pointerTextRowHover() }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint("Picks another place for this Moment")
                .accessibilityIdentifier("moments.post.placeChange")
        }
    }

    func placeLine(canChange: Bool) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(
                model.noLocationOn ? .mapPinOff : model.showsHomeNotice || model.skyAtHome ? .home : .mapPin,
                size: 18,
                strokeWidth: 2.2,
                color: Theme.Color.primaryTint
            )
            Text(model.placeLine)
                .font(.system(size: 15.5, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("moments.post.place")
            Text(placeKind)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if canChange {
                Icon(.chevronRight, size: 16, strokeWidth: 2.2, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, Spacing.s1)
        .frame(minHeight: canChange ? 44 : 32)
    }

    /// What the place row says on its right: "Area" or "Exact" under the Sky.
    private var placeKind: String {
        Self.placeKind(model)
    }

    /// What the place row says on its right; the full-screen map's place says the same.
    static func placeKind(_ model: MomentsComposerModel) -> String {
        if model.noLocationOn { return "Not on the map" }
        if model.sky != nil { return model.floats ? SkyWords.area : SkyWords.exact }
        return model.showArea ? "Area only" : "Exact spot"
    }

    /// "Don't show where" (founder 2026-11-11): no pin and not on the map; only connections see it. It stays on with
    /// no pin at all (location off) and needs a connection.
    var noLocationRow: some View {
        let noConnections = model.hasConnections == false
        let line = if noConnections, !model.noLocationOn {
            "Add a connection first. Only your connections see a Moment with no location."
        } else if model.noLocationLocked {
            "Location is off, so only your connections see it. It isn't on the map."
        } else {
            "Only your connections see it. It isn't on the map."
        }
        return Toggle(isOn: Binding(get: { model.noLocationOn }, set: { model.setNoLocation($0) })) {
            VStack(alignment: .leading, spacing: 1) {
                Text("Don't show where")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.Color.appText)
                Text(line)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(Theme.Color.primarySolid)
        .disabled(model.noLocationLocked || (noConnections && !model.noLocationOn))
        .padding(.horizontal, Spacing.s1)
        .frame(minHeight: 52)
        .accessibilityIdentifier("moments.post.noLocation")
    }

    /// "Show elevation" (board H1): how high above sea level the phone, or the album photo, says this is, as everyone
    /// will read it. Only on the sheet where it may be shown (`offersHeight`).
    func heightRow(feet: Int) -> some View {
        Toggle(isOn: Binding(get: { model.showHeight }, set: { model.showHeight = $0 })) {
            VStack(alignment: .leading, spacing: 1) {
                Text("Show elevation")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.Color.appText)
                // The Sky: a Moment that shows only its area reads "About 4,400 ft above sea level".
                Text(model.sky != nil && model.floats ? SkyWords.aboutHeight(feet: feet) : MomentHeight.line(feet: feet))
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(Theme.Color.primarySolid)
        .padding(.horizontal, Spacing.s1)
        .frame(minHeight: 52)
        .accessibilityIdentifier("moments.post.height")
    }

    /// "Show the weather" (board L1): the weather a Moment taken here keeps, as it is right now. Only beside the Live
    /// line, once the weather has answered (`offersWeather`).
    func weatherRow(_ weather: MomentWeatherDTO) -> some View {
        Toggle(isOn: Binding(get: { model.live.showWeather }, set: { model.live.showWeather = $0 })) {
            VStack(alignment: .leading, spacing: 1) {
                Text("Show the weather")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.Color.appText)
                Text("\(weather.text), as it is here right now")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(Theme.Color.primarySolid)
        .padding(.horizontal, Spacing.s1)
        .frame(minHeight: 52)
        .accessibilityIdentifier("moments.post.weather")
    }

    // MARK: - Wave B: Business Moments sheet controls

    var businessIdentitySection: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                identityChip(title: "Personal", selected: !model.isBusinessMode, verified: false) {
                    Task { await model.selectBusiness(nil) }
                }
                ForEach(model.businessOptions) { biz in
                    identityChip(
                        title: biz.name,
                        selected: model.selectedBusinessId == biz.id,
                        verified: biz.verified
                    ) {
                        Task { await model.selectBusiness(biz.id) }
                    }
                }
            }
        }
        .accessibilityIdentifier("moments.post.identitySwitcher")
    }

    private func identityChip(title: String, selected: Bool, verified: Bool, action: @escaping () -> Void) -> some View {
        // The person's own name in the app's blue, a business in its violet.
        let tint = verified ? Theme.Color.businessSolid : Theme.Color.primarySolid
        return Button(action: action) {
            HStack(spacing: 5) {
                if verified {
                    Icon(.checkCircle, size: 13, color: selected ? .white : Theme.Color.business)
                }
                Text(title)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(selected ? .white : Theme.Color.appText)
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
            .frame(height: 34)
            .background(Capsule().fill(selected ? tint : Theme.Color.appSurfaceSunken))
            .overlay(Capsule().stroke(selected ? tint : Theme.Color.appBorder, lineWidth: 1))
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    @ViewBuilder
    var businessLocationSection: some View {
        if let biz = model.selectedBusiness {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack(spacing: Spacing.s2) {
                    Icon(.building2, size: 17, color: Theme.Color.business)
                    Text(model.placeLine)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    if let cap = model.businessCap {
                        Text("\(cap.used) of \(cap.limit) today")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(model.businessCapReached ? Theme.Color.error : Theme.Color.business)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(
                                Capsule().fill(model.businessCapReached ? Theme.Color.errorBg : Theme.Color.businessBg)
                            )
                    }
                }
                Text("Pinned at your storefront, not where you are. Nobody gets a notification.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                if biz.locations.count > 1 {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: Spacing.s2) {
                            ForEach(biz.locations) { loc in
                                let picked = model.selectedBusinessLocation?.id == loc.id
                                Button {
                                    Task { await model.selectBusinessLocation(loc.id) }
                                } label: {
                                    Text(loc.label)
                                        .font(.system(size: 12.5, weight: picked ? .semibold : .medium))
                                        .foregroundStyle(picked ? .white : Theme.Color.appText)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 6)
                                        .background(
                                            Capsule().fill(picked ? Theme.Color.businessSolid : Theme.Color.appSurfaceSunken)
                                        )
                                        .pointerLift(cornerRadius: Radii.pill)
                                }
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(picked ? [.isButton, .isSelected] : .isButton)
                            }
                        }
                    }
                }
                if model.businessCapReached {
                    Text(businessCapWords)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("moments.post.businessCap")
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.Color.appSurfaceSunken))
        }
    }

    /// Why Post is off, and when the storefront may post again.
    private var businessCapWords: String {
        let limit = model.businessCap?.limit ?? 2
        let words = "This storefront has posted \(limit) Moments in the last 24 hours."
        guard let at = model.businessCap?.resetsAt.flatMap(MomentTime.parse) else { return words }
        return "\(words) The next one can go up \(at.formatted(.dateTime.weekday(.abbreviated).hour().minute()))."
    }

    @ViewBuilder
    var businessActionSection: some View {
        if let preview = model.businessPreview {
            let choices = preview.actionChoices
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Attach an action (optional)")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s1)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.s2) {
                        actionPill(title: "None", selected: model.selectedBusinessAction == nil) {
                            model.selectedBusinessAction = nil
                        }
                        if preview.availableActionTypes.contains("message") {
                            let ref = MomentBusinessActionRefBody(type: "message")
                            actionPill(title: "Message business", selected: model.selectedBusinessAction == ref) {
                                model.selectedBusinessAction = ref
                            }
                        }
                        // What can be ordered for pickup, bought from the Moment itself (Wave D).
                        ForEach(choices.orderItems) { item in
                            let ref = MomentBusinessActionRefBody(type: "order_item", id: item.id)
                            actionPill(title: "Order: \(item.label)", selected: model.selectedBusinessAction == ref) {
                                model.selectedBusinessAction = ref
                            }
                        }
                        ForEach(choices.catalogItems) { item in
                            let ref = MomentBusinessActionRefBody(type: "catalog_item", id: item.id)
                            actionPill(title: item.label, selected: model.selectedBusinessAction == ref) {
                                model.selectedBusinessAction = ref
                            }
                        }
                        ForEach(choices.plans) { item in
                            let ref = MomentBusinessActionRefBody(type: "plan", id: item.id)
                            actionPill(title: item.label, selected: model.selectedBusinessAction == ref) {
                                model.selectedBusinessAction = ref
                            }
                        }
                        ForEach(choices.payLinks) { item in
                            let ref = MomentBusinessActionRefBody(type: "pay_link", id: item.id)
                            actionPill(title: item.label, selected: model.selectedBusinessAction == ref) {
                                model.selectedBusinessAction = ref
                            }
                        }
                        ForEach(choices.bookings) { item in
                            let ref = MomentBusinessActionRefBody(type: "booking", id: item.id)
                            actionPill(title: item.label, selected: model.selectedBusinessAction == ref) {
                                model.selectedBusinessAction = ref
                            }
                        }
                        ForEach(choices.coupons) { item in
                            let ref = MomentBusinessActionRefBody(type: "coupon", id: item.id)
                            actionPill(title: item.label, selected: model.selectedBusinessAction == ref) {
                                model.selectedBusinessAction = ref
                            }
                        }
                    }
                }
            }
        }
    }

    private func actionPill(title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 13, weight: selected ? .semibold : .medium))
                .foregroundStyle(selected ? .white : Theme.Color.appText)
                .lineLimit(1)
                .padding(.horizontal, 12)
                .frame(height: 32)
                .background(Capsule().fill(selected ? Theme.Color.businessSolid : Theme.Color.appSurfaceSunken))
                .overlay(Capsule().stroke(selected ? Theme.Color.businessSolid : Theme.Color.appBorder, lineWidth: 1))
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}
