import SwiftUI

struct GigTaskInquiry: View {
    let detail: GigDetailViewModel
    let onOpenChat: (@MainActor (InboxConversationDestination) -> Void)?

    var body: some View {
        if let source = InquirySource(detail) {
            InquiryPanel(source: source, detail: detail, onOpenChat: onOpenChat).id(source)
        }
    }
}

private struct InquiryPanel: View {
    @Environment(\.scenePhase) private var phase
    @State private var model: GigTaskInquiryModel
    /// Apart from the businesses, which are read again each time the person comes back: it stays open meanwhile.
    @State private var quotes: GigTaskQuotesModel
    @State private var expanded = false
    private let onOpenChat: (@MainActor (InboxConversationDestination) -> Void)?

    init(source: InquirySource, detail: GigDetailViewModel, onOpenChat: (@MainActor (InboxConversationDestination) -> Void)?) {
        _model = State(initialValue: GigTaskInquiryModel(source: source, detail: detail))
        _quotes = State(initialValue: GigTaskQuotesModel(api: detail.api, session: source.session))
        self.onOpenChat = onOpenChat
    }

    var body: some View {
        @Bindable var model = model
        @Bindable var quotes = quotes
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let choices = model.choices {
                content(choices)
            } else if model.failed {
                Text("Couldn’t check local businesses.").scaledFont(15)
                Button("Try again") { Task { await model.load() } }
                    .frame(minHeight: 44)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(model.choices == nil && !model.failed ? 0 : Spacing.s4)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl))
        .padding(.horizontal, Spacing.s5)
        .task(id: phase) {
            // A question being written stays through a glance at another app. Sending reads the task and the business again.
            guard phase == .active, model.reviewed == nil else { return }
            await model.load()
            await readQuotes()
        }
        .onDisappear { model.hide() }
        .sheet(isPresented: $quotes.isOpen, onDismiss: openConversation) {
            GigTaskQuotesSheet(model: quotes, canOpenChat: onOpenChat != nil)
        }
        .sheet(item: $model.selected, onDismiss: readAfterOffer) { business in
            if model.reviewed == business {
                QuestionEditor(model: model, business: business)
                    .presentationSizingPageOnIPad()
                    .interactiveDismissDisabled(model.busy)
            }
        }
    }

    private func readQuotes() async {
        if let choices = model.choices { await quotes.load(asked: choices.businesses.filter { $0.sentAt != nil }) }
    }

    private func readAfterOffer() {
        guard model.offered else { return }
        Task {
            await model.readAfterOffer()
            await readQuotes()
        }
    }

    private func openConversation() {
        guard let conversation = quotes.conversation else { return }
        quotes.conversation = nil
        onOpenChat?(conversation)
    }

    private func heading(_ choices: GigBusinessChoices) -> String {
        if choices.asking == false { return "Businesses you asked" }
        return expanded ? "Who to ask" : "Local businesses you can ask"
    }

    private func explanation(_ choices: GigBusinessChoices) -> String {
        choices.asking == false
            ? GigTaskInquiryModel.offeredWords
            : "These businesses list \(choices.service.lowercased()). Ask about availability and the full price."
    }

    @ViewBuilder private func content(_ choices: GigBusinessChoices) -> some View {
        HStack {
            Text(heading(choices))
                .scaledFont(17, weight: .semibold).accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s2)
            if choices.businesses.count > 2 {
                Button(expanded ? "Show less" : "See all") { expanded.toggle() }
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.primary700)
                    .frame(minHeight: 44)
            }
        }
        if !model.notice.isEmpty { Text(model.notice).scaledFont(15) }
        if choices.businesses.isEmpty {
            Text("No local business matched this task. Your task stays open.").scaledFont(15)
        } else {
            Text(explanation(choices))
                .scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
            ForEach(choices.businesses.prefix(expanded ? choices.businesses.count : 2)) { business in
                Divider()
                businessRow(business)
            }
        }
        GigTaskQuotesButton(model: quotes, onRetry: readQuotes)
    }

    private func businessRow(_ business: GigBusinessChoice) -> some View {
        let saved = model.drafts[business.id]
        let action = saved?.attempt != nil ? "Check" : saved != nil ? "Draft" : "Ask"
        return HStack(spacing: Spacing.s3) {
            InquiryName(business: business)
            Spacer(minLength: 0)
            if business.sentAt != nil, saved?.attempt == nil {
                Text("Asked").scaledFont(14, weight: .semibold)
            } else {
                Button(action) { model.edit(business) }
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.primary700)
                    .padding(.horizontal, Spacing.s3)
                    .frame(minWidth: 44, minHeight: 44)
                    .overlay(RoundedRectangle(cornerRadius: Radii.md).stroke(Theme.Color.appBorder))
                    .disabled(model.busy)
                    .accessibilityLabel("\(action) \(business.name)")
            }
        }
    }
}

private struct InquiryName: View {
    let business: GigBusinessChoice

    private var details: String {
        guard let rating = business.rating, business.reviewCount > 0 else { return "New here · \(business.distance)" }
        let count = business.reviewCount
        let word = count == 1 ? "review" : "reviews"
        return "\(rating.formatted(.number.precision(.fractionLength(1)))) · \(count) \(word) · \(business.distance)"
    }

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Text(business.name.prefix(1).uppercased())
                .scaledFont(16, weight: .bold)
                .foregroundStyle(Theme.Color.primary700)
                .frame(width: 40, height: 40)
                .background(Theme.Color.appBg, in: RoundedRectangle(cornerRadius: Radii.md))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(business.name).scaledFont(16, weight: .semibold)
                Text(details).scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
                if business.licenseVerified { Text("License checked").scaledFont(14) }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct QuestionEditor: View {
    @Bindable var model: GigTaskInquiryModel
    let business: GigBusinessChoice
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    private var checking: Bool {
        model.drafts[business.id]?.attempt != nil
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    InquiryName(business: business)
                    if model.asksScope { scope }
                    Text("Your message to \(business.name)").scaledFont(16, weight: .semibold)
                    TextField("Your question", text: $model.text, axis: .vertical)
                        .lineLimit(5...12)
                        .padding(Spacing.s3)
                        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg))
                        .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(Theme.Color.appBorder))
                        .disabled(model.busy || checking)
                        .accessibilityLabel("Your message to \(business.name)")
                    Text("Only this business gets your question. Leave out your address and access instructions.")
                        .scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
                    Text("Your task stays open. No visit or payment is scheduled.").scaledFont(14)
                    if model.text.utf16.count > 1000 {
                        Text("Shorten your question to 1,000 characters.").scaledFont(14)
                    }
                    if !model.notice.isEmpty { Text(model.notice).scaledFont(15, weight: .medium) }
                    actions
                }
                .padding(Spacing.s5)
            }
            .scrollDismissesKeyboard(.interactively)
            .readableColumn()
            .background(Theme.Color.appBg)
            .navigationTitle(checking ? "Check your question" : "Ask \(business.name)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Back") { dismiss() }.disabled(model.busy)
                }
            }
        }
    }

    /// These rewrite the message, so they're offered only until the person changes it by hand.
    @ViewBuilder private var scope: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("What to clean").scaledFont(16, weight: .semibold)
            TextField("Kitchen and two bathrooms", text: $model.scope.rooms)
                .padding(Spacing.s3)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(Theme.Color.appBorder))
                .accessibilityLabel("What to clean")
        }
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout())
        layout {
            Text("How often").scaledFont(16, weight: .semibold)
            if !typeSize.isAccessibilitySize { Spacer(minLength: Spacing.s2) }
            Picker("How often", selection: $model.scope.often) {
                Text("Not decided").tag(QuoteVisitTerms.Cadence?.none)
                ForEach(QuoteVisitTerms.Cadence.allCases, id: \.self) { choice in
                    Text(choice == .once ? "One visit" : choice.rawValue).tag(QuoteVisitTerms.Cadence?.some(choice))
                }
            }
            .frame(minHeight: 44)
        }
        .disabled(model.busy)
        Text("These go in the message below. You can change any of it.")
            .scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
    }

    @ViewBuilder private var actions: some View {
        if checking {
            Button("Check again") { Task { await model.submit(checkOnly: true) } }
                .frame(minHeight: 44)
                .disabled(model.busy)
        } else {
            Button {
                Task { await model.submit(checkOnly: false) }
            } label: {
                Text("Send to \(business.name)")
                    .scaledFont(16, weight: .semibold)
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.borderedProminent)
            .tint(Theme.Color.primary700)
            .disabled(!model.canSend)
            Button("Save draft") { model.save(discard: false) }
                .frame(maxWidth: .infinity, minHeight: 44)
                .disabled(!model.canSend)
            Button("Discard draft", role: .destructive) { model.save(discard: true) }
                .frame(maxWidth: .infinity, minHeight: 44)
                .disabled(model.busy)
        }
    }
}
