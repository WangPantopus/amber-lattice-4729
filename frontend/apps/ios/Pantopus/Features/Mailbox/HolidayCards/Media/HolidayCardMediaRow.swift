//
//  HolidayCardMediaRow.swift
//  Pantopus
//
//  "Add a photo" and "Record a greeting" on Write on the back (memories plan steps 4 and 7, `holiday_card_memories`;
//  wave 4 drawings 1 and 2), under the note, which stays first and required. The photo comes from the system picker
//  (no permission asked) and uploads with its own progress; the greeting records once the microphone is allowed (asked
//  on the tap) and uploads when it stops. Each shows with its own buttons, side by side, and a failed upload keeps the
//  note and offers Try again or Remove. Web's Write on the back has the same row. A photo or greeting goes only on a
//  card sent with a bought stamp (founder, 2026-11-11): with none left, both buttons stay, a line under them says so,
//  and a tap opens the stamp books instead.
//

import PhotosUI
import SwiftUI

struct HolidayCardMediaRow: View {
    @Bindable var attachments: HolidayCardAttachments
    let takesPhoto: Bool
    let takesVoice: Bool
    /// A picked Live Photo keeps its moving part (the server takes one), up to this many bytes.
    var takesLive = false
    var liveMaxBytes = 15_728_640
    /// Who the greeting is for ("For Maya") and the card's mood (a gift tag for Christmas with Jesus Christ).
    let forName: String
    let gift: Bool
    /// No bought stamp left, and books are on sale: the buttons open the stamp books (`onNeedsStamp`).
    var needsStamp = false
    /// The same for the photo alone: false on a card by link, where a photo needs no stamp (`link_free`).
    var photoNeedsStamp = false
    /// What the line under the buttons says while they open the stamp books.
    var needsStampText = HolidayCardMediaRow.needsStampLine
    /// One quiet line under the buttons while free photo cards are left (cards-next Wave 2); nil: none.
    var freeHint: String?
    /// A photo card (cards-next 4.2): its photo is the card's front, so it shows here only if its upload failed (to try
    /// again), and no second photo can be added. The voice greeting stays.
    var photoIsFront = false
    var onNeedsStamp: () -> Void = {}

    @State private var picked: PhotosPickerItem?
    @State private var picking = false
    @State private var listen = HolidayCardGreetingPlayer()
    @FocusState private var describing: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.appSceneID) private var sceneID

    private var showsPhoto: Bool {
        photoIsFront ? photo != nil : takesPhoto || attachments.photo != nil
    }

    /// The photo this row shows.
    private var photo: HolidayCardAttachments.Photo? {
        guard let photo = attachments.photo else { return nil }
        guard photoIsFront else { return photo }
        if case .failed = photo.status { return photo }
        return nil
    }

    private var showsVoice: Bool {
        takesVoice || attachments.voice != nil || attachments.recorder.recording
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if photo == nil, attachments.voice == nil, !attachments.recorder.recording {
                HStack(spacing: Spacing.s2) {
                    if showsPhoto { addPhoto }
                    if showsVoice { record }
                    Spacer(minLength: 0)
                }
            } else {
                HStack(alignment: .top, spacing: Spacing.s4) {
                    Group {
                        if let photo {
                            photoCell(photo)
                        } else if showsPhoto {
                            addPhoto
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                    Group {
                        if attachments.recorder.recording {
                            recordingCell
                        } else if let voice = attachments.voice {
                            voiceCell(voice)
                        } else if showsVoice {
                            record
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                }
            }
            if let refused = attachments.recorder.refused {
                Text(verbatim: refused)
                    .font(.system(size: 13))
                    .foregroundStyle(HolidayCardDesk.muted(scheme))
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("sendCardMicRefused")
            }
            if needsStamp, showsPhoto || showsVoice {
                Text(verbatim: needsStampText)
                    .font(.system(size: 13))
                    .foregroundStyle(HolidayCardDesk.muted(scheme))
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("sendCardMediaNeedsStamp")
            } else if let freeHint, showsPhoto || showsVoice {
                Text(verbatim: freeHint)
                    .font(.system(size: 13))
                    .foregroundStyle(HolidayCardDesk.muted(scheme))
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("sendCardMediaFreeHint")
            }
            if photo != nil || (photoIsFront && attachments.photo != nil) { describe }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // Asking for Live Photos by name is what makes the picker hand one over with its moving part; `.images` alone
        // gives the same photos as stills.
        .photosPicker(
            isPresented: $picking,
            selection: $picked,
            matching: takesLive ? .any(of: [.images, .livePhotos]) : .images,
            preferredItemEncoding: .current
        )
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task {
                // A Live Photo comes with its few seconds of video; anything else, or one that can't be read as one,
                // is added as the still it is.
                if takesLive, let live = await HolidayCardLivePhoto.load(item, maxBytes: liveMaxBytes) {
                    attachments.add(live.still, live: live.clip)
                } else if let data = try? await item.loadTransferable(type: Data.self) {
                    attachments.add(data)
                }
            }
        }
        .onAppear { listen.set(source: listenSource, local: listenBytes) }
        .onChange(of: attachments.voice?.upload) { listen.set(source: listenSource, local: listenBytes) }
        .onDisappear { listen.stop() }
    }

    /// The greeting just recorded plays from this phone; one a draft brought back plays from the uploader's own route.
    private var listenBytes: Data? {
        attachments.voice.flatMap { $0.upload.isEmpty ? nil : $0.upload }
    }

    private var listenSource: CardMediaSource? {
        guard listenBytes == nil, let stored = attachments.voice?.stored else { return nil }
        return .own(fileId: stored.fileId)
    }

    /// The rule in the founder's words (2026-11-11), so people know it's because the stamps are free: under the
    /// buttons, on the stamp books opened for it, by the postage, and on Seal it for the day after a refusal.
    static let needsStampLine = "Free stamps send your card and note. A photo or voice greeting needs a bought stamp."

    /// The picker, or the stamp books while no bought stamp is left.
    private func pickPhoto() {
        Keyboard.close()
        if photoNeedsStamp { onNeedsStamp() } else { picking = true }
    }

    /// The recorder, or the stamp books while no bought stamp is left.
    private func startRecording() {
        Keyboard.close()
        listen.stop()
        if needsStamp { onNeedsStamp() } else { Task { await attachments.recorder.start(in: sceneID) } }
    }

    // MARK: The photo

    private var addPhoto: some View {
        HolidayCardPaperButton(title: "Add a photo", isPressed: false) { pickPhoto() }
            .accessibilityIdentifier("sendCardAddPhoto")
    }

    private func photoCell(_ photo: HolidayCardAttachments.Photo) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CardPrintView(
                source: photo.stored.map { .own(fileId: $0.fileId) },
                localImage: photo.preview,
                aspect: photo.stored?.aspect ?? photo.preview.map { $0.size.width / max($0.size.height, 1) } ?? 4 / 3,
                alt: attachments.photoAlt.isEmpty ? nil : attachments.photoAlt,
                uploading: photo.status == .uploading,
                live: photo.live.map { $0.sends && $0.status != .failed } ?? false
            )
            .frame(maxWidth: 170)
            status(photo.status, progress: photo.progress, identifier: "sendCardPhotoStatus")
            if let live = photo.live, photo.status == .ready { liveLines(live) }
            if case .failed = photo.status {
                HolidayCardPaperButton(title: "Try again", isPressed: false) { attachments.retry() }
                    .accessibilityIdentifier("sendCardPhotoRetry")
            } else {
                HolidayCardPaperButton(title: "Replace", isPressed: false) { pickPhoto() }
                    .accessibilityIdentifier("sendCardPhotoReplace")
            }
            HolidayCardPaperButton(title: "Remove", isPressed: false) { attachments.remove() }
                .accessibilityIdentifier("sendCardPhotoRemove")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("sendCardPhoto")
    }

    // MARK: The greeting

    private var record: some View {
        HolidayCardPaperButton(title: "Record a greeting", isPressed: false) { startRecording() }
            .accessibilityIdentifier("sendCardRecord")
    }

    private var recordingCell: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CardGreetingObject(forName: forName, gift: gift, turning: true, recording: true, tilt: 2)
                .frame(maxWidth: 160)
            Text(verbatim: "● Recording \(HolidayCardGreetingWords.clock(attachments.recorder.elapsed)) of 1:00")
                .font(.system(size: 13))
                .foregroundStyle(HolidayCardDesk.muted(scheme))
                .monospacedDigit()
                .accessibilityIdentifier("sendCardRecording")
            HolidayCardPaperButton(title: "Stop", isPressed: false) { attachments.recorder.stop() }
                .accessibilityIdentifier("sendCardRecordStop")
        }
    }

    private func voiceCell(_ voice: HolidayCardAttachments.Voice) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CardGreetingObject(
                forName: forName,
                gift: gift,
                turning: listen.playing,
                durationMs: voice.stored?.durationMs,
                tilt: 2
            )
            .frame(maxWidth: 160)
            status(voice.status, progress: 0, identifier: "sendCardVoiceStatus")
            if case .failed = voice.status {
                HolidayCardPaperButton(title: "Try again", isPressed: false) { attachments.retryVoice() }
                    .accessibilityIdentifier("sendCardVoiceRetry")
            } else {
                HolidayCardPaperButton(
                    title: listen.playing
                        ? "❚❚ Pause"
                        : "▶ Listen" + (voice.stored?.durationMs).map { " \(HolidayCardGreetingWords.length($0))" }.orEmpty,
                    isPressed: listen.playing
                ) {
                    Task { await listen.toggle() }
                }
                .accessibilityIdentifier("sendCardListen")
                if listen.state == .recordingElsewhere {
                    Text(HolidayCardGreetingWords.recordingElsewhere)
                        .font(.system(size: 13))
                        .foregroundStyle(HolidayCardDesk.muted(scheme))
                        .accessibilityIdentifier("sendCardListenWaits")
                }
            }
            if takesVoice {
                HolidayCardPaperButton(title: "Record again", isPressed: false) { startRecording() }
                    .accessibilityIdentifier("sendCardRecordAgain")
            }
            HolidayCardPaperButton(title: "Remove", isPressed: false) {
                listen.stop()
                attachments.removeVoice()
            }
            .accessibilityIdentifier("sendCardVoiceRemove")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("sendCardVoice")
    }

    /// A Live Photo: what the other person will get, and theirs to send as a still instead, since it carries sound.
    @ViewBuilder
    private func liveLines(_ live: HolidayCardAttachments.Live) -> some View {
        let words = switch live.status {
        case .uploading: "Live Photo: adding its moving part…"
        case .failed: "Its moving part couldn’t be added. The photo goes as a still."
        case .ready: live.sends
            ? "Live Photo: they can press and hold it to see it move, with its sound."
            : "Goes as a still photo."
        }
        Text(verbatim: words)
            .font(.system(size: 13))
            .foregroundStyle(HolidayCardDesk.muted(scheme))
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("sendCardLiveStatus")
        if live.status != .failed {
            HolidayCardPaperButton(title: live.sends ? "Send as a still" : "Send as a Live Photo", isPressed: false) {
                attachments.setSendsLive(!live.sends)
            }
            .accessibilityIdentifier("sendCardLiveToggle")
        }
    }

    // MARK: Shared

    @ViewBuilder
    private func status(_ status: HolidayCardAttachments.PhotoStatus, progress: Double, identifier: String) -> some View {
        switch status {
        case .uploading:
            Text(verbatim: progress > 0 ? "Uploading… \(Int((progress * 100).rounded()))%" : "Uploading…")
                .font(.system(size: 13))
                .foregroundStyle(HolidayCardDesk.muted(scheme))
                .monospacedDigit()
                .accessibilityIdentifier(identifier)
        case .ready:
            Text("Added.")
                .font(.system(size: 13))
                .foregroundStyle(HolidayCardDesk.muted(scheme))
                .accessibilityIdentifier(identifier)
        case let .failed(sentence):
            Text(verbatim: sentence)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(HolidayCardDesk.error(scheme))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier(identifier)
        }
    }

    private var describe: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Describe the photo (optional, for screen readers)")
                .font(.system(size: 13))
                .foregroundStyle(HolidayCardDesk.muted(scheme))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHidden(true)
            TextField("", text: $attachments.photoAlt)
                .font(.system(size: 15))
                .foregroundStyle(MailPaper.cardText)
                .submitLabel(.done)
                .focused($describing)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 44)
                .typesInFieldOnTap($describing)
                .background(MailPaper.cardField, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(describing ? MailPaper.wax : MailPaper.cardFieldEdge, lineWidth: 1)
                )
                .accessibilityLabel("Describe the photo, optional, for screen readers")
                .accessibilityIdentifier("sendCardPhotoAlt")
        }
    }
}

private extension String? {
    var orEmpty: String {
        self ?? ""
    }
}
