//
//  BusinessMapBusinessCard.swift
//  Pantopus
//
//  A business on Pantopus, on the business map (plan §2 "The card"; the drawn `phone-on-pantopus` screen): its logo,
//  name, "On Pantopus · Verified", kind, distance and today's hours from the owner, its reviews from customers, its
//  buttons (Message · Call · Directions · Follow), what it says about itself, its services and prices, its official
//  lines, and "On Pantopus since …". It reads what the business's own page reads (`BusinessProfileViewModel`), so the
//  card and the page never say two things; a line with no fact isn't drawn.
//

import SwiftUI

struct BusinessMapBusinessCard: View {
    let marker: BusinessMapMarker
    let map: BusinessMapModel
    let actions: BusinessMapActions
    @State private var page: BusinessProfileViewModel
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var typeSize

    init(marker: BusinessMapMarker, map: BusinessMapModel, actions: BusinessMapActions) {
        self.marker = marker
        self.map = map
        self.actions = actions
        _page = State(initialValue: BusinessProfileViewModel(businessId: marker.businessUserId))
    }

    private var content: BusinessProfileContent? {
        if case let .loaded(content) = page.state { content } else { nil }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading
            if let content {
                if let summary = content.reviewSummary, summary.count >= 1 {
                    (Text(String(format: "%.1f", summary.average)).fontWeight(.bold).foregroundStyle(Theme.Color.appText)
                        + Text(" \u{00B7} \(summary.count) review\(summary.count == 1 ? "" : "s") from customers"))
                        .pulseFont(sized: 14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                BusinessMapButtonRow(buttons: buttons(content), firstWide: !content.viewerIsOwner)
                about(content)
                footer(content)
            } else if case .loading = page.state {
                BusinessMapCardSkeleton()
            } else {
                BusinessMapSmallLine(text: "Couldn\u{2019}t load this business.")
                openPage
            }
        }
        .task(id: marker.businessUserId) { await page.load() }
        .accessibilityIdentifier("businessMap.businessCard")
    }

    private var heading: some View {
        // At the accessibility sizes the logo goes above the name, which then has the card's width.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 14))
        return layout {
            logo
            VStack(alignment: .leading, spacing: 3) {
                Text(content?.header.displayName ?? marker.name)
                    .pulseFont(sized: 22, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text((content?.header.isVerified ?? marker.verified) ? "On Pantopus \u{00B7} Verified" : "On Pantopus")
                    .pulseFont(sized: 14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                metaLine
            }
        }
    }

    /// "Coffee shop · 0.2 mi · Open until 7 PM".
    private var metaLine: some View {
        let item = BusinessMapItem.business(marker)
        let meta = [item.kind, map.distanceLine(to: item.coordinate)].compactMap { $0 }.joined(separator: " \u{00B7} ")
        let status = content?.status
        var line = Text(meta)
        if let status {
            let words = status.isOpen ? "Open \u{00B7} \(status.statusDetail.lowercased())" : status.chipLabel
            line = line + Text(" \u{00B7} ") + Text(words).fontWeight(.semibold)
                .foregroundStyle(status.isOpen ? Theme.Color.success : Theme.Color.appTextSecondary)
        }
        return line
            .pulseFont(sized: 14)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    private var logo: some View {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
            .fill(Theme.Color.primarySolid)
            .frame(width: 56, height: 56)
            .overlay {
                Text(String(marker.name.prefix(1)).uppercased())
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(.white)
            }
            .overlay {
                if let url = content?.header.logoImageURL ?? marker.profilePictureUrl.flatMap(URL.init(string:)) {
                    AsyncImage(url: url) { phase in
                        if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .accessibilityHidden(true)
    }

    private func buttons(_ content: BusinessProfileContent) -> [BusinessMapCardButton] {
        var row: [BusinessMapCardButton] = []
        let name = content.header.displayName
        if !content.viewerIsOwner {
            row.append(.init(id: "message", title: "Message", icon: .messageCircle, spoken: "Message \(name)") {
                Task {
                    if let destination = await page.resolveChatDestination() { actions.openChat(destination) }
                }
            })
        }
        if let phone = content.phoneNumber, let url = BusinessMapOpen.call(phone) {
            row.append(.init(id: "call", title: "Call", icon: .phone, spoken: "Call \(name)") { openURL(url) })
        }
        let point = BusinessMapItem.business(marker).coordinate
        row.append(.init(id: "directions", title: "Directions", icon: .navigation, spoken: "Directions to \(name)") {
            BusinessMapOpen.directions(to: point, name: name)
        })
        if !content.viewerIsOwner {
            let following = page.saveState == .saved
            row.append(.init(
                id: "follow",
                title: following ? "Following" : "Follow",
                icon: .userPlus,
                spoken: following ? "Following \(name)" : "Follow \(name)"
            ) { Task { await page.save() } })
        }
        return row
    }

    @ViewBuilder
    private func about(_ content: BusinessProfileContent) -> some View {
        if let about = content.about {
            Text(about)
                .pulseFont(sized: 14)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(3)
                .fixedSize(horizontal: false, vertical: true)
        }
        let services = Array(content.services.prefix(3))
        let trust = content.trustLines
        if !services.isEmpty || !trust.isEmpty {
            VStack(spacing: Spacing.s0) {
                Divider().overlay(Theme.Color.appBorder)
                ForEach(Array(services.enumerated()), id: \.element.id) { index, service in
                    BusinessMapFactRow(last: index == services.count - 1 && trust.isEmpty) {
                        HStack {
                            Text(service.name).lineLimit(2)
                            Spacer(minLength: Spacing.s2)
                            Text(service.priceLabel).fontWeight(.semibold)
                        }
                    }
                }
                ForEach(Array(trust.enumerated()), id: \.element.id) { index, line in
                    let checked = BusinessMapWords.monthYear(line.checkedOn ?? content.trustCheckedOn)
                    let source = [line.sourceLabel ?? content.trustSource, checked].compactMap { $0 }.joined(separator: ", ")
                    BusinessMapFactRow(last: index == trust.count - 1) {
                        Text(line.text) + Text(source.isEmpty ? "" : " \u{00B7} \(source)").foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func footer(_ content: BusinessProfileContent) -> some View {
        let since = BusinessMapWords.monthYear(page.onPantopusSince).map { "On Pantopus since \($0)" }
        let line = [since, content.header.locality].compactMap { $0 }.joined(separator: " \u{00B7} ")
        if !line.isEmpty { BusinessMapSmallLine(text: line) }
        openPage
    }

    private var openPage: some View {
        Button { actions.openBusiness(marker.businessUserId) } label: {
            Text("See the whole page")
                .pulseFont(sized: 14, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryTint)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessMap.card.openPage")
    }
}
