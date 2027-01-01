//
//  TaxAppealView.swift
//  Pantopus
//
//  "Tax appeal": the page the side menu and Place open. Parity: the web's `/app/tax-appeal` and Android's TaxAppealScreen.
//

import SwiftUI

/// Where a card's button leads inside the app.
enum TaxAppealDestination: Equatable {
    case addHome
    case confirmOwner(homeId: String)
    case claimStatus(homeId: String)
    case money(homeId: String)
    case homeRecord(homeId: String)

    /// Nil for a button that doesn't lead to a screen of the app.
    init?(_ action: TaxAppealActionDTO) {
        let homeId = action.homeId ?? ""
        switch (action.kind, action.screen) {
        case (.addHome, _): self = .addHome
        case (.confirmOwner, _) where !homeId.isEmpty: self = .confirmOwner(homeId: homeId)
        case (.claimStatus, _) where !homeId.isEmpty: self = .claimStatus(homeId: homeId)
        case (.open, "money") where !homeId.isEmpty: self = .money(homeId: homeId)
        case (.open, "home_record") where !homeId.isEmpty: self = .homeRecord(homeId: homeId)
        default: return nil
        }
    }
}

struct TaxAppealView: View {
    @State private var kept: KeptModel<TaxAppealViewModel>
    @State private var ownDate: TaxAppealActionDTO?
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    private let onBack: () -> Void
    private let onOpen: (TaxAppealDestination) -> Void

    init(homeId: String?, onBack: @escaping () -> Void, onOpen: @escaping (TaxAppealDestination) -> Void) {
        _kept = State(initialValue: KeptModel { TaxAppealViewModel(homeId: homeId) })
        self.onBack = onBack
        self.onOpen = onOpen
    }

    private var viewModel: TaxAppealViewModel {
        kept.model
    }

    private var page: TaxAppealPageDTO? {
        if case let .loaded(page) = viewModel.state { return page }
        return nil
    }

    var body: some View {
        VStack(spacing: 0) {
            PlaceDetailHeader(title: page?.title ?? TaxAppealWords.title, address: page?.home?.address ?? "", onBack: onBack)
            content
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        // Back from the payment page in the browser, by its button or by hand.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await viewModel.backFromPayment() } }
        }
        .modifier(MagazineCalendarFlow(deniedEvent: Bindable(viewModel).deniedEvent))
        .sheet(item: $ownDate) { action in
            TaxAppealDateSheet(action: action) { date in
                ownDate = nil
                Task { await viewModel.use(noticeDate: date) }
            } onClose: { ownDate = nil }
        }
        .accessibilityIdentifier("taxAppeal.page")
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading: PlaceDetailSkeleton()
        case let .error(message): ErrorState(headline: "Tax appeal couldn't be loaded", message: message) { await viewModel.refresh() }
        case let .loaded(page):
            ScrollViewReader { proxy in
                cards(page)
                    // The answer about a payment is at the top, and they tapped further down.
                    .onChange(of: viewModel.notice) { _, notice in
                        if notice != nil { withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo(Self.top, anchor: .top) } }
                    }
            }
            .overlay(alignment: .bottom) { toast }
        }
    }

    private static let top = "taxAppeal.top"

    @ViewBuilder private var toast: some View {
        if let message = viewModel.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s10)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message) { viewModel.toast = nil }
        }
    }

    private func cards(_ page: TaxAppealPageDTO) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Color.clear.frame(height: 0).id(Self.top)
                if let tagline = page.tagline {
                    Text(tagline)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, Spacing.s4)
                }
                if page.homes.count > 1 { homePicker(page) }
                if viewModel.isConfirming { banner("Checking the payment…", isError: false) }
                if let notice = viewModel.notice { banner(notice.text, isError: notice.isError) }
                PlaceColumns(balanced: true) {
                    ForEach(Array(page.cards.enumerated()), id: \.element.id) { index, card in
                        TaxAppealCardView(card: card, viewModel: viewModel, onAction: act) { ownDate = $0 }
                            .padding(.top, Spacing.s3)
                            .placeColumn(.leading, order: index)
                    }
                }
                Text(page.note)
                    .font(.system(size: 12.5))
                    .lineSpacing(2)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Spacing.s4)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, Spacing.s10)
        }
        .refreshable {
            await Task {
                await viewModel.backFromPayment()
                await viewModel.refresh()
            }.value
        }
        .placeColumnsWiden()
    }

    private func homePicker(_ page: TaxAppealPageDTO) -> some View {
        Menu {
            ForEach(page.homes) { home in
                Button {
                    Task { await viewModel.open(homeId: home.id) }
                } label: {
                    if home.id == page.home?.id { Label { Text(home.name) } icon: { Icon(.check, size: 16) } } else { Text(home.name) }
                }
            }
        } label: {
            HStack(spacing: 6) {
                Text(page.homes.first { $0.id == page.home?.id }?.name ?? "Choose a home")
                    .font(.system(size: 14.5, weight: .semibold))
                Icon(.chevronDown, size: 14, strokeWidth: 2.25, color: Theme.Color.primaryInk)
            }
            .foregroundStyle(Theme.Color.primaryInk)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("Home")
        .accessibilityIdentifier("taxAppeal.home")
    }

    private func banner(_ text: String, isError: Bool) -> some View {
        Text(text)
            .font(.system(size: 14, weight: .medium))
            .lineSpacing(2)
            .foregroundStyle(isError ? Theme.Color.error : Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Spacing.s3)
            .background(isError ? Theme.Color.errorBg : Theme.Color.homeBg, in: RoundedRectangle(cornerRadius: Radii.lg))
            .padding(.top, Spacing.s3)
            .accessibilityIdentifier("taxAppeal.notice")
    }

    private func act(_ action: TaxAppealActionDTO) {
        if let place = TaxAppealDestination(action) {
            onOpen(place)
            return
        }
        switch action.kind {
        case .link: ExternalLink.webURL(action.url).map { openURL($0) }
        case .remind: Task { await viewModel.remind(action) }
        case .buy: Task { await pay(action) }
        case .download: Task { await viewModel.download(action) }
        default: break
        }
    }

    /// Stripe's page, in the browser.
    private func pay(_ action: TaxAppealActionDTO) async {
        if let url = await viewModel.startPayment(action) { openURL(url) }
    }
}

/// "My notice gives a later date": the date to file by, as printed on it.
private struct TaxAppealDateSheet: View {
    let action: TaxAppealActionDTO
    let onUse: (String) -> Void
    let onClose: () -> Void
    @State private var date: Date

    init(action: TaxAppealActionDTO, onUse: @escaping (String) -> Void, onClose: @escaping () -> Void) {
        self.action = action
        self.onUse = onUse
        self.onClose = onClose
        _date = State(initialValue: TaxAppealDay.date(action.min) ?? .now)
    }

    private var range: ClosedRange<Date> {
        let first = TaxAppealDay.date(action.min) ?? .now
        return first...max(first, TaxAppealDay.date(action.max) ?? first)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("The date to file by, as printed on your notice")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            DatePicker("Date to file by", selection: $date, in: range, displayedComponents: .date)
                .datePickerStyle(.graphical)
                .labelsHidden()
                .accessibilityIdentifier("taxAppeal.date")
            PrimaryButton(title: "Use this date") { onUse(TaxAppealDay.text(date)) }
                .accessibilityIdentifier("taxAppeal.date.use")
            GhostButton(title: "Cancel") { onClose() }
                .closesOnEscape { onClose() }
        }
        .padding(Spacing.s5)
        .presentationDetentsFittingContentOnIPad([.large])
    }
}
