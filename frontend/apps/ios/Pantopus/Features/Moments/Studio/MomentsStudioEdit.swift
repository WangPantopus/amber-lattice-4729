//
//  MomentsStudioEdit.swift
//  Pantopus
//
//  "Pulse, reinvented": the 15-minute edit (CONTRACT 3; the lead's words of
//  2026-11-27 01:12). "Edit" in Moment options on one's own photo or video
//  Moment, while the switch is on and `editable_until` holds, opens the
//  Studio on it: the picture as posted (it can't change, so no Text, Draw or
//  Resize), its stamps to move, size, turn, add or take off, the caption, and
//  Nearby or Friends. "Save" sends only what changed. Nobody is told, and
//  nothing marks it as edited for others. A text card opens the same way,
//  drawn as the card: its stamps and who sees it (a card has no caption).
//

import SwiftUI

@Observable
@MainActor
final class MomentsStudioEditModel {
    let moment: MomentDTO
    var caption: String
    var stamps: [MomentStampPlacement]
    var audience: MomentAudience
    var picked: MomentStampKind?
    var showsTray = false
    var isSaving = false
    var asksDiscard = false
    /// A line over the bar after a refused save; an alert that closes the edit.
    var problem: String?
    var closingWords: String?
    /// Where a stamp added from the tray goes (as the composer places one), from the picture's frame.
    var placing = StudioEditPlacing()
    /// The value each stamp shows: the ones placed, and every one the server kept for an edit.
    let values: [MomentStampKind: MomentStampValue]
    let editableUntil: Date?

    init(moment: MomentDTO) {
        self.moment = moment
        caption = moment.caption ?? ""
        stamps = moment.stamps.map(\.placement)
        audience = moment.audience
        var values = moment.stampChoices
        for stamp in moment.stamps {
            if let value = stamp.value { values[stamp.placement.kind] = value }
        }
        self.values = values
        editableUntil = moment.editableUntil.flatMap(MomentTime.parse)
    }

    /// Edit is offered on one's own photo or video Moment while the switch is on and its window holds.
    static func offers(_ moment: MomentDTO?, mine: Bool, now: Date = Date()) -> Bool {
        guard mine, PulseReinventedFlags.shared.isOn, let moment,
              let until = moment.editableUntil.flatMap(MomentTime.parse) else { return false }
        // A business's card has no caption and always goes to everyone nearby: nothing to change.
        if moment.author.kind == .business, moment.kind == .text { return false }
        return until > now
    }

    var trimmedCaption: String {
        caption.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var captionChanged: Bool {
        trimmedCaption != (moment.caption ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var stampsChanged: Bool {
        stamps != moment.stamps.map(\.placement)
    }

    var changed: Bool {
        captionChanged || stampsChanged || audience != moment.audience
    }

    /// A Moment with no location goes only to connections; one at a place may go to either. Under a made-up name it
    /// goes to people nearby only (I-M13): Friends was offered, and the save was then refused. So does a business's.
    var audiences: [MomentAudience] {
        if moment.noLocation { return [.connections] }
        return moment.author.madeUpName || moment.author.kind == .business ? [.nearby] : [.nearby, .connections]
    }

    /// The stamps an edit may place, in the tray's order.
    var offered: [MomentStampKind] {
        MomentStampKind.allCases.filter { values[$0] != nil }
    }

    /// "You can change this for 12 more minutes".
    func windowLine(at now: Date) -> String {
        guard let until = editableUntil else { return "" }
        let seconds = until.timeIntervalSince(now)
        if seconds < 60 { return "Less than a minute left to change this" }
        let minutes = Int(seconds / 60)
        return minutes == 1 ? "You can change this for 1 more minute" : "You can change this for \(minutes) more minutes"
    }

    func toggle(_ kind: MomentStampKind, startScale: Double, safe: CGRect) {
        if stamps.contains(where: { $0.kind == kind }) {
            stamps.removeAll { $0.kind == kind }
            if picked == kind { picked = nil }
            return
        }
        let index = Double(stamps.count)
        stamps.append(MomentStampPlacement(
            kind: kind,
            x: safe.minX + safe.width * 0.3,
            y: min(safe.minY + safe.height * (0.3 + index * 0.08), safe.maxY),
            scale: startScale
        ))
        picked = kind
    }

    enum Outcome {
        case saved(MomentDTO)
        case stays
        case closed
    }

    /// Sends what changed. Refusals the person can fix keep the edit open with a line; the window closing, the
    /// Moment ending or the switch going off close it.
    func save() async -> Outcome {
        guard changed, !isSaving else { return .stays }
        isSaving = true
        defer { isSaving = false }
        problem = nil
        let body = MomentEditBody(
            caption: captionChanged ? trimmedCaption : nil,
            stamps: stampsChanged ? stamps : nil,
            audience: audience != moment.audience ? audience.rawValue : nil
        )
        let response: APIClient.DataResponse
        do {
            response = try await APIClient.shared.requestDataResponse(
                MomentsEndpoints.edit(id: moment.id, body: body),
                includingForbidden: true,
                includingNotFound: true
            )
        } catch {
            problem = MomentsFailure.offline.message
            return .stays
        }
        let status = response.response.statusCode
        if (200..<300).contains(status), let answer = try? JSONDecoder().decode(MomentEditResponse.self, from: response.data) {
            return .saved(answer.moment)
        }
        let json = (try? JSONSerialization.jsonObject(with: response.data)) as? [String: Any]
        let code = json?["code"] as? String
        let words = json?["error"] as? String
        switch (status, code) {
        case (409, _):
            closingWords = "The 15 minutes are up. Your Moment stays as it was."
            return .stays
        case (410, _):
            closingWords = MomentsFailure.ended.message
            return .stays
        case (_, "PULSE_REINVENTED_OFF"):
            await PulseReinventedFlags.shared.recheck()
            return .closed
        case (404, _):
            closingWords = MomentsFailure.notFound.message
            return .stays
        default:
            if code == "PEN_NAME_AUDIENCE" { audience = .nearby }
            if let words, words.contains(" "), words.count <= 160 {
                problem = words
            } else {
                problem = "Couldn't save your changes. Try again."
            }
            return .stays
        }
    }
}

struct MomentsStudioEdit: View {
    @State private var model: MomentsStudioEditModel
    /// The picture as the viewer showed it (a video's poster).
    let picture: UIImage?
    let onSaved: (MomentDTO) -> Void
    let onClose: () -> Void
    @FocusState private var writing: Bool
    /// How the screen is held: on the open Duo sideways and a wide iPad window the picture keeps the left half and the
    /// controls the right, as in the Studio (`MomentsStudioDuo`).
    @State private var duo = MomentsDuoScreen()

    init(moment: MomentDTO, picture: UIImage?, onSaved: @escaping (MomentDTO) -> Void, onClose: @escaping () -> Void) {
        _model = State(initialValue: MomentsStudioEditModel(moment: moment))
        self.picture = picture
        self.onSaved = onSaved
        self.onClose = onClose
    }

    private var pictureSize: CGSize? {
        // A before and after's stamps sit on one half's frame, as the viewer draws them.
        let paired = model.moment.layers.beforeAfter != nil
        if let picture { return paired ? MomentBeforeAfterHalves.size(of: picture.size) : picture.size }
        guard let width = model.moment.width, let height = model.moment.height, width > 0, height > 0 else { return nil }
        return paired ? CGSize(width: width / 2, height: height) : CGSize(width: width, height: height)
    }

    var body: some View {
        GeometryReader { geo in
            let screen = CGSize(
                width: geo.size.width + geo.safeAreaInsets.leading + geo.safeAreaInsets.trailing,
                height: geo.size.height + geo.safeAreaInsets.top + geo.safeAreaInsets.bottom
            )
            // Beside the fold (or a big window's middle) the picture has the left half and the controls the right.
            let divide = duo.pose.isWide ? duo.divide.flatMap { $0.minX > 120 ? $0 : nil } : nil
            let full = divide.map { CGSize(width: $0.minX, height: screen.height) } ?? screen
            let controlsLeading = divide.map { $0.maxX + 7.5 } ?? 0
            // Whole as posted (phase 5 A), else today's fill: the stamps sit on the frame the picture is drawn in.
            let frame = MomentsStudioEditWhole.frame(of: model.moment, picture: pictureSize, in: full)
            let aspect = frame.width / max(frame.height, 1)
            let safe = MomentsStudioEditWhole.safe(of: model.moment, aspect: aspect)
            let startScale = min(max(Double(full.width / max(frame.width, 1)), 0.25), 4)
            ZStack {
                Color.black
                if model.moment.kind == .text {
                    // The card as posted; its stamps sit on the card, as the viewer draws them.
                    MomentsTextCard(text: model.moment.text ?? "", background: model.moment.background)
                        .frame(width: full.width, height: full.height)
                        .accessibilityLabel("Your card, as posted")
                } else if let picture, let pair = model.moment.layers.beforeAfter {
                    // Before and after: the halves at the middle, as the viewer opens it.
                    MomentBeforeAfterView(picture: picture, item: pair, still: true)
                        .frame(width: full.width, height: full.height)
                        .accessibilityLabel("Your before and after, as posted")
                } else if let picture, MomentsStudioEditWhole.shows(model.moment) {
                    MomentsStudioEditPicture(moment: model.moment, image: picture, frame: frame, full: full)
                        .accessibilityLabel(model.moment.kind == .video ? "Your video, as posted" : "Your photo, as posted")
                } else if let picture {
                    Image(uiImage: picture)
                        .resizable()
                        .scaledToFill()
                        .frame(width: full.width, height: full.height)
                        .clipped()
                        .accessibilityLabel(model.moment.kind == .video ? "Your video, as posted" : "Your photo, as posted")
                }
                Color.clear
                    .contentShape(Rectangle())
                    .onTapGesture {
                        model.picked = nil
                        writing = false
                    }
                    .accessibilityHidden(true)
                ForEach(model.stamps, id: \.kind) { placement in
                    MomentsStudioEditStamp(model: model, placement: placement, frame: frame, safe: safe)
                }
            }
            .frame(width: full.width, height: full.height)
            .frame(width: screen.width, height: screen.height, alignment: .leading)
            .background(Color.black)
            .overlay(alignment: .top) { topRow(safeTop: geo.safeAreaInsets.top).padding(.leading, controlsLeading) }
            .onChange(of: frame, initial: true) { _, _ in model.placing = StudioEditPlacing(startScale: startScale, safe: safe) }
            .overlay(alignment: .bottom) { lower(safeBottom: geo.safeAreaInsets.bottom).padding(.leading, controlsLeading) }
            .ignoresSafeArea()
        }
        .environment(\.colorScheme, .dark)
        // The stamps tray: a sheet on phones, a panel over the controls' half on big screens (`studioToolSheet`).
        .studioToolSheet(isPresented: $model.showsTray, detents: [.medium]) { MomentsStudioEditTray(model: model) }
        .environment(\.momentsDuoScreen, duo)
        .readsMomentsDuoScreen($duo)
        .alert("Discard your changes?", isPresented: $model.asksDiscard) {
            Button("Discard", role: .destructive) { onClose() }
                .accessibilityIdentifier("moments.edit.discard")
            Button("Keep editing", role: .cancel) {}
        }
        .alert(
            model.closingWords ?? "",
            isPresented: Binding(get: { model.closingWords != nil }, set: { if !$0 { model.closingWords = nil } })
        ) {
            Button("OK") { onClose() }
        }
        // The stamps have their own Escape, sheet or panel.
        .mailClosesOnEscape(dropsWords: model.showsTray, perform: close)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.edit")
    }

    private func close() {
        if model.changed { model.asksDiscard = true } else { onClose() }
    }

    // MARK: - Top: the X and the one tool an edit has

    private func topRow(safeTop: CGFloat) -> some View {
        HStack(alignment: .top) {
            Button(action: close) {
                Icon(.x, size: 22, strokeWidth: 2.4, color: .white)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(Color.black.opacity(0.42)))
                    .pointerHighlight(cornerRadius: Radii.pill)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("moments.edit.close")
            Spacer()
            if !model.offered.isEmpty {
                Button { model.showsTray = true } label: {
                    HStack(spacing: Spacing.s3) {
                        Text("Stamps")
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(.white)
                            .shadow(color: .black.opacity(0.6), radius: 2, x: 0, y: 1)
                        Icon(.stamp, size: 20, strokeWidth: 2.2, color: .white)
                            .frame(width: 44, height: 44)
                            .background(Circle().fill(Color.black.opacity(0.42)))
                    }
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("moments.edit.rail.stamps")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, safeTop + Spacing.s2)
    }

    // MARK: - Bottom: the caption, the line, who sees it, Save

    private func lower(safeBottom: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // A text card has no caption (CONTRACT 3): its words are the card.
            if model.moment.kind != .text { captionField }
            VStack(alignment: .leading, spacing: Spacing.s3) {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Text(model.problem ?? model.windowLine(at: context.date))
                        .scaledFont(13, weight: .medium)
                        .foregroundStyle(model.problem == nil ? Color.white.opacity(0.85) : Theme.Color.error)
                        .accessibilityIdentifier("moments.edit.window")
                }
                HStack(spacing: Spacing.s2) {
                    ForEach(model.audiences, id: \.self) { audience in
                        chip(audience == .nearby ? "Nearby" : "Friends", on: model.audience == audience) { model.audience = audience }
                            .accessibilityIdentifier("moments.edit.audience.\(audience == .nearby ? "nearby" : "friends")")
                    }
                }
                HStack(spacing: Spacing.s3) {
                    pill
                    saveButton
                }
            }
            .padding(Spacing.s4)
            .padding(.bottom, max(safeBottom - Spacing.s2, 0))
            .background(
                UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24, style: .continuous)
                    .fill(Color.black.opacity(0.78))
            )
        }
    }

    private var captionField: some View {
        TextField("", text: $model.caption, prompt: Text("Add a caption").foregroundColor(.white.opacity(0.7)), axis: .vertical)
            .font(.system(size: 16, weight: .medium))
            .foregroundStyle(.white)
            .tint(.white)
            .lineLimit(1...3)
            .focused($writing)
            .shadow(color: .black.opacity(0.6), radius: 3, x: 0, y: 1)
            .onChange(of: model.caption) { _, text in
                // A caption is one paragraph, as in the Studio (I-M13): Return closes the keyboard, no new line.
                if text.contains("\n") {
                    model.caption = text.replacingOccurrences(of: "\n", with: "")
                    writing = false
                } else if text.count > 100 {
                    model.caption = String(text.prefix(100))
                }
            }
            .accessibilityLabel("Caption")
            .accessibilityIdentifier("moments.edit.caption")
            .padding(.horizontal, Spacing.s4)
    }

    private func chip(_ title: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(on ? Color(uiColor: MomentsPalette.ink(MomentMarks.Ink.black.rawValue)) : .white)
                .padding(.horizontal, Spacing.s4)
                .frame(minHeight: 40)
                .background(Capsule().fill(on ? Color.white : Color.white.opacity(0.12)))
                .overlay(Capsule().strokeBorder(Color.white.opacity(on ? 0 : 0.3), lineWidth: 1))
                .contentShape(Capsule())
                .pointerControl(filled: on, cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }

    /// The time left and the place as posted; it opens nothing in an edit.
    private var pill: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            HStack(spacing: Spacing.s2) {
                Icon(.clock, size: 18, strokeWidth: 2.2, color: .white)
                VStack(alignment: .leading, spacing: 1) {
                    Text(fadesLine(at: context.date))
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(.white)
                    if !model.moment.placeLabel.isEmpty {
                        Text(model.moment.placeLabel)
                            .scaledFont(12)
                            .foregroundStyle(.white.opacity(0.75))
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 52)
            .background(Capsule().fill(Color.white.opacity(0.12)))
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("moments.edit.pill")
    }

    private func fadesLine(at now: Date) -> String {
        guard let end = model.moment.expiresAtDate else { return "" }
        let minutes = max(Int(end.timeIntervalSince(now) / 60), 0)
        if minutes < 60 { return minutes <= 1 ? "Fades in 1 minute" : "Fades in \(minutes) minutes" }
        let hours = Int((Double(minutes) / 60).rounded())
        return hours == 1 ? "Fades in 1 hour" : "Fades in \(hours) hours"
    }

    private func save() {
        writing = false
        Task {
            switch await model.save() {
            case let .saved(updated): onSaved(updated)
            case .closed: onClose()
            case .stays: break
            }
        }
    }

    private var saveButton: some View {
        Button(action: save) {
            ZStack {
                Text("Save").opacity(model.isSaving ? 0 : 1)
                if model.isSaving { ProgressView().tint(.white) }
            }
            .scaledFont(17, weight: .bold)
            .foregroundStyle(.white)
            .padding(.horizontal, Spacing.s5)
            .frame(minHeight: 52)
            .background(Capsule().fill(Theme.Color.primary600.opacity(model.changed ? 1 : 0.45)))
            .contentShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .disabled(!model.changed || model.isSaving)
        .sendsOnCommandReturn("Save", enabled: model.changed, isSending: model.isSaving, perform: save)
        .accessibilityIdentifier("moments.edit.save")
    }
}

/// Where a stamp added from the edit's tray goes (as the composer places one).
struct StudioEditPlacing {
    var startScale: Double = 1
    var safe = CGRect(x: 0, y: 0.25, width: 1, height: 0.7)
}
