//
//  CatalogImportReview.swift
//  Pantopus
//
//  Everything the import found, on one screen (Wave D): what to keep, each price to correct in place, how customers
//  will get each one, and the button that puts it live. Then what went live, and the one thing still to set up.
//

import SwiftUI

@MainActor
struct CatalogImportReview: View {
    @Bindable var model: CatalogImportModel
    @State private var editing: String?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s4) {
                heading
                ForEach(Array(model.sections.enumerated()), id: \.offset) { _, section in
                    self.section(section.id, name: section.name)
                }
                toggles
            }
            .padding(Spacing.s4)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { note in
            // A price is typed over, not into: a tap left of its digits would put the cursor in front of them.
            guard let field = note.object as? UITextField, field.keyboardType == .decimalPad else { return }
            Task { @MainActor in field.selectAll(nil) }
        }
        .disabled(model.phase == .publishing)
        .safeAreaInset(edge: .bottom, spacing: 0) { publish }
        .sheet(item: Binding(
            get: { editing.map(EditedLine.init) },
            set: { editing = $0?.id }
        )) { edited in
            if let index = model.lines.firstIndex(where: { $0.id == edited.id }) {
                CatalogImportLineEditor(line: $model.lines[index], categories: model.job?.categories ?? [])
            }
        }
        .accessibilityIdentifier("catalogImport.review")
    }

    private struct EditedLine: Identifiable {
        let id: String
    }

    private var heading: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(model.job?.progressMessage ?? "Found \(model.lines.count) items")
                .scaledFont(18, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let failure = model.failure {
                StorefrontNotice(icon: .alertCircle, text: failure.text, tone: .error)
                    .accessibilityIdentifier("catalogImport.failure")
            }
            ForEach(model.job?.warnings ?? [], id: \.self) { StorefrontNotice(icon: .info, text: $0, tone: .warning) }
            if model.lines.contains(where: \.wantsPriceCheck) {
                StorefrontNotice(
                    icon: .eye,
                    text: "These were read from a page or a photo. Check the prices before they go live.",
                    tone: .warning
                )
            }
        }
    }

    // MARK: - A category

    private func section(_ id: String?, name: String) -> some View {
        let lines = model.lines(in: id)
        let allKept = lines.allSatisfy(\.isKept)
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack {
                Text(name)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s2)
                Button(allKept ? "Leave all out" : "Keep all") { model.keep(!allKept, all: lines.map(\.id)) }
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .frame(minHeight: 36)
            }
            VStack(spacing: Spacing.s0) {
                ForEach(lines) { line in
                    if let index = model.lines.firstIndex(where: { $0.id == line.id }) {
                        CatalogImportRow(line: $model.lines[index]) { editing = line.id }
                    }
                    if line.id != lines.last?.id {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, 48)
                    }
                }
            }
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        }
    }

    // MARK: - How it goes live

    private var toggles: some View {
        VStack(spacing: Spacing.s3) {
            if model.count(.order) > 0 {
                toggle(
                    "Take pickup orders now",
                    "People can order ahead from your page: by card once your payouts are set up, or at pickup up to $50.",
                    isOn: $model.takesOrders,
                    identifier: "catalogImport.takesOrders"
                )
            }
            if model.count(.book) > 0 {
                toggle(
                    "Let people book timed services online",
                    "Times come from your business hours.",
                    isOn: $model.takesBookings,
                    identifier: "catalogImport.takesBookings"
                )
            }
        }
    }

    private func toggle(_ title: String, _ sub: String, isOn: Binding<Bool>, identifier: String) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).scaledFont(14.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                Text(sub).scaledFont(12.5).foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .tint(Theme.Color.business)
        .padding(14)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityIdentifier(identifier)
    }

    private var publish: some View {
        let count = model.kept.count
        return VStack(spacing: Spacing.s1) {
            PantopusButton(
                title: count == 1 ? "Publish 1 item" : "Publish \(count) items",
                kind: .business,
                isLoading: model.phase == .publishing,
                isEnabled: model.canPublish
            ) {
                Keyboard.close()
                await model.publish()
            }
            .accessibilityIdentifier("catalogImport.publish")
            if model.phase == .publishing {
                Text("Copying your photos too. This can take half a minute.")
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }
}

// MARK: - A line

@MainActor
struct CatalogImportRow: View {
    @Binding var line: CatalogImportLine
    let onEdit: @MainActor () -> Void
    @FocusState private var typing: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s2))
        layout {
            HStack(spacing: Spacing.s2) {
                Button { line.isKept.toggle() } label: {
                    Icon(
                        line.isKept ? .checkCircle : .circle,
                        size: 20,
                        color: line.isKept ? Theme.Color.business : Theme.Color.appTextMuted
                    )
                    .hitArea(horizontal: 12, vertical: 14)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Keep \(line.name)")
                .accessibilityAddTraits(line.isKept ? .isSelected : [])
                .accessibilityIdentifier("catalogImport.keep.\(line.id)")
                Button { onEdit() } label: { words.contentShape(Rectangle()) }
                    .buttonStyle(.plain)
                    .accessibilityHint("Edits this item")
                    .accessibilityIdentifier("catalogImport.edit.\(line.id)")
            }
            if !typeSize.isAccessibilitySize { Spacer(minLength: Spacing.s0) }
            price
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .opacity(line.isKept ? 1 : 0.5)
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(line.name)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            CatalogImportModePill(mode: line.mode)
            if let more {
                Text(more)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if line.isKept, let problem = line.problem {
                Text(problem)
                    .scaledFont(12, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .multilineTextAlignment(.leading)
    }

    private var more: String? {
        // A spreadsheet's choices come without a name of their own ("Option").
        let names = line.optionNames.map { $0.lowercased() }.filter { !["option", "options"].contains($0) }
        let options = line.optionNames.isEmpty ? nil
            : names.isEmpty ? "Customers pick an option" : "Customers pick: \(names.joined(separator: ", "))"
        let time = Int(line.minutes).map { "\($0) min" }
        let top = line.topCents.map { "up to \(BusinessMoneyFormat.money($0))" }
        let parts = [time, options, top, line.unit.map { "per \($0)" }, line.isUpdate ? "Already in your catalog: this updates it" : nil]
        let said = parts.compactMap { $0 }
        return said.isEmpty ? nil : said.joined(separator: " \u{00B7} ")
    }

    private var price: some View {
        HStack(spacing: 2) {
            Text("$")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
            TextField("No price", text: $line.price)
                .scaledFont(14, weight: .semibold)
                .monospacedDigit()
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
                .focused($typing)
                .accessibilityLabel("Price of \(line.name), in dollars")
                .accessibilityIdentifier("catalogImport.price.\(line.id)")
        }
        .padding(.horizontal, Spacing.s2)
        .frame(width: typeSize.isAccessibilitySize ? nil : 92)
        .frame(minHeight: 40)
        .typesInFieldOnTap($typing)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(border, lineWidth: line.wantsPriceCheck || typing ? 1.5 : 0)
        )
    }

    private var border: Color {
        if typing { return Theme.Color.business }
        return line.wantsPriceCheck ? Theme.Color.warning : Color.clear
    }
}

/// How customers will get an item.
@MainActor
struct CatalogImportModePill: View {
    let mode: CatalogImportLine.Mode

    var body: some View {
        Text(words)
            .scaledFont(11.5, weight: .semibold)
            .foregroundStyle(ink)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .background(fill, in: Capsule())
            .fixedSize()
    }

    private var words: String {
        switch mode {
        case .order: "Order for pickup"
        case .book: "Book online"
        case .quote: "Ask for a quote"
        case .display: "Shown on your page"
        }
    }

    private var ink: Color {
        switch mode {
        case .order: Theme.Color.success
        case .book: Theme.Color.info
        case .quote: Theme.Color.business
        case .display: Theme.Color.appTextSecondary
        }
    }

    private var fill: Color {
        switch mode {
        case .order: Theme.Color.successBg
        case .book: Theme.Color.infoBg
        case .quote: Theme.Color.businessBg
        case .display: Theme.Color.appSurfaceSunken
        }
    }
}

/// The rest of a line: its name, what it is, how long it takes, where it goes.
@MainActor
struct CatalogImportLineEditor: View {
    @Binding var line: CatalogImportLine
    let categories: [CatalogImportCategoryDTO]
    @Environment(\.dismiss) private var dismiss

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 560

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    PantopusTextField("Name", text: $line.name, placeholder: "Country sourdough", identifier: "catalogImport.editor.name")
                    label("What is it?")
                    ChipPicker(
                        options: BusinessCatalogKind.allCases.filter { $0 != .donation || line.kind == .donation }.map {
                            ChipPicker.Option(id: $0.rawValue, label: $0.label, icon: $0.icon)
                        },
                        selection: Binding<String?>(
                            get: { line.kind.rawValue },
                            set: { line.kind = BusinessCatalogKind.from($0) }
                        ),
                        style: .tinted,
                        identifier: "catalogImport.editor.kind"
                    )
                    PantopusTextField(
                        "Price",
                        text: $line.price,
                        placeholder: "9.00",
                        state: CatalogPrice.error(line.price, label: "price").map { .error($0) } ?? .default,
                        keyboardType: .decimalPad,
                        identifier: "catalogImport.editor.price",
                        leadingText: "$"
                    )
                    if [.service, .classSession, .rental].contains(line.kind) {
                        PantopusTextField(
                            "How long it takes (minutes)",
                            text: $line.minutes,
                            placeholder: "60",
                            keyboardType: .numberPad,
                            identifier: "catalogImport.editor.minutes"
                        )
                    }
                    if !categories.isEmpty {
                        label("Category")
                        ChipPicker(
                            options: categories.map { ChipPicker.Option(id: $0.tempId, label: $0.name) },
                            selection: $line.categoryId,
                            style: .tinted,
                            identifier: "catalogImport.editor.category"
                        )
                    }
                    if let detail = line.detail, !detail.isEmpty {
                        Text(detail)
                            .scaledFont(13.5)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Edit item")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("catalogImport.editor.done")
                }
            }
        }
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("catalogImport.editor")
        // The card's height on an iPad (a NavigationStack doesn't pass its content's height up); grows with
        // the text size. Phones ignore it.
        .frame(idealHeight: cardHeight)
        // A short sheet: a card sized to its content on an iPad; phones keep the full-height sheet (the default).
        .presentationDetentsFittingContentOnIPad([.large])
    }

    private func label(_ text: String) -> some View {
        Text(text)
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }
}

// MARK: - Live

@MainActor
struct CatalogImportDone: View {
    enum Fix {
        case place, payouts
    }

    let result: CatalogImportPublishedDTO
    let onDone: @MainActor () -> Void
    let onFix: @MainActor (Fix) -> Void

    private var live: Int {
        result.createdCount + result.updatedCount
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(spacing: Spacing.s2) {
                    Icon(.checkCircle, size: 48, color: Theme.Color.success)
                    Text(result.orderingEnabled ? "Your storefront is live" : "Your catalog is live")
                        .scaledFont(22, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.center)
                        .accessibilityAddTraits(.isHeader)
                    Text(summary)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.s4)
                .accessibilityElement(children: .combine)
                blocked(result.orderingBlocked)
                blocked(result.bookingBlocked)
                if result.orderingEnabled, !result.payoutReady {
                    StorefrontNotice(
                        icon: .creditCard,
                        text: "People pay you at pickup for now. Set up payouts to take cards and Apple Pay too.",
                        tone: .info
                    )
                    GhostButton(title: "Set up payouts") { onFix(.payouts) }
                        .accessibilityIdentifier("catalogImport.payouts")
                }
                PantopusButton(title: "See my catalog", kind: .business) { onDone() }
                    .accessibilityIdentifier("catalogImport.seeCatalog")
            }
            .padding(Spacing.s4)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .accessibilityIdentifier("catalogImport.published")
    }

    private var summary: String {
        var parts = ["\(live) \(live == 1 ? "item" : "items") published"]
        if result.orderableCount > 0 { parts.append("\(result.orderableCount) to order for pickup") }
        if result.bookableCount > 0 { parts.append("\(result.bookableCount) to book online") }
        if result.quoteCount > 0 { parts.append("\(result.quoteCount) to ask a quote for") }
        let published = parts.joined(separator: " \u{00B7} ") + "."
        switch result.skippedCount {
        case 0: return published
        case 1: return published + " 1 already in your catalog was left as it is."
        default: return published + " \(result.skippedCount) already in your catalog were left as they are."
        }
    }

    @ViewBuilder
    private func blocked(_ what: CatalogImportPublishedDTO.Blocked?) -> some View {
        if let what, what.code != "NOTHING_ORDERABLE" {
            StorefrontNotice(icon: .info, text: what.text, tone: .warning)
            if what.fix != nil {
                GhostButton(title: what.fix == "hours" ? "Set your hours" : "Add your address") { onFix(.place) }
                    .accessibilityIdentifier("catalogImport.fix")
            }
        }
    }
}
