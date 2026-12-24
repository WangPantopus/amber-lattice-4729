//
//  ReinventedCircleDetail.swift
//  Pantopus
//
//  One circle's page (CONTRACT 8d): its weekly magazine, who's in and who's invited, the member's own "Keep my
//  Moments …" choice, and for its maker: rename, invite more, remove someone, end it. Anyone may leave. Words as the
//  web's circles page.
//

import SwiftUI

struct ReinventedCircleDetail: View {
    let circleId: String
    @Binding var path: [ReinventedCircleRoute]
    /// Left or ended: beside the circles its page closes, with nothing to ask.
    var onGone: () -> Void = {}
    @Environment(\.isOpenedBesideList) private var isBeside
    @State private var name = ""
    @State private var adding: [String] = []
    @State private var confirming: Confirm?
    private let model = ReinventedCirclesModel.shared

    enum Confirm: String, Identifiable {
        case leave, end

        var id: String {
            rawValue
        }
    }

    var body: some View {
        Group {
            if let circle = model.circle(circleId) {
                page(circle)
            } else if model.reading == .reading {
                ReinventedCircleNote("Loading…").padding(Spacing.s4)
            } else {
                ReinventedCircleNote("This circle isn't there any more.").padding(Spacing.s4)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.Color.appBg)
        .navigationTitleUnlessBesideList(model.circle(circleId)?.name ?? "Circle")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            model.problem = nil
            // Back from its magazine: a new name half typed stays.
            if name.isEmpty { name = model.circle(circleId)?.name ?? "" }
        }
        // Opened before its circle was read (a link): the name field fills in when it is (I-M7), unless typed in already.
        .onChange(of: model.circle(circleId)?.name) { _, read in
            if name.isEmpty, let read { name = read }
        }
        .alert(
            confirming == .end ? "End this circle?" : "Leave this circle?",
            isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
            presenting: confirming
        ) { what in
            Button("Keep it", role: .cancel) {}
            Button(what == .end ? "End it" : "Leave", role: .destructive) { Task { await finish(what) } }
        } message: { what in
            Text(
                what == .end
                    ? "End this circle for everyone in it? Its magazine goes with it."
                    : "Leave this circle? You can be invited again."
            )
        }
    }

    private func page(_ circle: ReinventedCircleDTO) -> some View {
        ScrollView {
            // Where the sheet has two halves (the open Duo's does): the magazine and who's in it on the left, one's own
            // choices and the maker's controls on the right. Elsewhere one column, as before.
            MomentSheetSides {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if isBeside { ReinventedCircleTitle(circle.name) }
                    magazineButton(circle)
                    members(circle)
                }
                .placeColumn(.leading, order: 0)
                choices(circle)
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
            }
            .padding(Spacing.s4)
        }
    }

    private func choices(_ circle: ReinventedCircleDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Toggle(isOn: Binding(get: { circle.myKeepFaded }, set: { keep in
                Task { await model.send(ReinventedCirclesEndpoints.keepFaded(circle.id, keep: keep), of: circle.id) }
            })) {
                Text(ReinventedCircleWords.keep)
                    .pulseFont(13.5)
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.primarySolid)
            .disabled(model.busy)
            .accessibilityIdentifier("reinventedCircles.keep")
            ReinventedCircleWindowChoice(circleId: circle.id) // phase 4: homes talk to homes (CONTRACT 9f)
            if circle.mine { makerControls(circle).hasUnsavedChanges(holdsChanges(circle)) }
            if let problem = model.problem(of: circle.id) { ReinventedCircleProblem(problem) }
            HStack(spacing: Spacing.s2) {
                ReinventedCircleButton("Leave", busy: model.busy) { confirming = .leave }
                    .accessibilityIdentifier("reinventedCircles.leave")
                if circle.mine {
                    ReinventedCircleButton("End the circle", danger: true, busy: model.busy) { confirming = .end }
                        .accessibilityIdentifier("reinventedCircles.end")
                }
            }
        }
    }

    private func magazineButton(_ circle: ReinventedCircleDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Its magazine comes each \(ReinventedCircleWords.day(circle.weekDay)).")
                .pulseFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Button { path.append(.magazine(circle.id)) } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.newspaper, size: 18, strokeWidth: 2.2, color: .white)
                    Text(circle.magazineReady ? "This week's magazine · new" : "This week's magazine")
                        .pulseFont(15, weight: .semibold)
                        .foregroundStyle(.white)
                }
                .padding(.horizontal, Spacing.s4)
                .frame(height: 44)
                .background(Capsule().fill(Theme.Color.primarySolid))
                .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("reinventedCircles.magazine")
        }
    }

    private func members(_ circle: ReinventedCircleDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ReinventedCircleHeading("Who's in it")
            ForEach(circle.members, id: \.person.id) { member in
                HStack(spacing: Spacing.s3) {
                    MomentAvatar(author: member.person, size: 28)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(member.person.name)
                            .pulseFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Text(member.person.id == circle.owner?.id ? "Made it" : member.isIn ? "In" : "Invited")
                            .pulseFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Spacer(minLength: 0)
                    if circle.mine, member.person.id != circle.owner?.id {
                        ReinventedCircleButton("Remove", busy: model.busy) {
                            let without = ReinventedCirclesEndpoints.change(circle.id, remove: [member.person.id])
                            Task { await model.send(without, of: circle.id) }
                        }
                        .accessibilityIdentifier("reinventedCircles.remove")
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("reinventedCircles.member")
            }
        }
    }

    @ViewBuilder
    private func makerControls(_ circle: ReinventedCircleDTO) -> some View {
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ReinventedCircleHeading("Name")
            HStack(spacing: Spacing.s2) {
                TextField("Name", text: $name)
                    .textFieldStyle(.roundedBorder)
                    .onChange(of: name) { _, new in if new.count > 40 { name = String(new.prefix(40)) } }
                    .accessibilityIdentifier("reinventedCircles.name")
                ReinventedCircleButton("Rename", busy: model.busy) {
                    Task { await model.send(ReinventedCirclesEndpoints.change(circle.id, name: trimmed), of: circle.id) }
                }
                .disabled(trimmed.isEmpty || trimmed == circle.name)
                .accessibilityIdentifier("reinventedCircles.rename")
            }
        }
        let room = ReinventedCircleWords.maxOthers + 1 - circle.held
        if room > 0 {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ReinventedCircleHeading("Invite more (\(room) more can join)")
                ReinventedCirclePeoplePicker(picked: $adding, leaveOut: circle.members.map(\.person.id), max: room)
                ReinventedCircleButton("Invite them", busy: model.busy) {
                    Task {
                        if await model.send(ReinventedCirclesEndpoints.change(circle.id, add: adding), of: circle.id) { adding = [] }
                    }
                }
                .disabled(adding.isEmpty)
                .accessibilityIdentifier("reinventedCircles.invite.send")
            }
        }
    }

    /// A new name not saved, or people picked and not invited.
    private func holdsChanges(_ circle: ReinventedCircleDTO) -> Bool {
        // As the server keeps a name: one space between its words, however many were typed.
        let typed = name.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return !adding.isEmpty || (!typed.isEmpty && typed != circle.name)
    }

    private func finish(_ what: Confirm) async {
        let endpoint = what == .end ? ReinventedCirclesEndpoints.end(circleId) : ReinventedCirclesEndpoints.leave(circleId)
        guard await model.send(endpoint, of: circleId) else { return }
        onGone()
        path.removeAll { $0 == .circle(circleId) || $0 == .magazine(circleId) }
    }
}
