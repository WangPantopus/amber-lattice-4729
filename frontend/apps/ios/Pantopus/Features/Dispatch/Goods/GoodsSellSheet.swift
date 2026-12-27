//
//  GoodsSellSheet.swift
//  Pantopus
//
//  "Snap & Forget" (Track A Sub-Wave 2C): snap 1–3 photos, check what Pantopus AI drafted, set a price once (and,
//  for a sale, a floor that quietly turns lower offers away), pick the days it can be picked up, put it up. It is never
//  listed on a board: people who ask for something like it are matched privately, and the owner approves an offer with
//  one tap.
//

import SwiftUI

struct GoodsSellSheet: View {
    @State private var model: GoodsSellModel
    /// What the step shows is this tall: an iPad's card is as tall. The first step's usual height until it is measured.
    @State private var height: CGFloat = 380
    let onClose: @MainActor () -> Void
    let onOpenItem: @MainActor (String) -> Void

    init(homeId: String?, onClose: @escaping @MainActor () -> Void, onOpenItem: @escaping @MainActor (String) -> Void) {
        _model = State(initialValue: GoodsSellModel(homeId: homeId))
        self.onClose = onClose
        self.onOpenItem = onOpenItem
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    switch model.step {
                    case .photos: photosStep
                    case .details: detailsStep
                    case let .done(id): done(id)
                    }
                    if let problem = model.problem {
                        DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                            .accessibilityIdentifier("goods.sell.problem")
                    }
                }
                .padding(Spacing.s4)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle("Sell, lend or give away")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Close", action: onClose)
                        .disabled(model.isPublishing)
                        .accessibilityIdentifier("goods.sell.close")
                }
            }
        }
        .quoteCardHeight(height)
        // Page-wide on an iPad and only as tall as the step. Phones keep their sheet.
        .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
        // While it is being put up it stays, on a phone too: only it says when that failed. Reading the photos can be left.
        .keepsTypedWords(model.isWorking || holdsUnlisted, isBusy: model.isPublishing)
        .accessibilityIdentifier("goods.sell")
        .closesOnEscape(enabled: !model.isWorking && !holdsUnlisted, perform: onClose)
        .task { await model.loadOptions() }
    }

    /// Photos or words of a thing that isn't up yet.
    private var holdsUnlisted: Bool {
        if case .done = model.step { return false }
        return !model.photos.photos.isEmpty || !model.title.isEmpty || !model.details.isEmpty
    }

    private var modePicker: some View {
        Picker("What to do with it", selection: $model.mode) {
            ForEach(model.modes) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        .accessibilityIdentifier("goods.sell.mode")
    }

    /// The photos; on a big screen with what happens after them, beside them on a wide card.
    private var photosStep: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                modePicker
                DispatchPanel(identifier: "goods.sell.photos") {
                    DispatchHeading(text: "Snap 1 to 3 photos")
                    DispatchPhotoTrayView(tray: model.photos, label: "Add photos")
                    DispatchNote(text: "Pantopus drafts the rest. Photos lose their location before anyone sees them.", icon: .lock)
                }
                PrimaryButton(
                    title: "Draft it",
                    isLoading: model.isWorking,
                    isEnabled: !model.photos.fileIds.isEmpty && !model.photos.isSending
                ) {
                    await model.draftFromPhotos()
                }
                .accessibilityIdentifier("goods.sell.draft")
                GhostButton(title: "Write it myself") { model.writeItMyself() }
                    .accessibilityIdentifier("goods.sell.write")
            }
            .placeColumn(.leading, order: 0)
            if WideLayout.isBigScreen {
                GoodsSellNext(mode: model.mode)
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
            }
        }
    }

    /// On a wide card what it is stands beside its price, its pickup and the button.
    private var detailsStep: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            modePicker
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity)
            WideColumns {
                itemPanel
                    .placeColumn(.leading, order: 0)
                pricePanel
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                pickupPanel
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 2, trimsTop: Spacing.s4)
                PrimaryButton(title: "Put it up", isLoading: model.isWorking, isEnabled: model.canPublish) { await model.publish() }
                    .accessibilityIdentifier("goods.sell.publish")
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 3)
                DispatchNote(
                    text: "It isn't listed anywhere. People near you who ask for something like it are matched privately; your street "
                        + "shows only to the person you pick, around pickup.",
                    icon: .lock
                )
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 4)
            }
        }
    }

    private var itemPanel: some View {
        DispatchPanel(identifier: "goods.sell.details") {
            // In view on a big screen while it is described.
            if WideLayout.isBigScreen { GoodsSellPhotos(photos: model.photos.photos) }
            TextField("What is it?", text: $model.title)
                .textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("goods.sell.title")
            TextField("A few words about it (optional)", text: $model.details, axis: .vertical)
                .lineLimit(2...5)
                .textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("goods.sell.description")
            if let categories = model.options?.categories, !categories.isEmpty {
                // What it is decides who it is matched to.
                Picker("Kind of thing", selection: $model.category) {
                    Text("Pick a kind").tag(String?.none)
                    ForEach(categories) { Text($0.label).tag(Optional($0.key)) }
                }
                .accessibilityIdentifier("goods.sell.category")
            }
            if let conditions = model.options?.conditions, !conditions.isEmpty {
                Picker("Condition", selection: $model.condition) {
                    Text("Pick one").tag(String?.none)
                    ForEach(conditions) { Text($0.label).tag(Optional($0.key)) }
                }
                .accessibilityIdentifier("goods.sell.condition")
            }
            if let comps = model.compsText { DispatchNote(text: comps, icon: .trendingUp) }
        }
    }

    @ViewBuilder private var pricePanel: some View {
        switch model.mode {
        case .sale:
            DispatchPanel(identifier: "goods.sell.price") {
                money("Price", $model.askText, id: "goods.sell.ask")
                money("Turn away offers under (optional)", $model.floorText, id: "goods.sell.floor")
                DispatchNote(
                    text: "Lower offers are turned away kindly; you never see them. Only you know this number.",
                    icon: .shieldCheck
                )
            }
        case .rent:
            DispatchPanel(identifier: "goods.sell.rent") {
                money("Per day", $model.dayText, id: "goods.sell.day")
                money("Refundable deposit", $model.depositText, id: "goods.sell.deposit")
                Stepper("Up to \(model.maxDays) days", value: $model.maxDays, in: 1...5)
                DispatchNote(
                    text: "Before and after photos are taken at pickup and return. The deposit comes back when you confirm it's fine.",
                    icon: .camera
                )
            }
        case .borrow:
            DispatchPanel(identifier: "goods.sell.borrow") {
                Stepper("Lend for up to \(model.maxDays) days", value: $model.maxDays, in: 1...5)
            }
        case .free:
            EmptyView()
        }
    }

    private var pickupPanel: some View {
        DispatchPanel(identifier: "goods.sell.pickup") {
            DispatchHeading(text: "Porch pickup, 9 AM to 5 PM on")
            HStack(spacing: 6) {
                ForEach(1...7, id: \.self) { day in
                    let on = model.pickupDays.contains(day)
                    Button {
                        if on { model.pickupDays.remove(day) } else { model.pickupDays.insert(day) }
                    } label: {
                        // All of its circle on a big screen.
                        Text(Self.dayLetter(day)).hitAreaOnBigScreens(horizontal: 16, vertical: 14)
                    }
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                    .frame(width: 38, height: 38)
                    .background(on ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken, in: Circle())
                    .pointerLift(cornerRadius: Radii.pill)
                    .buttonStyle(.plain)
                    .accessibilityLabel(Calendar.current.weekdaySymbols[day % 7])
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityIdentifier("goods.sell.day.\(day)")
                }
            }
            // A rental or a loan is collected by the person who will use it (2C.14 rule 6).
            if model.mode == .sale || model.mode == .free {
                Toggle("A verified helper may collect it for them", isOn: $model.allowRunner)
                    .scaledFont(14)
                    .tint(Theme.Color.primary600)
                    .accessibilityIdentifier("goods.sell.runner")
            }
        }
    }

    private func money(_ label: String, _ text: Binding<String>, id: String) -> some View {
        HStack {
            Text(label).scaledFont(14.5)
            Spacer(minLength: Spacing.s2)
            Text("$").foregroundStyle(Theme.Color.appTextSecondary)
            TextField("0", text: text)
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
                .frame(width: 90)
                .textFieldStyle(.roundedBorder)
                .accessibilityIdentifier(id)
        }
    }

    /// It is up; on a big screen with the item as it went up.
    private func done(_ id: String) -> some View {
        WideColumns {
            donePanel(id)
                .placeColumn(.leading, order: 0)
            if WideLayout.isBigScreen {
                GoodsSellUpPanel(model: model)
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
            }
        }
    }

    private func donePanel(_ id: String) -> some View {
        DispatchPanel(identifier: "goods.sell.done") {
            HStack(spacing: Spacing.s3) {
                Icon(.checkCircle, size: 22, strokeWidth: 2.2, color: Theme.Color.success)
                Text("It's up").scaledFont(17, weight: .semibold).foregroundStyle(Theme.Color.appText)
            }
            Text("You'll hear when someone makes an offer. Approving one is a single tap.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            GhostButton(title: "See it") { onOpenItem(id) }
                .accessibilityIdentifier("goods.sell.open")
        }
    }

    /// Monday first: M T W T F S S.
    private static func dayLetter(_ day: Int) -> String {
        let symbols = Calendar.current.veryShortWeekdaySymbols
        return symbols[day % 7]
    }
}

/// What happens after the photos, for what is picked over them: selling, renting out, lending or giving away.
private struct GoodsSellNext: View {
    let mode: GoodsSellModel.Mode
    @ScaledMetric private var badge: CGFloat = 26

    private struct Step: Identifiable {
        let id: Int
        let title: String
        let line: String
    }

    private var steps: [Step] {
        [
            Step(
                id: 1,
                title: "Pantopus drafts it",
                line: "What it is and a few words about it, from your photos. Change anything you like."
            ),
            Step(id: 2, title: decision.title, line: decision.line),
            Step(
                id: 3,
                title: mode == .sale ? "You hear when someone makes an offer" : "You hear when someone wants it",
                line: "It isn't listed anywhere: people near you who ask for something like it are matched privately. Saying yes "
                    + "is one tap, and only \(whoSeesYourStreet) sees your street, around pickup."
            )
        ]
    }

    /// Something sold or given away may be collected by a helper, where its owner says so.
    private var whoSeesYourStreet: String {
        mode == .sale || mode == .free ? "the person you pick, or a helper you allow," : "the person you pick"
    }

    /// What is theirs to decide.
    private var decision: (title: String, line: String) {
        switch mode {
        case .sale: ("You set the price", "And the days for pickup. Offers under a price you pick can be turned away for you.")
        case .rent: ("You set the price for a day", "With a deposit if you want one, back when it returns fine, and the days for pickup.")
        case .borrow: ("You say for how long", "Up to five days at a time, and the days for pickup.")
        case .free: ("You pick the days", "When it can be picked up from your porch.")
        }
    }

    var body: some View {
        DispatchPanel(identifier: "goods.sell.next") {
            DispatchHeading(text: "What happens next")
            ForEach(steps) { step in
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Text("\(step.id)")
                        .scaledFont(13, weight: .bold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(width: badge, height: badge)
                        .background(Theme.Color.primary50, in: Circle())
                    VStack(alignment: .leading, spacing: 2) {
                        Text(step.title)
                            .scaledFont(14.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Text(step.line)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// The photos picked for an item: one large, more of them side by side.
private struct GoodsSellPhotos: View {
    let photos: [DispatchPhotoTray.Photo]

    var body: some View {
        if !photos.isEmpty {
            HStack(spacing: Spacing.s2) {
                ForEach(photos) { photo in
                    Color.clear
                        .aspectRatio(photos.count == 1 ? 4 / 3 : 1, contentMode: .fit)
                        .overlay { Image(uiImage: photo.preview).resizable().scaledToFill() }
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                }
            }
            .frame(maxWidth: photos.count == 1 ? 320 : 480)
            .frame(maxWidth: .infinity, alignment: .leading)
            // What fills past a tile isn't there to tap: it would cover what stands over it.
            .allowsHitTesting(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(photos.count == 1 ? "1 photo" : "\(photos.count) photos")
        }
    }
}

/// The item as it was put up: its photos, what it is and what it goes for.
private struct GoodsSellUpPanel: View {
    let model: GoodsSellModel

    var body: some View {
        DispatchPanel(identifier: "goods.sell.up") {
            GoodsSellPhotos(photos: model.photos.photos)
            Text(model.title)
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            switch model.mode {
            case .sale: price("Price", model.askText)
            case .rent: price("Per day", model.dayText)
            case .borrow: QuoteAmountRow(label: "To borrow", text: "up to \(model.maxDays) days")
            case .free: QuoteAmountRow(label: "Free", text: "$0")
            }
        }
    }

    @ViewBuilder
    private func price(_ label: String, _ typed: String) -> some View {
        if let cents = BusinessMoneyFormat.cents(fromDollars: typed) {
            QuoteAmountRow(label: label, text: BusinessMoneyFormat.money(cents), isTotal: true)
        }
    }
}
