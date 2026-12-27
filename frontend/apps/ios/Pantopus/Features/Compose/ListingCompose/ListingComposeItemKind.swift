//
//  ListingComposeItemKind.swift
//  Pantopus
//
//  "Kind of item" in the listing wizard: what a listing of Goods, Free or Wanted
//  is filed under, and what an offer of food has to say about itself. The manual
//  step draws its boxes here; the snap review draws the same choices in its own
//  style (`SuggestionsBanner.swift`).
//

import SwiftUI

extension ListingComposeWizardViewModel {
    /// Goods, Free and Wanted ask what kind of item it is.
    var asksItemKind: Bool {
        form.category?.itemKinds.isEmpty == false
    }

    /// The kind picked, suggested from the photos, or stored with the listing being edited.
    var itemKind: ListingCategory? {
        form.backendCategory.flatMap(ListingCategory.init(rawValue:))
    }

    /// What the box offers. A listing made on the website can hold a kind its category doesn't offer here: it stays.
    var itemKindChoices: [ListingCategory] {
        let offered = form.category?.itemKinds ?? []
        return ListingCategory.allCases.filter { offered.contains($0) || $0 == itemKind }
    }

    /// The server refuses an offer of food without its ingredients and a best-by date. Someone looking for food
    /// gives neither.
    var needsFoodDetails: Bool {
        asksItemKind && itemKind == .foodBakedGoods && form.category?.isWanted == false
    }

    var foodDetailsSatisfied: Bool {
        !needsFoodDetails || (!ingredientList.isEmpty && ingredientsProblem == nil && form.bestByDay != nil)
    }

    var ingredientList: [String] {
        form.ingredients
            .components(separatedBy: CharacterSet(charactersIn: ",\n"))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    /// What the server would refuse the ingredients for.
    var ingredientsProblem: String? {
        if ingredientList.count > ListingComposeFormState.maxIngredients {
            return "List at most \(ListingComposeFormState.maxIngredients) ingredients."
        }
        if ingredientList.contains(where: { $0.count > ListingComposeFormState.ingredientMaxLength }) {
            return "Keep each ingredient under \(ListingComposeFormState.ingredientMaxLength) characters."
        }
        return nil
    }

    /// The backend `category` to send: the kind of item, or what the category stands for when none was picked. A photo
    /// draft can call a rental food; no box shows that, and the server would ask for its ingredients.
    func submittedCategory(for category: ListingComposeCategory) -> String {
        if !asksItemKind, itemKind == .foodBakedGoods { return category.fallbackBackendCategory }
        return form.backendCategory ?? category.fallbackBackendCategory
    }
}

// MARK: - The manual step

/// Under the category picked: the kind of item, then the food details when it is food.
struct ListingComposeItemKindFields: View {
    @Bindable var viewModel: ListingComposeWizardViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ListingComposeItemKindMenu(viewModel: viewModel, identifier: "listingCompose_itemKind") {
                ChoiceBox(value: viewModel.itemKind?.label, placeholder: "Choose one", trailingIcon: .chevronDown)
            }
            .fieldLabel("Kind of item")
            if viewModel.needsFoodDetails {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    PantopusTextField(
                        "Ingredients",
                        text: Binding(get: { viewModel.form.ingredients }, set: { viewModel.setIngredients($0) }),
                        placeholder: "Flour, butter, eggs",
                        state: ingredientsState,
                        isRequired: true,
                        identifier: "listingCompose_ingredients",
                        axis: .vertical
                    )
                    Text("Separate them with commas.")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                ListingComposeBestByButton(viewModel: viewModel, identifier: "listingCompose_bestBy") {
                    ChoiceBox(
                        value: ListingBestByDay.label(viewModel.form.bestByDay),
                        placeholder: "Choose a date",
                        leadingIcon: .calendar
                    )
                }
                .fieldLabel("Best by", isRequired: true)
            }
        }
        .padding(.vertical, Spacing.s1)
    }

    private var ingredientsState: PantopusFieldState {
        if let problem = viewModel.ingredientsProblem { return .error(problem) }
        return viewModel.ingredientList.isEmpty ? .default : .valid
    }
}

/// A box that opens a choice, drawn as the step's text fields are.
private struct ChoiceBox: View {
    let value: String?
    let placeholder: String
    var leadingIcon: PantopusIcon?
    var trailingIcon: PantopusIcon?

    var body: some View {
        HStack(spacing: Spacing.s2) {
            if let leadingIcon {
                Icon(leadingIcon, size: 16, color: Theme.Color.appTextSecondary)
            }
            Text(value ?? placeholder)
                .font(Theme.Font.body)
                .foregroundStyle(value == nil ? Theme.Color.appTextMuted : Theme.Color.appText)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let trailingIcon {
                Icon(trailingIcon, size: 16, color: Theme.Color.appTextSecondary)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .frame(minHeight: 44)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .contentShape(Rectangle())
    }
}

private extension View {
    /// The label over a box, as `PantopusTextField` draws its own. VoiceOver reads it from the box.
    func fieldLabel(_ label: String, isRequired: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(spacing: 2) {
                Text(label)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if isRequired {
                    Text("*")
                        .foregroundStyle(Theme.Color.error)
                }
            }
            .scaledFont(12)
            .accessibilityHidden(true)
            self
        }
    }
}

// MARK: - Shared with the snap review

/// The kinds in a menu. Each step draws its own box as `label`.
struct ListingComposeItemKindMenu<Label: View>: View {
    @Bindable var viewModel: ListingComposeWizardViewModel
    let identifier: String
    @ViewBuilder let label: () -> Label

    private var picked: Binding<ListingCategory?> {
        Binding(
            get: { viewModel.itemKind },
            set: { if let kind = $0 { viewModel.setItemKind(kind) } }
        )
    }

    var body: some View {
        Menu {
            Picker("Kind of item", selection: picked) {
                ForEach(viewModel.itemKindChoices, id: \.self) { kind in
                    Text(kind.label)
                        .tag(Optional(kind))
                        .accessibilityIdentifier("\(identifier)_\(kind.rawValue)")
                }
            }
            .pickerStyle(.inline)
        } label: {
            label()
        }
        .accessibilityLabel("Kind of item")
        .accessibilityValue(viewModel.itemKind?.label ?? "Not chosen")
        .accessibilityIdentifier(identifier)
    }
}

/// Opens the best-by calendar. Each step draws its own box as `label`.
struct ListingComposeBestByButton<Label: View>: View {
    @Bindable var viewModel: ListingComposeWizardViewModel
    let identifier: String
    @ViewBuilder let label: () -> Label
    @State private var isPicking = false

    var body: some View {
        Button {
            isPicking = true
        } label: {
            label()
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Best by, required")
        .accessibilityValue(ListingBestByDay.label(viewModel.form.bestByDay) ?? "Not chosen")
        .accessibilityIdentifier(identifier)
        .sheet(isPresented: $isPicking) {
            BestBySheet(day: viewModel.form.bestByDay) { day in
                viewModel.setBestByDay(day)
                isPicking = false
            }
        }
    }
}

/// The calendar, from today on: nobody offers food that is past its day.
private struct BestBySheet: View {
    let onDone: (String) -> Void
    @State private var date: Date
    private let today = Calendar.current.startOfDay(for: Date())

    init(day: String?, onDone: @escaping (String) -> Void) {
        self.onDone = onDone
        _date = State(initialValue: max(ListingBestByDay.date(from: day) ?? Date(), Calendar.current.startOfDay(for: Date())))
    }

    var body: some View {
        VStack(spacing: Spacing.s4) {
            Text("Best by")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .padding(.top, Spacing.s4)
            DatePicker("Best by", selection: $date, in: today..., displayedComponents: .date)
                .datePickerStyle(.graphical)
                .tint(Theme.Color.primary600)
                .labelsHidden()
                .padding(.horizontal, Spacing.s4)
                .accessibilityIdentifier("listingCompose_bestByCalendar")
            PrimaryButton(title: "Done") {
                await MainActor.run { onDone(ListingBestByDay.day(from: date)) }
            }
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("listingCompose_bestByDone")
            Spacer(minLength: 0)
        }
        .background(Theme.Color.appBg)
        // The calendar, title and Done don't fit the medium detent. On an iPad, a card fitted to them.
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
    }
}
