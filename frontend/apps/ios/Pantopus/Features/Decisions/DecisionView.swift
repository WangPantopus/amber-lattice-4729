//
//  DecisionView.swift
//  Pantopus
//
//  A decision's content, wherever it stands: a sheet from the bottom on a phone, a page of its own beside Today on the
//  open Duo and the iPad, a card in Ask Pantopus, and a full page at the accessibility text sizes, where what happens if
//  the person does nothing comes before the button, so nobody reaches the button without passing it.
//

import SwiftUI

struct DecisionView: View {
    let decision: Decision
    /// Picked beforehand, where there are choices.
    @Binding var choice: String?
    /// What the person writes, where the decision has a field.
    var text: Binding<String> = .constant("")
    var part = Part.whole
    let onTap: (DecisionTap) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// The Duo half folded on a table reads above the fold and acts below it.
    enum Part {
        case whole, reading, acting
    }

    private var isLargest: Bool {
        typeSize.isAccessibilitySize
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            if part != .acting {
                if let already = decision.already { done(already) }
                if decision.isCentered, !isLargest { centered } else { heading }
                if let words = decision.words { message(words) }
                if let field = decision.field { DecisionField(field: field, text: text, isBusy: decision.isBusy) }
                if let card = decision.card { DecisionCard(card: card) }
                if !decision.facts.isEmpty { facts }
                if let words = decision.small { small(words, isCentered: false).accessibilityIdentifier("decision.small") }
            }
            if part != .reading {
                if !decision.choices.isEmpty { choices }
                if !decision.answers.isEmpty { answers }
                if let note = decision.note { DecisionNote(note: note) }
                if let offer = decision.offer { offerCard(offer) }
                if isLargest { ifNothing }
                if !decision.acts.isEmpty { acts }
                if !isLargest { ifNothing }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("decision.\(decision.id)")
    }

    // MARK: What it is

    private func done(_ words: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(.check, size: 16, strokeWidth: 2.6, color: Theme.Color.success)
                .accessibilityHidden(true)
            Text(words)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
        // Clear of the Close in the corner.
        .padding(.trailing, Spacing.s10)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("decision.already")
    }

    private var heading: some View {
        let layout = decision.isStacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 14))
        return layout {
            if let look = decision.look, !isLargest {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(look.background)
                    .frame(width: 52, height: 52)
                    .overlay(Icon(look.icon, size: 25, strokeWidth: 2, color: look.tint))
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(decision.title)
                    .scaledFont(21, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                    .titlesPanel()
                if let subtitle = decision.subtitle {
                    Text(subtitle)
                        .scaledFont(16)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: decision.look == nil || isLargest ? nil : 52, alignment: .leading)
        }
    }

    private var centered: some View {
        VStack(spacing: Spacing.s1) {
            if let look = decision.look {
                Circle()
                    .fill(look.tint)
                    .frame(width: 58, height: 58)
                    .overlay(Icon(look.icon, size: 28, strokeWidth: 2.8, color: Theme.Color.appSurface))
                    .padding(.bottom, Spacing.s3)
                    .accessibilityHidden(true)
            }
            Text(decision.title)
                .scaledFont(21, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .titlesPanel()
            if let subtitle = decision.subtitle {
                Text(subtitle)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
    }

    /// "Every weekday?", with the amount and the end date in it.
    private func offerCard(_ offer: Decision.Offer) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                if !isLargest {
                    Icon(.sparkles, size: 20, color: Theme.Color.magic)
                        .padding(.top, 2)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(offer.title)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(offer.terms)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            VStack(spacing: Spacing.s1) {
                DecisionButton(act: Decision.Act(id: "offer.yes", title: offer.yes), side: decision.side) { onTap(.offer(true)) }
                DecisionButton(act: Decision.Act(id: "offer.no", title: offer.no, style: .quiet), side: decision.side) {
                    onTap(.offer(false))
                }
            }
        }
        .padding(Spacing.s4)
        .background(Theme.Color.magicBg.opacity(0.4), in: box)
        .overlay(box.strokeBorder(Theme.Color.magic.opacity(0.28), lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("decision.offer")
    }

    private func message(_ words: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let label = decision.wordsLabel {
                Text(label).scaledFont(14, weight: .semibold).foregroundStyle(Theme.Color.appTextSecondary)
            }
            Text(words).scaledFont(16).lineSpacing(3).foregroundStyle(Theme.Color.appText)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s4)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityIdentifier("decision.words")
    }

    // MARK: Facts

    private var facts: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(decision.facts) { fact in
                HStack(alignment: .top, spacing: Spacing.s3) {
                    if !isLargest {
                        Icon(fact.icon, size: 19, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                            .padding(.top, 1)
                            .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(fact.title)
                            .scaledFont(16, weight: isLargest ? .bold : .medium)
                            .foregroundStyle(Theme.Color.appText)
                        if let line = fact.line {
                            Text(line)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    // MARK: Picking

    private var choices: some View {
        VStack(spacing: 10) {
            ForEach(decision.choices) { option in
                let isPicked = choice == option.id
                Button { choice = option.id } label: {
                    HStack(spacing: Spacing.s3) {
                        Circle()
                            .strokeBorder(isPicked ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: isPicked ? 7 : 2)
                            .frame(width: 24, height: 24)
                            .accessibilityHidden(true)
                        DecisionChoiceWords(option: option)
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s3)
                    .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
                    .background(isPicked ? Theme.Color.primary50 : Theme.Color.appSurface, in: box)
                    .overlay(
                        box.strokeBorder(isPicked ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: isPicked ? 2 : 1)
                    )
                    .contentShape(box)
                    .pointerCardHover(cornerRadius: Radii.xl)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isPicked ? .isSelected : [])
                .accessibilityIdentifier("decision.choice.\(option.id)")
            }
        }
    }

    private var answers: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let question = decision.question {
                Text(question)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
            }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(decision.answers) { answer in
                    if answer.id != decision.answers.first?.id { PlaceRowDivider() }
                    Button { onTap(.answer(answer.id)) } label: {
                        HStack(spacing: Spacing.s2) {
                            Text(answer.title)
                                .scaledFont(16, weight: .medium)
                                .foregroundStyle(Theme.Color.appText)
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                                .accessibilityHidden(true)
                        }
                        .padding(.vertical, Spacing.s3)
                        .frame(minHeight: 48)
                        .contentShape(Rectangle())
                        .pointerTextRowHover()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("decision.answer.\(answer.id)")
                }
            }
        }
    }

    // MARK: Buttons

    @ViewBuilder private var acts: some View {
        let quiet = decision.acts.filter { $0.style == .quiet }
        let main = decision.acts.filter { $0.style != .quiet }
        VStack(spacing: Spacing.s2) {
            if decision.pairsMainActs, !isLargest {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 10) { ForEach(main) { button($0) } }
                    VStack(spacing: 10) { ForEach(main) { button($0) } }
                }
            } else {
                VStack(spacing: 10) { ForEach(main) { button($0) } }
            }
            if decision.pairsQuietActs, !isLargest {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 10) { ForEach(quiet) { button($0) } }
                    VStack(spacing: Spacing.s1) { ForEach(quiet) { button($0) } }
                }
            } else {
                VStack(spacing: isLargest || part == .acting ? 10 : Spacing.s1) { ForEach(quiet) { button($0) } }
            }
        }
    }

    private func button(_ act: Decision.Act) -> some View {
        // At the largest sizes the second choice has an edge too, so it reads as a button among large words; and below the
        // Duo's fold, where the buttons stand alone.
        VStack(spacing: Spacing.s1) {
            DecisionButton(act: (isLargest || part == .acting) && act.style == .quiet ? act.outlined : act, side: decision.side) {
                // Its colors say that it rests, so it isn't dimmed as a disabled button is.
                guard !decision.isBusy, act.isEnabled else { return }
                onTap(.act(act.id, choice: choice))
            }
            .accessibilityRespondsToUserInteraction(!decision.isBusy && act.isEnabled)
            .allowsHitTesting(!(decision.isBusy || !act.isEnabled))
            if let note = act.note { small(note).accessibilityIdentifier("decision.actNote") }
        }
    }

    @ViewBuilder private var ifNothing: some View {
        if let words = decision.ifNothing { small(words).accessibilityIdentifier("decision.ifNothing") }
    }

    private func small(_ words: String, isCentered: Bool = true) -> some View {
        Text(words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(isLargest || !isCentered ? .leading : .center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: isLargest || !isCentered ? .leading : .center)
    }

    private var box: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}

/// Where the person writes, under its label.
private struct DecisionField: View {
    let field: Decision.Field
    @Binding var text: String
    let isBusy: Bool
    @FocusState private var isWriting: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(field.label)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityHidden(true)
            TextField("", text: $text, axis: .vertical)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(3...8)
                .focused($isWriting)
                .padding(Spacing.s4)
                .typesInFieldOnTap($isWriting)
                .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .disabled(isBusy)
                .onChange(of: text) { _, now in if now.utf16.count > field.most { text = now.studioCut(field.most) } }
                .accessibilityLabel(field.label)
                .accessibilityIdentifier("decision.field")
        }
        .onAppear { if field.startsWriting { isWriting = true } }
    }
}

private extension Decision.Act {
    var outlined: Decision.Act {
        var act = self
        act.style = .outlined
        return act
    }
}

/// A choice's name, with its price at the end where both fit.
private struct DecisionChoiceWords: View {
    let option: Decision.Choice

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) {
                title.fixedSize()
                Spacer(minLength: Spacing.s2)
                detail.fixedSize()
            }
            VStack(alignment: .leading, spacing: 2) {
                title
                detail
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var title: some View {
        Text(option.title)
            .scaledFont(16, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .multilineTextAlignment(.leading)
    }

    @ViewBuilder private var detail: some View {
        if let words = option.detail {
            Text(words)
                .scaledFont(16, weight: .medium)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}

struct DecisionButton: View {
    let act: Decision.Act
    var side = Decision.Side.person
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                if act.isBusy {
                    ProgressView()
                        .tint(ink)
                        .controlSize(.small)
                } else if let icon = act.icon {
                    Icon(icon, size: 17, strokeWidth: 2.2, color: ink)
                        .accessibilityHidden(true)
                }
                Text(act.title)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(ink)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: act.style == .quiet ? 44 : 52)
            .background(fill, in: shape)
            .overlay(shape.strokeBorder(act.style == .outlined ? Theme.Color.appBorderStrong : Color.clear, lineWidth: 1))
            .contentShape(shape)
            .pointerLift(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("decision.act.\(act.id)")
    }

    private var ink: Color {
        switch act.style {
        case .filled: act.isEnabled ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary
        case .outlined: act.isEnabled ? Theme.Color.appText : Theme.Color.appTextMuted
        case .quiet: act.isEnabled ? Theme.Color.appTextSecondary : Theme.Color.appTextMuted
        }
    }

    private var fill: Color {
        switch act.style {
        case .filled where !act.isEnabled: Theme.Color.appSurfaceSunken
        case .filled: side == .business ? Theme.Color.businessSolid : Theme.Color.primarySolid
        case .outlined: Theme.Color.appSurface
        case .quiet: Color.clear
        }
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}

/// "You're offline, so you can't order right now." or "You don't need to do anything."
struct DecisionNote: View {
    let note: Decision.Note

    var body: some View {
        let warns = note.tone == .warning
        HStack(alignment: .center, spacing: Spacing.s3) {
            if let icon = note.icon {
                Icon(icon, size: 19, strokeWidth: 2.1, color: warns ? Theme.Color.warning : Theme.Color.success)
                    .accessibilityHidden(true)
            }
            Text(note.words)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(warns ? Theme.Color.warning : Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
        .background(warns ? Theme.Color.warningBg : Theme.Color.successBg, in: shape)
        .overlay(shape.strokeBorder(warns ? Theme.Color.warningLight : Theme.Color.successLight, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("decision.note")
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}

/// The picture and the words of a card, as they will be mailed.
struct DecisionCard: View {
    let card: Decision.Card
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s3))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 14))
        layout {
            HolidayCardPictureView(design: card.design, paper: card.paper, thumb: true)
                .frame(width: 94)
                .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                .shadow(color: Theme.Color.appText.opacity(0.12), radius: 5, y: 2)
            Text(card.words)
                .scaledFont(16)
                .lineSpacing(3)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(14)
        .background(Theme.Color.warningBg, in: shape)
        .overlay(shape.strokeBorder(Theme.Color.warningLight, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("decision.card")
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}
