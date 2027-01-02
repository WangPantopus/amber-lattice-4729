//
//  ListingComposeFormSteps.swift
//  Pantopus
//
//  Form-entry step components for the Snap & Sell listing wizard.
//

import SwiftUI

struct ListingComposeTitleCategoryStep: View {
    @Bindable var viewModel: ListingComposeWizardViewModel

    var body: some View {
        HeadlineBlock("Name it & pick a category").id("listing.at.category")
        SubcopyBlock("Keep the title short and specific — buyers scan in a glance.")
        FormFieldsBlock {
            PantopusTextField(
                "Title",
                text: titleBinding,
                placeholder: "Moving boxes — bundle of 18",
                state: titleFieldState,
                identifier: "listingCompose_title"
            )
            TitleCountLabel(length: viewModel.trimmedTitle.count)
        }
        Text("Category")
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
        ListingOptions {
            ForEach(ListingComposeCategory.allCases, id: \.self) { category in
                ListingOptionRow(
                    label: category.label,
                    subtitle: category.subtitle,
                    isSelected: viewModel.form.category == category,
                    identifier: "listingCompose_category_\(category.rawValue)"
                ) {
                    viewModel.setCategory(category)
                }
                if viewModel.form.category == category, viewModel.asksItemKind {
                    ListingComposeItemKindFields(viewModel: viewModel)
                }
            }
        }
    }

    private var titleBinding: Binding<String> {
        Binding(
            get: { viewModel.form.title },
            set: { viewModel.setTitle($0) }
        )
    }

    private var titleFieldState: PantopusFieldState {
        let length = viewModel.trimmedTitle.count
        if length == 0 { return .default }
        if length < ListingComposeFormState.titleMinLength {
            return .error("Title must be at least \(ListingComposeFormState.titleMinLength) characters.")
        }
        if length > ListingComposeFormState.titleMaxLength {
            return .error("Title must be at most \(ListingComposeFormState.titleMaxLength) characters.")
        }
        return .valid
    }
}

private struct TitleCountLabel: View {
    let length: Int

    var body: some View {
        Text("\(length)/\(ListingComposeFormState.titleMaxLength)")
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

struct ListingComposeConditionDescriptionStep: View {
    @Bindable var viewModel: ListingComposeWizardViewModel

    var body: some View {
        HeadlineBlock("Condition & details")
        SubcopyBlock("Buyers want to know what they're getting before they message you.")
        if let category = viewModel.form.category, category.requiresCondition {
            Text("Condition")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
            ListingOptions {
                ForEach(ListingComposeCondition.allCases, id: \.self) { condition in
                    ListingOptionRow(
                        label: condition.label,
                        subtitle: condition.subtitle,
                        isSelected: viewModel.form.condition == condition,
                        identifier: "listingCompose_condition_\(condition.rawValue)"
                    ) {
                        viewModel.setCondition(condition)
                    }
                }
            }
        }
        Text("Description")
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
        VStack(alignment: .leading, spacing: Spacing.s1) {
            TextEditor(text: bodyBinding)
                .frame(minHeight: 128)
                .padding(Spacing.s2)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(descriptionBorderColor, lineWidth: 1)
                )
                .accessibilityIdentifier("listingCompose_description")
            DescriptionCountLabel(length: viewModel.trimmedDescription.count, most: viewModel.descriptionMost)
        }
        if viewModel.asksAudience { WhoCanSee(viewModel: viewModel).id("listing.at.audience") }
        if viewModel.asksItem { ListingFactFields(model: viewModel.item) }
    }

    private var bodyBinding: Binding<String> {
        Binding(
            get: { viewModel.form.bodyText },
            set: { viewModel.setBody($0) }
        )
    }

    private var descriptionBorderColor: Color {
        let length = viewModel.trimmedDescription.count
        if length == 0 { return Theme.Color.appBorder }
        if length < ListingComposeFormState.descriptionMinLength { return Theme.Color.error }
        if length > viewModel.descriptionMost { return Theme.Color.error }
        return Theme.Color.appBorder
    }
}

private struct DescriptionCountLabel: View {
    let length: Int
    let most: Int

    var body: some View {
        let bounds = "\(length)/\(most)"
        let needsMore = length > 0 && length < ListingComposeFormState.descriptionMinLength
        HStack {
            if needsMore {
                Text("At least \(ListingComposeFormState.descriptionMinLength) characters")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
            }
            Spacer()
            Text(bounds)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}

struct ListingComposePriceStep: View {
    @Bindable var viewModel: ListingComposeWizardViewModel

    var body: some View {
        if viewModel.asksBudget {
            HeadlineBlock("Budget & fulfillment")
            SubcopyBlock("Say the most you\u{2019}d pay, if you like, and how you\u{2019}d like to get it.")
            FormFieldsBlock {
                PantopusTextField(
                    "Max budget (optional)",
                    text: amountBinding,
                    placeholder: "0.00",
                    state: viewModel.isPriceValid ? .default : .error("Enter an amount, or leave it empty."),
                    keyboardType: .decimalPad,
                    identifier: "listingCompose_budget"
                )
            }
            .id("listing.at.price")
        } else {
            HeadlineBlock("Pricing & fulfillment")
            SubcopyBlock("Choose how to price it and how the buyer will receive it.")
            pricing
        }
        if viewModel.isPrivate {
            PrivateTermsFields(viewModel: viewModel)
        } else if viewModel.asksItem {
            ListingHandoffFields(model: viewModel.item)
        } else {
            fulfillment
        }
    }

    @ViewBuilder private var pricing: some View {
        Text("Pricing")
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
        ListingOptions {
            ForEach(viewModel.priceKinds, id: \.self) { kind in
                ListingOptionRow(
                    label: kind.label,
                    subtitle: kind.subtitle,
                    isSelected: viewModel.form.priceKind == kind,
                    identifier: "listingCompose_priceKind_\(kind.rawValue)"
                ) {
                    viewModel.setPriceKind(kind)
                }
            }
        }
        if viewModel.form.priceKind == .fixed || viewModel.form.priceKind == .negotiable {
            FormFieldsBlock {
                PantopusTextField(
                    "Amount (USD)",
                    text: amountBinding,
                    placeholder: "0.00",
                    state: amountFieldState,
                    keyboardType: .decimalPad,
                    identifier: "listingCompose_priceAmount"
                )
                ListingPriceSum(viewModel: viewModel)
            }
            .id("listing.at.price")
        }
        if viewModel.asksTrades { trades }
    }

    @ViewBuilder private var trades: some View {
        Toggle(isOn: Binding(get: { viewModel.form.openToTrades }, set: { viewModel.setOpenToTrades($0) })) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Open to trades")
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appText)
                Text("People can offer you something of theirs instead of money. You always choose.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(Theme.Color.primarySolid)
        .accessibilityIdentifier("listingCompose_openToTrades")
        if viewModel.form.openToTrades {
            Text("What would you like? (optional)")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            TextEditor(text: tradeWishBinding)
                .frame(minHeight: 72)
                .padding(Spacing.s2)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .accessibilityLabel("What would you like? (optional)")
                .accessibilityIdentifier("listingCompose_tradePreferences")
        }
    }

    private var tradeWishBinding: Binding<String> {
        Binding(
            get: { viewModel.form.tradePreferences },
            set: { viewModel.setTradeWish($0) }
        )
    }

    @ViewBuilder private var fulfillment: some View {
        Text("Fulfillment")
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
        ListingOptions {
            ForEach(ListingComposeFulfillment.allCases, id: \.self) { kind in
                ListingOptionRow(
                    label: kind.label,
                    subtitle: kind.subtitle,
                    isSelected: viewModel.form.fulfillment == kind,
                    identifier: "listingCompose_fulfillment_\(kind.rawValue)"
                ) {
                    viewModel.setFulfillment(kind)
                }
            }
        }
    }

    private var amountBinding: Binding<String> {
        Binding(
            get: { viewModel.form.priceAmount },
            set: { viewModel.setPriceAmount($0) }
        )
    }

    private var amountFieldState: PantopusFieldState {
        if viewModel.form.priceAmount.isEmpty { return .default }
        guard let value = viewModel.parsedPrice, value > 0 else {
            return .error("Enter an amount greater than zero.")
        }
        return .valid
    }
}

struct ListingComposeLocationStep: View {
    @Bindable var viewModel: ListingComposeWizardViewModel

    var body: some View {
        HeadlineBlock("Where will the handoff happen?")
        SubcopyBlock(
            viewModel.asksItem
                ? "Your exact address isn\u{2019}t shown. You share it yourself, after you say yes."
                : "Your exact address is only shared with the buyer after both sides commit."
        )
        ListingOptions {
            ForEach(ListingComposeLocationKind.allCases, id: \.self) { kind in
                ListingOptionRow(
                    label: kind.label,
                    subtitle: viewModel.placeWords(kind, saysWhoShares: !viewModel.asksItem),
                    isSelected: viewModel.form.locationKind == kind,
                    identifier: "listingCompose_locationKind_\(kind.rawValue)"
                ) {
                    viewModel.setLocationKind(kind)
                }
            }
        }
        if viewModel.form.locationKind == .meetPoint {
            FormFieldsBlock {
                ListingMeetPointField(viewModel: viewModel, identifier: "listingCompose_locationLabel")
            }
        }
        ListingPinChoice(viewModel: viewModel)
    }
}
