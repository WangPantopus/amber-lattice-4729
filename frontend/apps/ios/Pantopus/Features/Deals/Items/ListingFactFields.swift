//
//  ListingFactFields.swift
//  Pantopus
//
//  "About this item" on the listing form (`docs/product/deal-agent/12-eight-screens.html`, 28A). A suggestion stands under its
//  question and is never chosen for anyone. What everyone will see comes after the tap, with "Take it back" beside it.
//

import SwiftUI

struct ListingFactFields: View {
    @Bindable var model: ListingItemModel

    var body: some View {
        if model.hasList {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                DealOverline(text: "About this item")
                kind
                if let note = model.list?.note { DealNote(text: note) }
                if !model.facts.isEmpty {
                    PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                        ForEach(Array(model.facts.enumerated()), id: \.element.id) { index, fact in
                            if index > 0 { PlaceRowDivider() }
                            ListingFactRow(model: model, fact: fact).id("item.at.\(fact.key)")
                        }
                    }
                }
                DealNote(text: "Leave out what you don\u{2019}t know. Buyers can ask, and you\u{2019}ll get each question once.")
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("listingItem.facts")
        } else if model.isUnread {
            DealNote(text: "What buyers can check about it couldn\u{2019}t be loaded.").accessibilityIdentifier("listingItem.unread")
        }
    }

    private var kind: some View {
        Menu {
            Picker("What is it?", selection: Binding(get: { model.kind ?? "" }, set: { model.choose(kind: $0) })) {
                ForEach(model.list?.kinds ?? []) { Text($0.label).tag($0.kind) }
            }
        } label: {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealRow(label: "What is it?", value: model.kindLabel ?? "Choose", opens: true)
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("What is it?")
        .accessibilityValue(model.kindLabel ?? "Choose")
        .accessibilityIdentifier("listingItem.kind")
    }
}

private struct ListingFactRow: View {
    @Bindable var model: ListingItemModel
    let fact: ItemFactList.Fact
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(fact.question)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            switch fact.type {
            case "yes_no": choice
            case "count": count
            default: size
            }
            if let problem = model.problems[fact.key] {
                Text(problem)
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            } else if model.isAnswered(fact) {
                if let sees = willSee { answered(sees) }
            } else {
                suggestion
            }
        }
        .padding(.vertical, Spacing.s3)
    }

    private var choice: some View {
        DealSegments(
            choices: (fact.choices ?? []).map(\.value),
            chosen: Binding(get: { model.draft.choices[fact.key] ?? "" }, set: { model.draft.choices[fact.key] = $0 }),
            identifier: "listingItem.fact.\(fact.key)",
            about: fact.question
        ) { $0 == "yes" ? "Yes" : $0 == "no" ? "No" : $0.capitalized }
    }

    private var count: some View {
        ListingNumberField(
            label: fact.label,
            text: typed(fact.key),
            wholeOnly: true,
            about: fact.question,
            identifier: "listingItem.fact.\(fact.key)"
        )
    }

    private var size: some View {
        // Three short numbers share a row on a phone, too (drawing 28A).
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2)) : AnyLayout(HStackLayout(spacing: Spacing.s2))
        return layout {
            ForEach(ListingItemModel.Side.allCases, id: \.self) { side in
                ListingNumberField(
                    label: side.label,
                    text: typed("\(fact.key).\(side.rawValue)"),
                    about: "\(side.label), in inches",
                    identifier: "listingItem.fact.\(fact.key).\(side.rawValue)"
                )
            }
        }
    }

    private func typed(_ key: String) -> Binding<String> {
        Binding(get: { model.draft.typed[key] ?? "" }, set: { model.draft.typed[key] = $0 })
    }

    /// "Anyone who can see this listing will see that the legs come off."
    private var willSee: String? {
        model.draft.choices[fact.key].flatMap { fact.willSee?[$0] }
    }

    private func answered(_ sees: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(sees)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            words("Take it back", hint: fact.question, identifier: "listingItem.fact.\(fact.key).takeBack") { model.takeBack(fact) }
        }
    }

    /// "Suggested: yes"; a number can be taken over with a tap.
    @ViewBuilder private var suggestion: some View {
        switch model.suggested(for: fact) {
        case let .choice(value)?:
            Text("Suggested: \(value)")
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .accessibilityIdentifier("listingItem.fact.\(fact.key).suggested")
        case let .count(number)?:
            words("Suggested: \(number) \u{00B7} Use it", hint: fact.question, identifier: "listingItem.fact.\(fact.key).suggested") {
                Keyboard.close()
                model.use(.count(number), for: fact)
            }
        case let .size(size)?:
            let sides = [size.wide, size.deep, size.tall].map(ListingItemModel.typed).joined(separator: " \u{00D7} ")
            words("Suggested: \(sides) in \u{00B7} Use it", hint: fact.question, identifier: "listingItem.fact.\(fact.key).suggested") {
                Keyboard.close()
                model.use(.size(size), for: fact)
            }
        default: EmptyView()
        }
    }

    private func words(_ text: String, hint: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(text)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minHeight: 40)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityHint(hint)
        .accessibilityIdentifier(identifier)
    }
}

/// A number in a box of its own, with its name in it.
struct ListingNumberField: View {
    let label: String
    @Binding var text: String
    var wholeOnly = false
    /// How it is read out.
    let about: String
    let identifier: String
    @FocusState private var isTyping: Bool

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Text(label)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            TextField("", text: $text)
                .keyboardType(wholeOnly ? .numberPad : .decimalPad)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .monospacedDigit()
                .focused($isTyping)
                .onChange(of: text) { _, now in
                    let clean = DealMoney.clean(String(now.prefix(5)), wholeOnly: wholeOnly)
                    if clean != now { text = clean }
                }
                .accessibilityLabel(about)
                .accessibilityIdentifier(identifier)
        }
        .padding(.horizontal, Spacing.s3)
        .frame(maxWidth: .infinity, minHeight: 46)
        .typesInFieldOnTap($isTyping)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(isTyping ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: 1)
        )
    }
}
