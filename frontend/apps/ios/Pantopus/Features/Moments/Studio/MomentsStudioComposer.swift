//
//  MomentsStudioComposer.swift
//  Pantopus
//
//  "Pulse, reinvented", phase 0 step 2 (founder, 2026-11-26): the Studio. It
//  is today's composer (`MomentsComposer`) with one difference: after a shot,
//  a pick or a text card, the picture fills the screen with tools on the right
//  and one bar at the bottom (`MomentsStudioStage`) instead of the Post sheet.
//  The camera, the library, the text card, the marks editor, the gate and the
//  18+ question are today's screens, used as they are.
//
//  It opens only while the `pulse_reinvented` switch is on for the person
//  (`PulseReinventedFlags`), read when + is tapped; off, + opens
//  `MomentsComposer`, unchanged. Both post through the same model, so a
//  Moment made here is an ordinary Moment, and should the switch go off
//  while it is open, today's composer picks up the same draft.
//
//  On the iPhone Duo held open sideways the Studio puts the canvas in the left
//  screen and its controls in the right (`MomentsStudioDuo`); held open upright
//  or standing as a table, the Post screen is today's (`MomentsPostStage`, with
//  its Duo layouts).
//

import SwiftUI

/// The composer + opens: the Studio when the switch was on as + was tapped, today's `MomentsComposer` otherwise. Should
/// the switch go off while the Studio is open (read again on foreground, or the server saying so), today's composer
/// takes over at once with the same model, so the picture, its marks and the caption are all still there (lead,
/// 2026-11-27). A switch that comes on meanwhile changes nothing until the next +. A business's Moment takes the same
/// way.
struct MomentsComposerChoice: View {
    let request: MomentsComposeRequest
    let onClose: @MainActor () -> Void
    @State private var reinvented = PulseReinventedFlags.shared
    /// Went back while Text was open: its labels are brought back inside today's bounds when it closes (PHASE-6 F2).
    @State private var labelsOwed = false

    var body: some View {
        Group {
            if showsStudio {
                MomentsStudioComposer(model: request.model, onClose: onClose)
            } else {
                MomentsComposer(model: request.model, onClose: onClose)
            }
        }
        // The file handed to this composer waits for its gate: the sweep the composer runs as it opens leaves it.
        .onAppear { MomentsDraftFiles.awaitsComposer(request.shared?.file) }
        .restsWithItsWindow {
            request.model.camera.rest()
        } wakes: {
            // Brought to another window meanwhile: the camera is that one's now.
            let open = ReinventedStudioPresenter.shared.composing
            if let open, open.model === request.model, open.id != request.id { return }
            if request.model.wantsCamera { Task { await request.model.camera.wake() } }
        }
        // Today's composer starts a photo from the album or another app whole (`placeWholeByDefault`); the Studio shows
        // every photo whole on its first screen already.
        .onChange(of: request.studio && reinvented.isOn, initial: true) { _, studio in
            request.model.wholeByDefault = !studio
        }
        // Shared from another app: it becomes the draft once where you are and the 18+ question are settled, as
        // nothing can be taken, picked or written before both.
        .onChange(of: request.model.gate == .open, initial: true) { _, open in
            guard open, let shared = request.shared, !shared.taken else { return }
            shared.taken = true
            request.model.wholeByDefault = !(request.studio && reinvented.isOn)
            Task { await request.model.use(shared: shared.file, isVideo: shared.isVideo) }
        }
        .onChange(of: showsStudio) { _, shows in
            if !shows { leaveStudio() }
        }
        // Text's wider bounds last only while its editor is open in the Studio (PHASE-6 F2).
        .onChange(of: request.model.marking.isOpen) { _, open in
            guard !open else { return }
            request.model.studioTextClosed(goingBack: labelsOwed)
            labelsOwed = false
        }
        // A Studio post refused because the switch is off (403 `PULSE_REINVENTED_OFF`, CONTRACT 1, whose words the
        // Studio shows): the switch is read again at once, so today's Post sheet takes the draft now, not at the next
        // time the app comes to the front.
        .onChange(of: request.model.error) { _, words in
            guard words == Self.switchedOffWords, request.studio, reinvented.isOn else { return }
            Task { await PulseReinventedFlags.shared.recheck() }
        }
    }

    /// The Studio, unless the switch went off or the Moment is a business's ("As Wave B Cafe" in the Studio's details):
    /// that one has none of the Studio's parts, and today's Post sheet makes it. Picking their own name there comes back.
    private var showsStudio: Bool {
        request.studio && reinvented.isOn && !request.model.isBusinessMode
    }

    /// Today's composer takes the draft: what only the Studio makes goes, or is drawn into the picture.
    private func leaveStudio() {
        // What phase 3 chose in the Studio, or opened it for, goes with it.
        TogetherStudio.shared.release(request.model)
        // Today's composer knows nothing of a made-up name: going back, the Moment is the person's own again.
        request.model.postsUnderMadeUpName = false
        // Nor stamps: today's server refuses them while the switch is off.
        request.model.studioStamps = []
        // Nor the Studio's pens and letterings: today's Text and Draw make lines and labels as before. What was
        // already drawn or written stays on the picture, and cutouts are drawn into it.
        request.model.drawInStudioCutouts()
        // Nor today's post kinds: a picked kind's words go back to the caption.
        request.model.clearStudioKind()
        request.model.dropStudioFiles()
        request.model.marking.studio = nil
        // Nor a video's place in the request: one moved on the Studio's first screen kept its own file, so it is
        // made ready on its canvas now, as Resize's Done makes it. Left as it was, today's sheet showed it
        // placed and posted it as taken.
        let marking = request.model.marking
        if case let .video(url) = request.model.draft, let video = marking.video, marking.placement != nil,
           marking.marks.isEmpty, !marking.isOpen {
            request.model.use(marked: url, video: video, marking.marks, placement: marking.placement)
        }
        // Nor text anywhere (PHASE-6 F2): today's bounds, and a label outside them brought back in once.
        labelsOwed = request.model.marking.isOpen
        request.model.studioTextClosed(goingBack: true)
        // Nor Guess the spot or a step deck: they live beside the Studio's tools, and today's server refuses
        // both keys while the switch is off. The refusal's words go too: today's sheet starts clean.
        request.model.studioGuess = false
        request.model.studioDeck = nil
        if request.model.error == Self.switchedOffWords { request.model.error = nil }
    }

    /// The server's words for `403 PULSE_REINVENTED_OFF` (CONTRACT 1).
    static let switchedOffWords = "This isn't on for you right now."
}

struct MomentsStudioComposer: View {
    /// Held by the Moments tab, above this cover: on the iPhone Duo a fold can build the composer again.
    let model: MomentsComposerModel
    let onClose: @MainActor () -> Void
    @State private var asksDiscard = false
    /// How the iPhone Duo is held, as this cover reads it; until then, as the Moments tab read it.
    @State private var ownScreen: MomentsDuoScreen?
    @Environment(\.momentsDuoScreen) private var openerScreen
    @Environment(\.appSceneID) private var sceneID

    private var duo: MomentsDuoScreen {
        ownScreen ?? openerScreen
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            // Fingers moving the picture on the first screen (`MomentsStudioWhole`) keep the first screen.
            if model.marking.isOpen, model.marking.studio?.adjusting != true, let media = model.markedMedia {
                // Text and Draw: today's editor, in this stack (not a cover), so a fold keeps it.
                MomentsMarksEditor(model: model, media: media, studio: true)
                    .environment(\.colorScheme, .dark)
            } else if model.draft != nil {
                // Posted: the next of several picked together takes the screen; after the last, the composer closes.
                if duo.pose == .phone || duo.pose == .closed || duo.pose.isWide {
                    MomentsStudioStage(model: model, onPosted: posted)
                        .environment(\.colorScheme, .dark)
                        // The Studio closed, or the Duo was turned upright, with a tool still open beside the picture.
                        .onDisappear(perform: model.studioToolClosed)
                } else {
                    MomentsPostStage(model: model, onPosted: posted)
                }
            } else if model.gate != .open {
                MomentsComposeGate(model: model, onClose: close)
                    .environment(\.colorScheme, .dark)
            } else {
                Group {
                    switch model.mode {
                    case .camera:
                        MomentsCameraScreen(model: model, onClose: close)
                            // Front and back together (row 7): a mode the person picks; today's camera is left as it is.
                            .overlay { MomentsStudioFrontBackEntry(model: model) }
                    case .library: MomentsLibraryScreen(model: model, onClose: close)
                    case .text: MomentsTextCardEditor(model: model, onClose: close)
                    }
                }
                .takesDroppedPhoto(model)
                // Moment | Post (the new Pulse's +): one capsule under Library · Camera · Text. A Moment is made here
                // and fades in 24 hours; Post opens today's Pulse composer, where a post stays.
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if model.offersPost, !switchUnderTabs {
                        ReinventedMomentPostCapsule { ReinventedCreateSwitch.shared.openPost(from: model) }
                            .padding(.top, Spacing.s1)
                            .padding(.bottom, Spacing.s2)
                            .frame(maxWidth: .infinity)
                            // Half folded like a book it stands past the fold, as the tabs over it do.
                            .padding(.leading, duo.pastFold)
                            .background(Color.black)
                    }
                }
                .environment(\.momentOrPostUnderTabs, switchUnderTabs)
                .environment(\.colorScheme, .dark)
            }
        }
        .environment(\.momentsDuoScreen, duo)
        .onAppear { Task { await model.start() } }
        // Back to the camera, or on to the next of several picked together: the stamps were that picture's.
        .onChange(of: model.draft == nil) { _, gone in
            if gone {
                model.studioStamps = []
                // And the kind picked for it ("+ Ask / Kind"): the next picture starts as a Moment.
                model.marking.studio?.post = MomentsStudioPostDraft()
                // And what the Studio put on the picture goes with it (one watch for the picture going, I-L1: this was
                // a second one of the same thing further down).
                model.dropPictureTools()
            }
        }
        .onChange(of: model.wantsCamera, initial: true) { _, wants in
            if wants {
                Task { await model.camera.start() }
            } else {
                model.camera.stop()
            }
        }
        .sheet(isPresented: Binding(get: { model.asksAdult }, set: { asks in
            // Gone with its window, it is asked again where the Moment goes on.
            if ReinventedStudioPresenter.shared.goesOn(model, elsewhereThan: sceneID) { return }
            model.asksAdult = asks
        })) {
            MomentsAdultSheet(model: model, onDecline: close)
                .presentationDetentsFittingContentOnIPad([.height(300)])
                .interactiveDismissDisabled()
        }
        .alert(
            "Moments are for people 18 and older.",
            isPresented: Binding(get: { model.ageRefused }, set: { model.ageRefused = $0 })
        ) {
            Button("OK", role: .cancel) { close() }
        }
        .alert("Discard this Moment?", isPresented: $asksDiscard) {
            Button("Discard", role: .destructive) { leave() }
                .accessibilityIdentifier("moments.compose.discard")
            Button("Keep editing", role: .cancel) {}
                .accessibilityIdentifier("moments.compose.keep")
        } message: {
            Text(MomentsUnsent.shared.out == nil ? "What you wrote won't be saved." : MomentsUnsent.discardLoses)
        }
        // The Studio's X on a picture with marks, or a placed one: on the model, so a fold keeps the question.
        .alert(
            "Discard this Moment?",
            isPresented: Binding(get: { model.marking.asksRetake }, set: { model.marking.asksRetake = $0 })
        ) {
            Button("Discard", role: .destructive) { model.retake() }
                .accessibilityIdentifier("moments.post.retake.discard")
            Button("Keep editing", role: .cancel) {}
                .accessibilityIdentifier("moments.post.retake.keep")
        } message: {
            Text(model.retakeLoses)
        }
        // Retake: what was made on that picture goes with it (`dropPictureTools`). Here, not on the stage, which leaves
        // the screen while the camera shows.
        // A picture in the Studio has the Studio's tools from the start (a video too: nothing else makes them for it), so its
        // first screen shows it whole (phase 5 A). Going back sets them to nil without a new picture, and they stay so.
        .onChange(of: model.draft == nil, initial: true) { _, gone in
            if !gone, model.marking.studio == nil { model.marking.studio = MomentsStudioTools() }
        }
        // A Live Photo keeps its motion (phase 5 C): the picked photo's clip, found again whenever the picture changes.
        .task(id: model.studioMotionKey) { model.studioFindMotion() }
        .readsMomentsDuoScreen(Binding(get: { duo }, set: { screen in
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) { ownScreen = screen }
        }))
        // The Studio closed: what phase 3 chose in it, or opened it for, goes then, and not whenever the picture's screen
        // leaves for the camera, Text or Draw. Nor when only its window went: the next one shows the same Moment, and one
        // sealed for later would have gone out for everyone to see.
        .onDisappear {
            if ReinventedStudioPresenter.shared.composing?.model !== model { TogetherStudio.shared.release(model) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.compose")
    }

    /// The camera and the text card in two halves (a big screen held sideways), half folded on a table or on the closed
    /// Duo are laid out over the whole screen: a bar across the bottom lay over the foot of the picture there, or over the tabs, and
    /// across the fold. The tabs carry Moment | Post themselves then. The library ends above the bar in every pose.
    private var switchUnderTabs: Bool {
        model.offersPost && model.mode != .library && (duo.pose.isWide || duo.pose == .table || duo.pose == .closed)
    }

    private func posted() {
        // The next picture starts without this one's dots, items and sound.
        model.dropPictureTools()
        // Nor its stamps. Cleared here, where the picture goes out: cleared whenever "2 of 3" changed, they also went
        // when a waiting one was left out, which changes the count and not the picture on the screen.
        model.studioStamps = []
        // What phase 3 chose for the picture just posted goes with it; a seal stays for the ones after it.
        TogetherStudio.shared.pictureWentOut(model)
        Task { if await !model.moveOn() { onClose() } }
    }

    /// Close asks first when a written card would be lost, or a Moment that couldn't be sent.
    private func close() {
        let written = model.draft == nil && !model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if written || MomentsUnsent.shared.out != nil {
            asksDiscard = true
        } else {
            leave()
        }
    }

    private func leave() {
        model.abandon()
        onClose()
    }
}
