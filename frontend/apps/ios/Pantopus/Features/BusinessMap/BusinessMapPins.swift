//
//  BusinessMapPins.swift
//  Pantopus
//
//  The business map's pins (build contract §1, the drawn phone screens): a business on Pantopus is a pill in the brand
//  colour with its logo or first letter in a white circle, its name, and a tick when verified; a listing is a 26 pt
//  round pin with a white ring, coloured by its group, its group's icon from zoom 15 and its name from 16; the chosen
//  pin is larger, with a soft halo; a count is a dark round bubble with a short number, and Pantopus businesses in a
//  wide view gather into one brand-coloured pill ("14 on Pantopus").
//

import SwiftUI

/// A business on Pantopus.
struct BusinessMapBusinessPin: View {
    let marker: BusinessMapMarker
    let chosen: Bool

    var body: some View {
        HStack(spacing: 6) {
            Text(String(marker.name.prefix(1)).uppercased())
                .font(.system(size: chosen ? 14 : 13, weight: .bold))
                .foregroundStyle(Theme.Color.primarySolid)
                .frame(width: chosen ? 28 : 26, height: chosen ? 28 : 26)
                .background(Circle().fill(.white))
                .overlay { logo }
            Text(marker.name)
                .font(.system(size: chosen ? 14 : 13, weight: chosen ? .bold : .semibold))
                .foregroundStyle(.white)
                .lineLimit(1)
                .frame(maxWidth: 150, alignment: .leading)
            if marker.verified {
                Icon(.badgeCheck, size: 13, strokeWidth: 2.4, color: .white)
            }
        }
        .padding(.leading, Spacing.s1)
        .padding(.trailing, chosen ? 14 : 12)
        .frame(height: chosen ? 40 : 36)
        .background(Capsule().fill(Theme.Color.primarySolid))
        .overlay(Capsule().stroke(.white, lineWidth: chosen ? 3 : 2))
        .background {
            if chosen {
                Capsule().fill(Theme.Color.primarySolid.opacity(0.25)).padding(-5)
            }
        }
        .shadow(color: Theme.Color.primarySolid.opacity(chosen ? 0 : 0.4), radius: 5, y: 3)
        .pointerLift(cornerRadius: Radii.pill)
        .animation(.spring(response: 0.3), value: chosen)
    }

    /// The logo over the first letter, once it has loaded.
    @ViewBuilder private var logo: some View {
        if let url = marker.profilePictureUrl.flatMap(URL.init(string:)) {
            AsyncImage(url: url) { phase in
                if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
            }
            .frame(width: chosen ? 28 : 26, height: chosen ? 28 : 26)
            .clipShape(Circle())
        }
    }
}

/// A listing not claimed yet.
struct BusinessMapListingPin: View {
    let listing: BusinessMapListing
    let chosen: Bool
    /// Zoom 15 and in: the group's icon in the pin.
    let showsIcon: Bool
    /// Zoom 16 and in: the name beside it.
    let showsName: Bool

    private var group: BusinessMapGroup {
        BusinessMapGroup(key: listing.group)
    }

    var body: some View {
        let size: CGFloat = chosen ? 36 : 26
        // The dot alone is the pin's frame, so its middle is the listing's spot; the name hangs to its right.
        ZStack {
            Circle().fill(group.color)
            if showsIcon || chosen {
                Icon(group.icon, size: chosen ? 16 : 12, strokeWidth: 2.4, color: .white)
            }
        }
        .frame(width: size, height: size)
        .overlay(Circle().stroke(.white, lineWidth: chosen ? 3 : 2))
        .background {
            if chosen { Circle().fill(group.color.opacity(0.25)).padding(-5) }
        }
        .shadow(color: .black.opacity(chosen ? 0 : 0.3), radius: 2, y: 1)
        // The dot alone, which is what takes the tap; the name beside it stays put.
        .pointerLift(cornerRadius: Radii.pill)
        .overlay(alignment: .leading) {
            if showsName || chosen, !listing.name.isEmpty {
                Text(listing.name)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .frame(maxWidth: 110, alignment: .leading)
                    .fixedSize()
                    .padding(.horizontal, 5)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(Theme.Color.appSurface.opacity(0.92)))
                    .offset(x: size + Spacing.s1)
                    .allowsHitTesting(false)
            }
        }
        .animation(.spring(response: 0.3), value: chosen)
    }
}

/// How many businesses one area holds: a dark round bubble with a short number; a tap flies in.
struct BusinessMapCountBubble: View {
    let count: Int
    /// The largest count in view: bubbles are sized against it (44 to 84 pt).
    let largest: Int

    private var size: CGFloat {
        let share = largest > 0 ? Double(count) / Double(largest) : 1
        return 44 + 40 * CGFloat(share.squareRoot())
    }

    var body: some View {
        Text(BusinessMapWords.short(count))
            .font(.system(size: 13 + (size - 44) / 8, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Circle().fill(Theme.Color.appTextStrong.opacity(0.92)))
            .overlay(Circle().stroke(.white, lineWidth: 4))
            .shadow(color: .black.opacity(0.28), radius: 5, y: 3)
            .environment(\.colorScheme, .light)
            .pointerLift(cornerRadius: Radii.pill)
    }
}

/// Pantopus businesses gathered in a wide view: "14 on Pantopus".
struct BusinessMapPantopusGather: View {
    let count: Int

    var body: some View {
        Text("\(BusinessMapWords.count(count)) on Pantopus")
            .font(.system(size: 13, weight: .bold))
            .foregroundStyle(.white)
            .padding(.horizontal, Spacing.s3)
            .frame(height: 34)
            .background(Capsule().fill(Theme.Color.primarySolid))
            .overlay(Capsule().stroke(.white, lineWidth: 2))
            .shadow(color: Theme.Color.primarySolid.opacity(0.4), radius: 5, y: 3)
            .pointerLift(cornerRadius: Radii.pill)
    }
}
