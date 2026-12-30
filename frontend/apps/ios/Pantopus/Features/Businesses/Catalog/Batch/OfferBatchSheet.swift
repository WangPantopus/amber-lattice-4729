//
//  OfferBatchSheet.swift
//  Pantopus
//
//  "Offer a batch", drawn (`OfferBatchModel`): what, when, what customers see, and how it stands.
//

import SwiftUI

@MainActor
struct OfferBatchSheet: View {
    @State var model: OfferBatchModel
    @State private var words = ""
    @State var sharesLink = false
    @State var asksToStop = false
    @State var asksOrdinary = false
    @Environment(\.dismiss) var dismiss
    /// A list this long gets a search box.
    private static let searched = 8

    init(catalog: BusinessCatalogViewModel, target: OfferBatchTarget) {
        _model = State(initialValue: OfferBatchModel(catalog: catalog, item: target.item))
    }

    private var title: String {
        switch model.step {
        case .look: "What customers see"
        case .live: "Batch"
        case .what: "Offer a batch"
        case .when: model.goesOn ? "Change the batch" : model.batch == nil ? "Offer a batch" : "Offer it again"
        }
    }

    private var holdsWords: Bool {
        model.step == .look || (model.step == .when && !model.count.isEmpty) || !model.newName.isEmpty
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s5) {
                    switch model.step {
                    case .what: what
                    case .when: when
                    case .look: look
                    case .live: live
                    }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: 640, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            // Each step is read from its top.
            .id(model.step)
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if let back = model.back {
                        Button("Back", action: back)
                            .accessibilityIdentifier("offerBatch.back")
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.step == .live ? "Done" : "Close") { dismiss() }
                        .accessibilityIdentifier("offerBatch.close")
                }
            }
            .disabled(model.isBusy)
            .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
        }
        .keepsTypedWords(holdsWords, isBusy: model.isBusy)
        .dismissesKeyboardOnTapOutside()
        .presentationSizingPageOnIPad()
        .closesOnEscape(enabled: !holdsWords && !model.isBusy) { dismiss() }
        .task { if model.step == .live { await model.read() } }
        .sheet(isPresented: $sharesLink) {
            if let item = model.item {
                BusinessCatalogItemLinkSheet(row: item, pageURL: model.catalog.pageURL, takesOrders: model.catalog.takesOrders)
            }
        }
        .accessibilityIdentifier("offerBatch")
    }

    // MARK: - What

    @ViewBuilder private var what: some View {
        quiet("For example: 24 loaves, pickup Saturday 9 to 12, order until Friday noon.")
        if !model.offered.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                heading("From your catalog")
                if model.offered.count > Self.searched {
                    PantopusTextField("Search your items", text: $words, placeholder: "Country loaf", identifier: "offerBatch.search")
                }
                let shown = model.offered.filter { words.isEmpty || $0.name.localizedCaseInsensitiveContains(words) }
                VStack(spacing: Spacing.s0) {
                    ForEach(shown) { row in
                        Button { Task { await model.choose(row) } } label: { choice(row) }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("offerBatch.item.\(row.id)")
                        if row.id != shown.last?.id { Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1) }
                    }
                    if shown.isEmpty { quiet("No items match.").padding(Spacing.s3) }
                }
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            }
        }
        VStack(alignment: .leading, spacing: Spacing.s3) {
            heading(model.offered.isEmpty ? "What is it?" : "Something new")
            PantopusTextField("Name", text: $model.newName, placeholder: "Country loaf", identifier: "offerBatch.name")
            PantopusTextField(
                "Price for one",
                text: $model.newPrice,
                placeholder: "9",
                keyboardType: .decimalPad,
                identifier: "offerBatch.price",
                leadingText: "$"
            )
        }
    }

    private func choice(_ row: BusinessCatalogItemRow) -> some View {
        HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if let batch = row.batch, batch.state() == .open {
                    Text(batch.pickupLine)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            Text(row.priceLabel ?? "")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .frame(minHeight: 48)
        .pointerRowHover()
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    // MARK: - When

    @ViewBuilder private var when: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(model.item?.name ?? model.newName)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            Text(model.item?.priceLabel ?? CatalogPrice.cents(model.newPrice).map(BusinessMoneyFormat.money) ?? "")
        }
        .scaledFont(17, weight: .bold)
        .foregroundStyle(Theme.Color.appText)
        if model.isEveryday, let item = model.item { everyday(item) }
        VStack(alignment: .leading, spacing: Spacing.s1) {
            PantopusTextField(
                model.goesOn ? "How many are left" : "How many people can order",
                text: $model.count,
                placeholder: "24",
                keyboardType: .numberPad,
                identifier: "offerBatch.count"
            )
            if model.goesOn { quiet("Orders that come in while you change this still count.") }
        }
        if model.places.count > 1 {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                heading("Where people pick it up")
                Picker("Where people pick it up", selection: Binding(get: { model.place?.id }, set: { model.placeId = $0 })) {
                    ForEach(model.places) { Text($0.name).tag(Optional($0.id)) }
                }
                .tint(Theme.Color.business)
                .accessibilityIdentifier("offerBatch.place")
            }
        }
        times
        quiet([
            model.otherZone.map { "These are the shop's local times (\($0))." },
            model.goesOn ? nil : "It's offered this once. Nothing repeats by itself."
        ].compactMap(\.self).joined(separator: " "))
    }

    private func everyday(_ item: BusinessCatalogItemRow) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            heading("People can order this any day now")
            StorefrontChoiceRow(title: "Stop that, and sell only this batch for now", isOn: model.secondName == nil) {
                model.secondName = nil
            }
            .accessibilityIdentifier("offerBatch.only")
            StorefrontChoiceRow(title: "Keep that, and add a second item for the batch", isOn: model.secondName != nil) {
                if model.secondName == nil { model.secondName = "\(item.name) batch" }
            }
            .accessibilityIdentifier("offerBatch.second")
            if let name = model.secondName {
                PantopusTextField(
                    "Name of the second item",
                    text: Binding(get: { name }, set: { model.secondName = $0 }),
                    identifier: "offerBatch.secondName"
                )
            }
        }
    }

    private var times: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            heading("Pickup")
            DatePicker(
                "From",
                selection: Binding(get: { model.times.from }, set: { model.times.begin(at: $0) }),
                in: model.times.days(),
                displayedComponents: [.date, .hourAndMinute]
            )
            .accessibilityIdentifier("offerBatch.from")
            DatePicker("Until", selection: $model.times.until, displayedComponents: .hourAndMinute)
                .accessibilityIdentifier("offerBatch.until")
            heading("Order until")
            DatePicker(
                "Last moment",
                selection: $model.times.orderUntil,
                in: Date()...max(Date(), model.times.days().upperBound),
                displayedComponents: [.date, .hourAndMinute]
            )
            .accessibilityIdentifier("offerBatch.orderUntil")
            // The pickers show no weekday, and a batch is for a Saturday, not for a 2.
            quiet("Pickup on \(weekday(model.times.from)), order until \(weekday(model.times.orderUntil)).")
        }
        .scaledFont(15)
        .foregroundStyle(Theme.Color.appText)
        .tint(Theme.Color.business)
        .environment(\.timeZone, model.times.calendar.timeZone)
        .environment(\.calendar, model.times.calendar)
    }

    private func weekday(_ date: Date) -> String {
        var style = Date.FormatStyle.dateTime.weekday(.wide)
        style.timeZone = model.times.calendar.timeZone
        return date.formatted(style)
    }

    // MARK: - What customers see

    @ViewBuilder private var look: some View {
        if let look = model.look, let seen = look.customersSee {
            quiet([
                model.goesOn ? "The change isn't saved yet." : "Nobody sees this yet.",
                look.left.map { "Only you see how many are left: \($0)." },
                model.goesOn && !model.count.isEmpty && look.left != Int(model.count) ? "Orders came in meanwhile, and they count." : nil,
                model.isEveryday ? "\(seen.name) can then only be ordered for this pickup." : nil
            ].compactMap(\.self).joined(separator: " "))
            notes(look)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    StorefrontItemPicture(url: model.item?.imageUrl.flatMap(URL.init(string:)), size: 84)
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text(seen.name).scaledFont(17, weight: .bold)
                        Text(seen.priceCents.map(BusinessMoneyFormat.money) ?? "").scaledFont(15, weight: .semibold)
                        Text(seen.pickupLine ?? "").scaledFont(14, weight: .semibold)
                        Text(seen.orderLine ?? "").scaledFont(14)
                        if let place = placeWords { Text(place).scaledFont(14) }
                        if seen.lowStock == true {
                            Text("Only a few left").scaledFont(13, weight: .semibold).foregroundStyle(Theme.Color.warningStrong)
                        }
                    }
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s0)
                }
                if !look.pickupTimes.isEmpty {
                    quiet("Pickup times they can choose")
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: Spacing.s2)], alignment: .leading, spacing: Spacing.s2) {
                        ForEach(look.pickupTimes) { time in
                            Text(time.label)
                                .scaledFont(12.5)
                                .foregroundStyle(Theme.Color.appText)
                                .padding(.horizontal, Spacing.s2)
                                .frame(maxWidth: .infinity, minHeight: 30)
                                .background(Theme.Color.appSurfaceSunken, in: Capsule())
                        }
                    }
                }
            }
            .padding(14)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("offerBatch.preview")
            ForEach(look.notes.filter(\.isLimit)) { quiet($0.text) }
        }
    }

    var placeWords: String? {
        model.places.count > 1 ? model.place.map { "Pickup at \($0.name)" } : nil
    }

    func notes(_ answer: ItemBatchResponse) -> some View {
        ForEach(answer.notes.filter { !$0.isLimit }) { note in
            StorefrontNotice(icon: .info, text: note.text, tone: .warning)
                .accessibilityIdentifier("offerBatch.note.\(note.code)")
        }
    }

    // MARK: - The button

    private var bottom: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let problem = model.problem {
                Text(problem)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("offerBatch.problem")
            }
            switch model.step {
            case .what:
                main("Next", enabled: !model.newName.isEmpty && !model.newPrice.isEmpty) { model.goOnWithNew() }
            case .when:
                main("See it as customers do") { await model.lookAtIt() }
            case .look:
                if model.look?.notes.contains(where: { $0.code == "no_times" }) == true {
                    main("Change the times") { model.back?() }
                } else {
                    main(model.goesOn ? "Save the change" : "Put it on the page") { await model.offer() }
                }
            case .live where model.goesOn:
                main("Link and code") { sharesLink = true }
            case .live:
                main("Offer it again", enabled: model.now != nil) { model.fill() }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: 640)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }

    private func main(_ title: String, enabled: Bool = true, action: @escaping () async -> Void) -> some View {
        PantopusButton(title: title, kind: .business, isLoading: model.isBusy, isEnabled: enabled, action: action)
            .accessibilityIdentifier("offerBatch.main")
    }

    func heading(_ text: String) -> some View {
        Text(text)
            .scaledFont(15, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }

    func quiet(_ text: String) -> some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}
