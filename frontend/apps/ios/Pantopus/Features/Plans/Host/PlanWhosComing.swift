//
//  PlanWhosComing.swift
//  Pantopus
//
//  Plans for the holidays, board 17 (Answers): the host's "Who's coming",
//  opened from the counts and the people line on the plan, and from the two
//  H1 notices. The three counts; "Waiting for you" with Not this time and Let
//  in; Coming; Maybe; Haven't answered; Can't make it; and "Remind {n} people".
//  Remove is on a long-press of any row. On a big screen "Waiting for you" has a
//  column that stays in view beside everybody else (`PlanSideColumn`), each
//  part's people are as many across as fit (`PlanGridLayout`), and one opens
//  beside them (`PlanListBesideProfile`).
//

import SwiftUI

struct PlanWhosComingScreen: View {
    @State private var model: PlanWhosComingModel
    let onBack: () -> Void
    let onOpenProfile: (String) -> Void
    /// A person was taken off the list: their profile closes if it is open beside it.
    let onPersonLeft: (_ person: String, _ next: String?) -> Void
    let onOpenRequests: () -> Void
    @State private var showsInvite = false
    @Environment(\.dynamicTypeSize) private var typeSize
    /// A person from the link to let in at the host's home: the address goes with the yes, so it asks once.
    @State private var pendingAccept: PlanWhoRow?
    /// How many people fit across: two or three on a big screen, one on a phone.
    @State private var columns = 1
    /// The person whose profile is open beside the list.
    @Environment(\.planPersonBeside) private var personBeside
    @Environment(\.planPersonOnKeys) private var personOnKeys

    init(
        planId: String,
        onOpenProfile: @escaping (String) -> Void,
        onPersonLeft: @escaping (_ person: String, _ next: String?) -> Void,
        onOpenRequests: @escaping () -> Void,
        onBack: @escaping () -> Void
    ) {
        _model = State(initialValue: PlanWhosComingModel(planId: planId))
        self.onOpenProfile = onOpenProfile
        self.onPersonLeft = onPersonLeft
        self.onOpenRequests = onOpenRequests
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: 0) {
            PlanNavBar(
                title: "Who's coming",
                plan: model.card?.title,
                leading: .back,
                onLeading: onBack,
                trailingButton: model.card?.invites?.canInvite == true
                    ? PlanNavBar.TrailingButton(icon: .plus, label: "Invite people") { showsInvite = true }
                    : nil
            )
            switch model.phase {
            case .loading:
                loading
            case let .error(message):
                errorState(message)
            case .loaded:
                content
            }
        }
        .readsPlanPageColumns($columns)
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .task { await model.load() }
        .refreshesOnStoreChange(affects: { PlansStoreReads.affects($0) }, perform: { await model.load() })
        // Read again once a person's profile beside the list is closed, as on the way back from a pushed one.
        .onChange(of: personBeside) { _, person in if person == nil { Task { await model.load() } } }
        .sheet(
            isPresented: $showsInvite,
            onDismiss: { Task { await model.load() } },
            content: { if let card = model.card { PlanInviteSheet(card: card) } }
        )
        .alert(
            "Remove \(model.confirmRemove?.name ?? "")?",
            isPresented: Binding(get: { model.confirmRemove != nil }, set: { if !$0 { model.confirmRemove = nil } }),
            presenting: model.confirmRemove
        ) { row in
            Button("Remove", role: .destructive) { remove(row) }
            Button("Not now", role: .cancel) {}
        } message: { row in
            // Someone who came without an invitation: the plan page's words for removing a guest.
            Text(row.inviteId == nil || row.isGuestIn ? model.removingLoses(row) : "Their invitation will stop working.")
        }
        .alert(
            // The shipped Requests screen's words.
            "Accepting shares your address with them",
            isPresented: Binding(get: { pendingAccept != nil }, set: { if !$0 { pendingAccept = nil } }),
            presenting: pendingAccept
        ) { row in
            Button("Accept and share") {
                PlanHomeSharing.markConfirmed(model.planId)
                Task { await model.acceptAsk(row) }
            }
            Button("Not now", role: .cancel) {}
        } message: { row in
            let first = PlanCardLines.firstName(row.name)
            Text("\(first) will see your address, your note and who's going. You'll be asked once for this plan.")
        }
        .overlay(alignment: .bottom) { toastView }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planWhosComing")
    }

    private var content: some View {
        ScrollView {
            let sections = model.sections
            // The answers owed beside everybody else; with none owed, or nobody else, one part under the other.
            let owes = owesBeside(sections)
            PlanSideColumn(columns: owes ? columns : 1) {
                if let card = model.card, let answers = card.answerCounts {
                    PlanAnswerCounts(answers: answers, headcount: card.headcount, kidsWelcome: card.kidsWelcome)
                }
                if let error = model.error {
                    Text(error)
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("planWhosComingError")
                }
                if sections.isEmpty {
                    Text("Nobody's invited yet. Tap + to invite people.")
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                ForEach(sections.filter { $0.id == "waiting" }) { section in
                    part(section) { waitingCards(section.rows, columns: owes ? 1 : columns) }
                }
            } main: {
                ForEach(sections.filter { $0.id != "waiting" }) { section in
                    part(section) { people(section.rows, across: across(section, owesBeside: owes)) }
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s2)
            .padding(.bottom, Spacing.s6)
        }
        .keepsOpenPersonInView(columns: columns, people: peopleInLines, card: rowId, open: onOpenProfile)
        .refreshable { await model.load() }
        .safeAreaInset(edge: .bottom, spacing: 0) { footer }
    }

    // MARK: - Rows

    private func part(_ section: PlanWhoSection, @ViewBuilder rows: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text.planOverline(section.title)
            rows()
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planWho.\(section.id)")
    }

    private func owesBeside(_ sections: [PlanWhoSection]) -> Bool {
        columns > 1 && sections.first?.id == "waiting" && sections.count > 1
    }

    /// How many of a part's people are beside each other.
    private func across(_ section: PlanWhoSection, owesBeside: Bool) -> Int {
        owesBeside && columns == 2 ? 1 : PlanPageWidth.columns(owesBeside ? columns - 1 : columns, for: section.rows.count)
    }

    private func waitingCards(_ rows: [PlanWhoRow], columns: Int) -> some View {
        PlanGridLayout(columns: PlanPageWidth.columns(columns, for: rows.count), spacing: columns > 1 ? Spacing.s4 : Spacing.s1) {
            // Cards beside each other are read one person at a time.
            ForEach(rows) { waitingCard($0).accessibilityElement(children: .contain) }
        }
    }

    /// A part's people in one card: a list, or two or three across, a line between each two under one another.
    private func people(_ rows: [PlanWhoRow], across: Int) -> some View {
        PlanCardBox(padding: 0) {
            PlanGridLayout(columns: across, gap: 0) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                    VStack(spacing: 0) {
                        if index >= across { Divider().overlay(Theme.Color.appBorder).padding(.leading, 66) }
                        personRow(row)
                    }
                    .accessibilityElement(children: .contain)
                    .id(row.id)
                }
            }
        }
    }

    private func waitingCard(_ row: PlanWhoRow) -> some View {
        PlanCardBox(padding: 14) {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack(spacing: Spacing.s3) {
                    leading(row)
                    words(row)
                }
                .fixedSize(horizontal: false, vertical: true)
                // Beside a taller card, the buttons are at the bottom of both.
                .frame(maxHeight: .infinity, alignment: .top)
                .accessibilityElement(children: .combine)
                if row.opensRequests {
                    Button("See request", action: onOpenRequests)
                        .planButton(.secondary, size: .small)
                        .accessibilityIdentifier("planWhoSeeRequest")
                } else if row.canLetIn {
                    // Side by side; one under the other at the largest text sizes, so "Not this time" isn't cut.
                    actionsLayout {
                        Button("Not this time") {
                            if row.answersAsk { Task { await model.declineAsk(row) } } else { model.confirmRemove = row }
                        }
                        .planButton(.secondary, size: .small)
                        .accessibilityLabel("Not this time for \(row.name)")
                        .accessibilityIdentifier("planWhoNotThisTime")
                        Button { letIn(row) } label: {
                            PlanButtonLabel(title: "Let in", kind: .primary, isLoading: model.working.contains(row.id))
                        }
                        .planButton(.primary, size: .small)
                        .accessibilityLabel("Let \(row.name) in")
                        .accessibilityIdentifier("planWhoLetIn")
                    }
                    .disabled(model.working.contains(row.id))
                }
            }
        }
        .contextMenu { removeButton(row) }
    }

    private var actionsLayout: AnyLayout {
        typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
    }

    /// A guest from the link is let in by their invitation; a person with an account by accepting their ask, which
    /// asks once first at the host's home (the address goes with the yes), as the shipped Requests screen does.
    private func letIn(_ row: PlanWhoRow) {
        if !row.answersAsk {
            Task { await model.letIn(row) }
        } else if model.isAtHome, !PlanHomeSharing.isConfirmed(model.planId) {
            pendingAccept = row
        } else {
            Task { await model.acceptAsk(row) }
        }
    }

    /// An account's row opens its profile; a guest's, an address's or a text invite's is plain.
    @ViewBuilder private func personRowMain(_ row: PlanWhoRow) -> some View {
        // Level with the name when there are words under it.
        let content = HStack(alignment: row.note?.isEmpty == false ? .top : .center, spacing: Spacing.s3) {
            leading(row)
            words(row)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .frame(minHeight: 60)
        .contentShape(Rectangle())
        Group {
            if let userId = accountId(row) {
                let isOpen = personBeside == userId
                Button { onOpenProfile(userId) } label: {
                    content
                        .background { if isOpen || personOnKeys == userId { openHighlight } }
                        .pointerRowHover(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isOpen ? .isSelected : [])
            } else {
                content
            }
        }
        .accessibilityElement(children: .combine)
        .contextMenu {
            if row.chipIn?.paid == true { Button("Not paid") { Task { await model.markPaid(row, paid: false) } } }
            removeButton(row)
        }
        .accessibilityActions {
            if row.chipIn?.paid == true { Button("Not paid") { Task { await model.markPaid(row, paid: false) } } }
            if row.canRemove { Button("Remove \(row.name)") { model.confirmRemove = row } }
        }
        .accessibilityIdentifier("planWhoRow")
    }

    /// Behind the person whose profile is open, inside the card's round corners.
    private var openHighlight: some View {
        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).fill(Theme.Color.primary100).padding(Spacing.s1)
    }

    /// The account behind a row, for its profile; a guest without an account has none.
    private func accountId(_ row: PlanWhoRow) -> String? {
        row.userId
    }

    private func remove(_ row: PlanWhoRow) {
        let person = accountId(row)
        Task {
            await model.remove(row)
            if let person, rowId(of: person) == nil { onPersonLeft(person, nil) }
        }
    }

    /// The people with a profile, as their rows lie on the page.
    private var peopleInLines: [[String]] {
        let sections = model.sections
        let owes = owesBeside(sections)
        return sections.filter { $0.id != "waiting" }.flatMap { section in
            section.rows.inLines(of: across(section, owesBeside: owes)).map { line in line.compactMap { accountId($0) } }
        }
    }

    private func rowId(of person: String) -> String? {
        model.sections.flatMap(\.rows).first { accountId($0) == person }?.id
    }

    @ViewBuilder private func removeButton(_ row: PlanWhoRow) -> some View {
        if row.canRemove {
            Button("Remove", role: .destructive) { model.confirmRemove = row }
        }
    }

    @ViewBuilder private func leading(_ row: PlanWhoRow) -> some View {
        switch row.leading {
        case let .person(name, avatarUrl):
            PlanAvatar(name: name, url: avatarUrl)
        case .email:
            iconCircle(.mail)
        case .text:
            iconCircle(.messageCircle)
        }
    }

    private func words(_ row: PlanWhoRow) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(row.name)
                .planFont(.bodyStrong)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(2)
                .truncationMode(.middle)
            Text(row.line)
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            PlanGuestWords(note: row.note)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func iconCircle(_ icon: PantopusIcon) -> some View {
        Circle()
            .fill(Theme.Color.appSurfaceSunken)
            .frame(width: 40, height: 40)
            .overlay(Icon(icon, size: 18, color: Theme.Color.appTextStrong))
            .accessibilityHidden(true)
    }
}

// MARK: - States

private extension PlanWhosComingScreen {
    var loading: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(spacing: Spacing.s2) {
                ForEach(0..<3, id: \.self) { _ in Shimmer(width: 110, height: 72, cornerRadius: 14) }
            }
            // As many across as the people will be.
            PlanGridLayout(columns: columns, spacing: Spacing.s3) {
                ForEach(0..<(4 * columns), id: \.self) { _ in Shimmer(width: nil, height: 56, cornerRadius: Radii.lg) }
            }
            Spacer()
        }
        .padding(Spacing.s4)
        .accessibilityElement()
        .accessibilityLabel("Loading who's coming")
    }

    func errorState(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Text("Couldn't load who's coming").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
            Text(message).planFont(.small).foregroundStyle(Theme.Color.appTextSecondary).multilineTextAlignment(.center)
            Button("Try again") { Task { await model.load() } }
                .planButton(.secondary, size: .small)
                .frame(maxWidth: 200)
                .accessibilityIdentifier("planWhosComingRetry")
            Spacer()
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity)
    }
}

// MARK: - Footer

private extension PlanWhosComingScreen {
    @ViewBuilder var footer: some View {
        if let title = model.remindTitle {
            let reminded = model.list?.remind?.remindedToday == true
            VStack(spacing: Spacing.s2) {
                Button { Task { await model.remind() } } label: {
                    PlanButtonLabel(title: title, kind: .primary, isLoading: model.working.contains("remind"))
                }
                .planButton(.primary)
                .disabled(reminded || model.working.contains("remind"))
                .accessibilityIdentifier("planWhoRemind")
                .padBottomActionWidth()
                if (model.list?.remind?.unopenedLinks ?? 0) > 0, !reminded {
                    Text("A text invite that hasn't been opened has nobody to remind")
                        .planFont(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .besideFold()
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s2)
            .frame(maxWidth: .infinity)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
        }
    }

    @ViewBuilder var toastView: some View {
        if let toast = model.toast {
            ToastView(message: ToastMessage(text: toast))
                .padding(.bottom, 96)
                .dismissToast(after: toast, minimum: 2.5) { model.toast = nil }
        }
    }
}

// MARK: - Chip in

extension PlanWhosComingScreen {
    /// A row, with chip in's "Mark paid" on the right of someone who is in and hasn't marked it (08-extras section 3).
    func personRow(_ row: PlanWhoRow) -> some View {
        HStack(spacing: 0) {
            personRowMain(row)
            if let chipIn = row.chipIn, !chipIn.paid {
                Button("Mark paid") { Task { await model.markPaid(row, paid: true) } }
                    .planButton(.text, size: .small)
                    .fixedSize()
                    .padding(.trailing, Spacing.s2)
                    .disabled(model.working.contains(row.id))
                    .accessibilityLabel("Mark \(row.name) paid")
                    .accessibilityIdentifier("planWhoMarkPaid")
            }
            rowMenu(row)
        }
    }

    /// What a long press on the row offers, where it can be seen: as on the plan's page and on Android.
    @ViewBuilder private func rowMenu(_ row: PlanWhoRow) -> some View {
        let paid = row.chipIn?.paid == true
        if row.canRemove || paid {
            Menu {
                if paid { Button("Not paid") { Task { await model.markPaid(row, paid: false) } } }
                if row.canRemove {
                    Button(row.requestId == nil && !row.isGuestIn ? "Take back invitation" : "Remove from plan", role: .destructive) {
                        model.confirmRemove = row
                    }
                }
            } label: {
                Icon(.moreHorizontal, size: 20, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .padding(.trailing, Spacing.s1)
            .disabled(model.working.contains(row.id))
            .accessibilityLabel("Options for \(PlanCardLines.firstName(row.name))")
            .accessibilityIdentifier("planWhoOptions")
        }
    }
}
