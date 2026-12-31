//
//  ReinventedCirclesView.swift
//  Pantopus
//
//  "Your circles" (CONTRACT 8d), opened from Close circle in the reach dial and pushed inside the dial's own
//  navigation: make a circle from your connections (they are invited, and in only by their own yes), say yes or no to
//  an invite (nobody is told who said no), and for each circle: who's in, your own "Keep my Moments …" choice, its
//  weekly magazine, rename, invite or remove people (its maker), leave, or end it. Words as the web's circles page.
//

import SwiftUI

/// Where the dial's navigation goes for circles.
enum ReinventedCircleRoute: Hashable, Sendable {
    case circles
    case new
    case circle(String)
    case magazine(String)
}

enum ReinventedCircleWords {
    static let maxOthers = 7
    static let keep = "Keep my Moments for this circle after they fade: its weekly magazine and morning postcards"
    static let weekDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

    /// "Friday", from the circle's `week_day` (0 Sunday to 6).
    static func day(_ number: Int) -> String {
        weekDays.indices.contains(number) ? weekDays[number] : "week"
    }
}

/// The faces of the people in a circle, overlapping.
struct ReinventedCircleFaces: View {
    let people: [MomentAuthorDTO]

    var body: some View {
        HStack(spacing: -10) {
            ForEach(people.prefix(5), id: \.id) { person in
                MomentAvatar(author: person, size: 28)
                    .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
            }
        }
        .accessibilityHidden(true)
    }
}

struct ReinventedCirclesView: View {
    /// What is open beside the list (`ReinventedCirclesPage`): its row is tinted.
    let opened: ReinventedCircleRoute?
    let onOpen: (ReinventedCircleRoute) -> Void
    private let model = ReinventedCirclesModel.shared

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text(Self.about)
                    .pulseFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                if model.reading == .reading, model.circles.isEmpty, model.invites.isEmpty {
                    ReinventedCircleNote("Loading…")
                } else if model.reading == .failed {
                    ReinventedCircleNote("Your circles couldn't load.")
                    Button("Try again") { Task { await model.read() } }
                        .pulseFont(15, weight: .semibold)
                } else {
                    if !model.invites.isEmpty { invites }
                    circles
                }
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .task { await model.read() }
        .listKeys(model.circles, columns: Self.columnCount, opened: opened?.circleId) { onOpen(.circle($0.id)) }
        .accessibilityIdentifier("reinventedCircles")
    }

    private var invites: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ReinventedCircleHeading("Invites")
            // Not a lazy grid: a row keeps its keep choice and its problem line while it is scrolled away. Two across where
            // the sheet has two halves, in reading order.
            MomentSheetSides {
                ForEach(Array(model.invites.enumerated()), id: \.element.id) { index, circle in
                    let gap = index == 0 ? 0 : Spacing.s2
                    ReinventedCircleInviteRow(circle: circle)
                        .padding(.top, gap)
                        .placeColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index, trimsTop: gap)
                }
            }
        }
    }

    /// One circle to a row on phones; two across where a big screen's sheet has the room.
    private static var columns: [GridItem] {
        WideLayout.gridColumns(phone: 1, minimum: 300, spacing: Spacing.s2, alignment: .top)
    }

    /// The same for the arrow keys, in a page this wide.
    private static func columnCount(_ width: CGFloat) -> Int {
        WideLayout.gridColumnCount(width: width - 2 * Spacing.s4, phone: 1, minimum: 300, spacing: Spacing.s2)
    }

    private var circles: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !model.invites.isEmpty { ReinventedCircleHeading("Your circles") }
            if !model.circles.isEmpty {
                LazyVGrid(columns: Self.columns, spacing: Spacing.s2) {
                    ForEach(model.circles) { circle in
                        let isOpen = opened == .circle(circle.id)
                        Button { onOpen(.circle(circle.id)) } label: {
                            circleRow(circle, isOpen: isOpen)
                                .listKeyHighlight(circle.id)
                                .pointerCardHover(cornerRadius: Radii.lg)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(isOpen ? .isSelected : [])
                        .accessibilityIdentifier("reinventedCircles.circle")
                    }
                }
            }
            if model.circles.isEmpty, model.reading == .read { ReinventedCircleNote("No circles yet.") }
            Button { onOpen(.new) } label: {
                Label { Text("New circle") } icon: { Icon(.plus, size: 16, strokeWidth: 2.4, color: .white) }
                    .pulseFont(15, weight: .semibold)
                    .foregroundStyle(.white)
                    .padding(.horizontal, Spacing.s4)
                    .frame(height: 44)
                    .background(Capsule().fill(Theme.Color.primarySolid))
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .padding(.top, Spacing.s2)
            .accessibilityIdentifier("reinventedCircles.new")
        }
    }

    private func circleRow(_ circle: ReinventedCircleDTO, isOpen: Bool) -> some View {
        HStack(spacing: Spacing.s3) {
            ReinventedCircleFaces(people: circle.members.filter(\.isIn).map(\.person))
            VStack(alignment: .leading, spacing: 2) {
                Text(circle.name)
                    .pulseFont(16, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                Text(Self.summary(circle))
                    .pulseFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: 0)
            Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
        }
        .padding(Spacing.s3)
        .background(RoundedRectangle(cornerRadius: Radii.lg).fill(isOpen ? Theme.Color.primary50 : Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(isOpen ? Theme.Color.primarySolid : Theme.Color.appBorder, lineWidth: 1))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    static let about = "Circles of 2 to 8 close people. Pick one under Connections to see only them, and read its magazine "
        + "each week. Nobody outside a circle knows it exists."

    /// "3 in · 1 invited · new magazine".
    static func summary(_ circle: ReinventedCircleDTO) -> String {
        var words = "\(circle.inCount) in"
        if circle.invitedCount > 0 { words += " · \(circle.invitedCount) invited" }
        if circle.magazineReady { words += " · new magazine" }
        return words
    }
}

/// An invite: who asked, who's in, the keep choice, No thanks or Join.
struct ReinventedCircleInviteRow: View {
    let circle: ReinventedCircleDTO
    @State private var keep = false
    private let model = ReinventedCirclesModel.shared

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(spacing: Spacing.s3) {
                ReinventedCircleFaces(people: circle.members.filter(\.isIn).map(\.person))
                VStack(alignment: .leading, spacing: 2) {
                    Text(circle.name)
                        .pulseFont(16, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("\(circle.owner?.name ?? "Someone") asked you to join · \(circle.inCount) in")
                        .pulseFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            Toggle(isOn: $keep) {
                Text(ReinventedCircleWords.keep)
                    .pulseFont(13.5)
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.primarySolid)
            .accessibilityIdentifier("reinventedCircles.invite.keep")
            HStack(spacing: Spacing.s2) {
                Spacer(minLength: 0)
                ReinventedCircleButton("No thanks", busy: model.busy) {
                    Task { await model.send(ReinventedCirclesEndpoints.leave(circle.id), of: circle.id) }
                }
                .accessibilityIdentifier("reinventedCircles.invite.no")
                ReinventedCircleButton("Join", strong: true, busy: model.busy) {
                    Task { await model.send(ReinventedCirclesEndpoints.join(circle.id, keepFaded: keep), of: circle.id) }
                }
                .accessibilityIdentifier("reinventedCircles.invite.join")
            }
            if let problem = model.problem(of: circle.id) { ReinventedCircleProblem(problem) }
        }
        .padding(Spacing.s3)
        .background(RoundedRectangle(cornerRadius: Radii.lg).fill(Theme.Color.primary50))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityIdentifier("reinventedCircles.invite")
    }
}

/// "New circle": its name, and who's in it (1 to 7 connections, invited).
struct ReinventedNewCircleView: View {
    /// The circle was made: its page shows in this one's place.
    let onMade: (String) -> Void
    @State private var name = ""
    @State private var people: [String] = []
    @Environment(\.isOpenedBesideList) private var isBeside
    private let model = ReinventedCirclesModel.shared

    var body: some View {
        ScrollView {
            // Where the sheet has two halves (the open Duo's does): the name, who's picked and Make on the left, the
            // connections on the right. Elsewhere one column, in the order below.
            MomentSheetSides {
                named
                    .placeColumn(.leading, order: 0)
                if !people.isEmpty {
                    ReinventedCirclePicked(picked: $people)
                        .padding(.top, Spacing.s3)
                        .placeColumn(.leading, order: 1)
                }
                ReinventedCirclePeoplePicker(picked: $people, max: ReinventedCircleWords.maxOthers, showsPicked: false)
                    .padding(.top, underPicked)
                    .placeColumn(.trailing, order: 2, trimsTop: underPicked)
                making
                    .padding(.top, Spacing.s3)
                    .placeColumn(.leading, order: 3)
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .hasUnsavedChanges(!people.isEmpty || !name.trimmingCharacters(in: .whitespaces).isEmpty)
        .navigationTitleUnlessBesideList("New circle")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { model.problem = nil }
    }

    /// The search is a little closer under the people picked than under the words above them.
    private var underPicked: CGFloat {
        people.isEmpty ? Spacing.s3 : Spacing.s2
    }

    private var named: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if isBeside { ReinventedCircleTitle("New circle") }
            Text("Its name (only its people see it)")
                .pulseFont(13.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
            TextField("Sunday walkers", text: $name)
                .textFieldStyle(.roundedBorder)
                .onChange(of: name) { _, new in if new.count > 40 { name = String(new.prefix(40)) } }
                .accessibilityIdentifier("reinventedCircles.new.name")
            Text(
                "Who's in it (\(people.count) of up to \(ReinventedCircleWords.maxOthers)). "
                    + "They're invited, and in only when they say yes."
            )
            .pulseFont(13.5, weight: .semibold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var making: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let problem = model.problem(of: nil) { ReinventedCircleProblem(problem) }
            HStack(spacing: Spacing.s2) {
                Spacer(minLength: 0)
                ReinventedCircleButton(model.busy ? "Making…" : "Make the circle", strong: true, busy: model.busy) {
                    Task { await make() }
                }
                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || people.isEmpty)
                .accessibilityIdentifier("reinventedCircles.new.make")
            }
        }
    }

    private func make() async {
        guard let made = await model.make(name: name.trimmingCharacters(in: .whitespaces), people: people) else { return }
        onMade(made.id)
    }
}

/// Pick connections: a search over the person's connections, the picked ones shown as chips.
struct ReinventedCirclePeoplePicker: View {
    @Binding var picked: [String]
    var leaveOut: [String] = []
    let max: Int
    /// The people picked show over the search; false where the screen shows them itself (`ReinventedCirclePicked`).
    var showsPicked = true
    @State private var query = ""
    private let connections = MomentsStudioConnections.shared

    var body: some View {
        let all = connections.people.filter { !leaveOut.contains($0.id) }
        let words = SearchWords(query)
        let shown = all.lazy.filter { words.match($0.name) }.prefix(30)
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if showsPicked, !picked.isEmpty { ReinventedCirclePicked(picked: $picked) }
            TextField("Search your connections", text: $query)
                .autocorrectionDisabled()
                .textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("reinventedCircles.picker.search")
            if connections.reading == .reading || connections.reading == .idle {
                ReinventedCircleNote("Reading your connections…")
            } else if connections.reading == .failed {
                ReinventedCircleNote("Couldn't read your connections. Try again later.")
            } else if all.isEmpty {
                ReinventedCircleNote(
                    connections.people.isEmpty
                        ? "Circles are made from the people you're connected with."
                        : "Everyone you're connected with is in it already."
                )
            } else if shown.isEmpty {
                ReinventedCircleNote("No connection by that name. Try another name.")
            } else {
                ForEach(Array(shown), id: \.id) { person in row(person) }
            }
        }
        .task { await connections.readIfNeeded() }
    }

    private func row(_ person: MomentsStudioMention) -> some View {
        let on = picked.contains(person.id)
        let full = !on && picked.count >= max
        return Button {
            if on { picked.removeAll { $0 == person.id } } else if !full { picked.append(person.id) }
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(
                    on ? .checkCircle : .circle,
                    size: 20,
                    strokeWidth: 2,
                    color: on ? Theme.Color.primarySolid : Theme.Color.appTextSecondary
                )
                Text(person.name)
                    .pulseFont(15)
                    .foregroundStyle(full ? Theme.Color.appTextSecondary : Theme.Color.appText)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 40)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .disabled(full)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("reinventedCircles.picker.person")
    }
}

/// The people picked, each a chip that takes them off: a line that scrolls across on phones; one under another where the
/// screen's sections are in two columns, so all of them show.
struct ReinventedCirclePicked: View {
    @Binding var picked: [String]
    @Environment(\.wideColumnsSplit) private var split
    private let connections = MomentsStudioConnections.shared

    var body: some View {
        if split {
            VStack(alignment: .leading, spacing: Spacing.s2) { chips }
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) { chips }
            }
        }
    }

    private var chips: some View {
        ForEach(picked, id: \.self) { id in
            let name = connections.people.first { $0.id == id }?.name ?? "Someone"
            Button { picked.removeAll { $0 == id } } label: {
                Text("\(name) ×")
                    .pulseFont(13.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryTint)
                    .padding(.horizontal, Spacing.s3)
                    .frame(height: 32)
                    .background(Capsule().fill(Theme.Color.primary50))
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Take \(name) off")
        }
    }
}

// MARK: - Small parts

struct ReinventedCircleNote: View {
    let words: String

    init(_ words: String) {
        self.words = words
    }

    var body: some View {
        Text(words)
            .pulseFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// What is open beside the circles, where no bar says it.
struct ReinventedCircleTitle: View {
    let words: String

    init(_ words: String) {
        self.words = words
    }

    var body: some View {
        Text(words)
            .pulseFont(20, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }
}

struct ReinventedCircleHeading: View {
    let words: String

    init(_ words: String) {
        self.words = words
    }

    var body: some View {
        Text(words)
            .pulseFont(13, weight: .bold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .textCase(.uppercase)
            .accessibilityAddTraits(.isHeader)
    }
}

struct ReinventedCircleProblem: View {
    let words: String

    init(_ words: String) {
        self.words = words
    }

    var body: some View {
        Text(words)
            .pulseFont(13.5, weight: .semibold)
            .foregroundStyle(Theme.Color.error)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("reinventedCircles.problem")
    }
}

struct ReinventedCircleButton: View {
    let title: String
    var strong = false
    var danger = false
    var busy = false
    let action: () -> Void

    init(_ title: String, strong: Bool = false, danger: Bool = false, busy: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.strong = strong
        self.danger = danger
        self.busy = busy
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Text(title)
                .pulseFont(15, weight: .semibold)
                .foregroundStyle(strong ? .white : danger ? Theme.Color.error : Theme.Color.appText)
                .padding(.horizontal, Spacing.s4)
                .frame(height: 40)
                .background(Capsule().fill(strong ? Theme.Color.primarySolid : Theme.Color.appSurface))
                .overlay(Capsule().stroke(strong ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .opacity(busy ? 0.6 : 1)
    }
}
