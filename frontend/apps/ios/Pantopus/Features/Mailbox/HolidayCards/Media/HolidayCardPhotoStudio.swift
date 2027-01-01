//
//  HolidayCardPhotoStudio.swift
//  Pantopus
//
//  "Make a photo card" (cards-next 4.2): one focused screen on the dark cloth. The card's front with the photo in its
//  frame, pinch and drag to crop it within the chosen shape (taken from the photo's orientation, one tap to change),
//  "Change photo", STYLE with the three frames, FRONT CAPTION, and "Use this photo card", which cuts the photo here and
//  sends it through the card's own photo upload before the flow goes on. With the decorated styles (photo styles,
//  2026-11-30) STYLE is a row of previews that scrolls sideways; a style may fix the photo's shape and outline, and the
//  caption is its family line.
//

import PhotosUI
import SwiftUI
import UIKit

// The studio's one screen holds the photo, its crop and the style choice together (photo styles).
// swiftlint:disable:next type_body_length
struct HolidayCardPhotoStudio: View {
    @Bindable var viewModel: HolidayCardFlowViewModel
    let spec: HolidayCardPhotoCardSpec
    let year: Int

    @State private var image: UIImage?
    @State private var picked: PhotosPickerItem?
    @State private var picking = false
    @State private var reading = false
    /// The shape chosen by tap; until then the photo's own orientation picks it.
    @State private var shapeId: String?
    @State private var frame: CardPhotoFrame
    /// The decorated style chosen (photo styles); nil for a frame only.
    @State private var styleId: String?
    /// The photo, small, for the STYLE row's previews.
    @State private var rowPhoto: UIImage?
    @State private var caption: String
    @State private var zoom: CGFloat = 1
    @State private var offset: CGSize = .zero
    @State private var keptWidth: CGFloat
    @GestureState private var pinch: CGFloat = 1
    @GestureState private var drag: CGSize = .zero
    @State private var cutting = false
    @State private var failed: String?
    @State private var size: CGSize = .zero
    /// The card's column where there are two: on the open Duo the fold makes it narrower than half the width.
    @State private var cardColumn: CGFloat = 0
    /// The half-folded Duo's fold where it runs down the studio: one column keeps to its larger side.
    @State private var fold: CGRect?
    @FocusState private var typing: Bool
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// The frame and the style the studio opened with.
    private let openedFrame: CardPhotoFrame
    private let openedStyleId: String?

    /// What the window keeps above and below the card in two columns: the status bar, the title row and its gap, and
    /// a bottom margin.
    private static let aboveAndBelowCard: CGFloat = 150

    init(viewModel: HolidayCardFlowViewModel, spec: HolidayCardPhotoCardSpec, year: Int) {
        self.viewModel = viewModel
        self.spec = spec
        self.year = year
        let work = viewModel.photoStudioWork
        _image = State(initialValue: work?.image ?? viewModel.photoCardSource)
        openedFrame = CardPhotoFrame(viewModel.photoFront?.frame ?? spec.defaultFrame)
        _frame = State(initialValue: work?.look.frame ?? openedFrame)
        _shapeId = State(initialValue: work?.shapeId)
        _zoom = State(initialValue: work?.crop.zoom ?? 1)
        _offset = State(initialValue: work?.crop.offset ?? .zero)
        _keptWidth = State(initialValue: work?.crop.cardWidth ?? 0)
        let kept = viewModel.photoFront?.style
        openedStyleId = viewModel.photoCardStyles.contains { $0.id == kept } ? kept : nil
        _styleId = State(initialValue: work.map(\.look.styleId) ?? openedStyleId)
        _caption = State(initialValue: work?.look.caption ?? viewModel.photoFront?.caption ?? "")
    }

    var body: some View {
        // Wide enough for two columns (an iPad window): the crop canvas large in one, everything done to it beside it
        // in the other; elsewhere the phone's one column, 560 wide at most, in the same written order.
        let split = isSplit
        ScrollView {
            VStack(spacing: Spacing.s5) {
                // Across the screen, not the column: Close stays in the top-left corner of a big window.
                top
                    .padding(.horizontal, Spacing.s4)
                WideColumns {
                    card(width: shownCardWidth)
                        .padding(.top, Spacing.s2)
                        .frame(minWidth: 0, maxWidth: .infinity)
                        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { cardColumn = $0 }
                        .placeColumn(.leading, order: 0)
                    VStack(spacing: Spacing.s5) {
                        if let style, CardPhotoStyles.group(of: style).count > 1 {
                            HolidayCardPhotoWordChoice(chosen: style, offered: viewModel.photoCardStyles) { styleId = $0.id }
                        }
                        if image != nil { photoControls }
                        styles
                        captionField
                        if let failed {
                            Text(verbatim: failed)
                                .font(.system(size: 13))
                                .foregroundStyle(HolidayCardDesk.muted(.dark))
                                .accessibilityIdentifier("photoStudioFailed")
                        }
                        let useTitle = "Use this \(viewModel.photoCardName)"
                        HolidayCardWaxButton(title: useTitle, isLoading: cutting, isEnabled: image != nil && !cutting) { use() }
                            .accessibilityIdentifier("photoStudioUse")
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, Spacing.s5)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s5)
                }
                .frame(maxWidth: split ? HolidayCardPad.twoColumnsWidth : 560)
                .padding(.horizontal, split ? WideLayout.margin(in: size.width) : Spacing.s4)
                .padding(.bottom, Spacing.s8)
                .frame(maxWidth: .infinity)
                // One column on the Duo half folded like a book (the accessibility sizes, where the columns don't
                // split): on the larger side of the fold, not across it. Two columns already sit either side of it.
                .padding(.leading, foldInsets.leading)
                .padding(.trailing, foldInsets.trailing)
            }
        }
        .readsActiveFold($fold)
        .scrollDismissesKeyboard(.interactively)
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
        // Turned or resized into a card of another size: the crop keeps showing the same part of the photo.
        .onChange(of: shownCardWidth) { old, new in
            // Its first size: an offset kept from the studio before is in that one's points.
            let old = old > 0 ? old : keptWidth
            guard old > 0, new > 0 else { return }
            offset = CGSize(width: offset.width * new / old, height: offset.height * new / old)
        }
        // At every change: a studio drawn anew is made before this one goes.
        .onChange(of: work) { _, work in viewModel.photoStudioWork = work }
        .onDisappear { if !viewModel.makesPhotoCard { viewModel.photoStudioWork = nil } }
        .background { HolidayCardTableCloth(table: viewModel.photoCardDesign(id: spec.design).table) }
        .environment(\.colorScheme, .dark)
        .photosPicker(isPresented: $picking, selection: $picked, matching: .images, preferredItemEncoding: .current)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            read { try? await item.loadTransferable(type: Data.self) }
        }
        .acceptsDroppedPhotos(limit: 1, enabled: !reading && !cutting) { photos in
            read { photos.first?.data }
        }
        // Esc leaves the caption's box, then closes as ✕ does, but not while the photo, its crop, its look or the words would go.
        .closesOnEscape(enabled: typing || (losesNothing && !cutting)) {
            if typing { typing = false } else { viewModel.makesPhotoCard = false }
        }
        .task { await CardTableSmallArt.shared.load() }
        .task(id: image.map(ObjectIdentifier.init)) { rowPhoto = await HolidayCardPhotoShapes.small(image) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("photoStudio")
    }

    private var work: CardPhotoStudioWork {
        CardPhotoStudioWork(
            image: image,
            shapeId: shapeId,
            look: .init(frame: frame, styleId: styleId, caption: caption),
            crop: .init(zoom: zoom, offset: offset, cardWidth: shownCardWidth)
        )
    }

    // MARK: Parts

    private var isSplit: Bool {
        WideLayout.splits(width: size.width, dynamicTypeSize: dynamicTypeSize)
    }

    /// The room left beside the one column so it sits on the larger side of a fold running down the studio (the leading
    /// side when they match, as `besideFold()` picks); none in two columns, for a fold across it and everywhere else.
    private var foldInsets: (leading: CGFloat, trailing: CGFloat) {
        guard !isSplit, let fold, fold.height > fold.width, fold.minX > 0, fold.maxX < size.width else { return (0, 0) }
        return fold.minX >= size.width - fold.maxX ? (0, size.width - fold.minX) : (fold.maxX, 0)
    }

    /// The card's width: up to 340 in the phone's column; in two columns as wide as its column (up to 520), and short
    /// enough to show whole under the title.
    private var shownCardWidth: CGFloat {
        guard isSplit else { return max(0, min(size.width - Spacing.s8 * 2, 340)) }
        // The column as laid out (each side of the Duo's fold there), else half the room before it is measured.
        let half = (min(HolidayCardPad.twoColumnsWidth, size.width - 2 * WideLayout.margin(in: size.width)) - WideLayout.gap) / 2
        let column = cardColumn > 0 ? min(cardColumn, half) : half
        // The window's height, not the screen's: the keyboard coming up for the caption leaves the card as it is.
        let byHeight = ((AppWindow.height ?? size.height) - Self.aboveAndBelowCard) * CardTableShape.aspect
        return max(min(340, column), min(column, 520, byHeight)).rounded(.down)
    }

    private var top: some View {
        ZStack {
            Text("Make \(HolidayCardWords.withArticle(viewModel.photoCardName).lowercased())")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(HolidayCardDesk.text(.dark))
                .accessibilityAddTraits(.isHeader)
            HStack {
                Button { viewModel.makesPhotoCard = false } label: {
                    Icon(.x, size: 20, color: HolidayCardDesk.text(.dark))
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close")
                .accessibilityIdentifier("photoStudioClose")
                Spacer()
            }
        }
        .padding(.top, Spacing.s2)
    }

    /// The shapes to choose from: the server's, or the one a style fixes.
    private var shapes: [HolidayCardPhotoCardSpec.Shape] {
        guard let allowed = HolidayCardPhotoShapes.allowed(style) else { return spec.shapes }
        let kept = spec.shapes.filter { allowed.contains($0.id) }
        return kept.isEmpty ? spec.shapes : kept
    }

    /// The decorated style chosen, while the server offers it.
    private var style: CardPhotoStyle? {
        styleId.flatMap { id in viewModel.photoCardStyles.first { $0.id == id } }
    }

    /// The chosen shape, else the one the photo's orientation suggests.
    private var shape: HolidayCardPhotoCardSpec.Shape? {
        if let shapeId, let chosen = shapes.first(where: { $0.id == shapeId }) { return chosen }
        guard let image, image.size.height > 0 else { return shapes.first }
        let ratio = image.size.width / image.size.height
        let id = ratio > 1.1 ? "landscape" : ratio < 0.9 ? "portrait" : "square"
        return shapes.first { $0.id == id } ?? shapes.first
    }

    private var aspect: CGFloat {
        CGFloat(shape?.aspect ?? 0.8)
    }

    private var line: String {
        caption.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    private func card(width: CGFloat) -> some View {
        let u = width / 100
        let box = CardPhotoFrontLayout.cutBox(frame: frame, style: style, aspect: aspect)
        let place = CGRect(x: box.minX * u, y: box.minY * u, width: box.width * u, height: box.height * u)
        // The window the photo shows in, where it is cut (a full-bleed style's window is a little shorter than its cut).
        let shown = CardPhotoFrontLayout.photoBox(frame: frame, style: style, aspect: aspect)
        let window = CGRect(
            x: (shown.minX - box.minX) * u,
            y: (shown.minY - box.minY) * u,
            width: shown.width * u,
            height: shown.height * u
        )
        return CardPhotoFrontFace(
            frame: frame,
            photo: nil,
            aspect: aspect,
            caption: line,
            year: year,
            mailedOn: viewModel.everydayPostmark?.day,
            paperGrain: CardTableSmallArt.shared.paperGrain,
            grainOpacity: 0.25,
            leavesPhotoPlace: image != nil,
            style: style,
            part: style != nil && image != nil ? .under : .whole,
            // The year-round photo card's line, as the server says it will print; nil: "CHRISTMAS, {year}".
            strip: viewModel.everydayPhotoSpec?.strip
        )
        .frame(width: width, height: width / CardTableShape.aspect)
        .overlay(alignment: .topLeading) {
            Group {
                if let image {
                    crop(image, place: place.size)
                        .clipShape(PhotoPlaceShape(window: window, frame: frame, style: style, u: u))
                } else {
                    HolidayCardPaperButton(title: reading ? "Reading the photo…" : "Choose a photo", isLoading: reading) { picking = true }
                        .accessibilityIdentifier("photoStudioChoose")
                        .frame(width: place.width, height: place.height)
                }
            }
            .offset(x: place.minX, y: place.minY)
        }
        .overlay {
            // A style's art and words over the photo stay over the crop (Moonlit's greeting, the wreath round it).
            if let style, image != nil {
                CardPhotoFrontFace(
                    frame: frame,
                    photo: nil,
                    aspect: aspect,
                    caption: line,
                    year: year,
                    mailedOn: nil,
                    style: style,
                    part: .over
                )
                .allowsHitTesting(false)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
        .shadow(color: MailPaper.cardShadow.opacity(0.4), radius: 16, x: 0, y: 14)
    }

    private func crop(_ image: UIImage, place: CGSize) -> some View {
        let scale = CardPhotoCrop.zoom(zoom * pinch)
        let moved = CardPhotoCrop.within(CGSize(width: offset.width + drag.width, height: offset.height + drag.height), image, place, scale)
        return Image(uiImage: image)
            .resizable()
            .scaledToFill()
            .frame(width: place.width, height: place.height)
            .scaleEffect(scale)
            .offset(moved)
            .frame(width: place.width, height: place.height)
            .contentShape(Rectangle())
            .gesture(
                SimultaneousGesture(
                    MagnifyGesture()
                        .updating($pinch) { value, state, _ in state = value.magnification }
                        .onEnded { value in
                            zoom = CardPhotoCrop.zoom(zoom * value.magnification)
                            offset = CardPhotoCrop.within(offset, image, place, zoom)
                        },
                    DragGesture(minimumDistance: 1)
                        .updating($drag) { value, state, _ in state = value.translation }
                        .onEnded { value in
                            let moved = value.translation
                            offset = CardPhotoCrop.within(
                                CGSize(width: offset.width + moved.width, height: offset.height + moved.height),
                                image,
                                place,
                                zoom
                            )
                        }
                )
            )
            .accessibilityLabel("Your photo. Pinch and drag to choose what shows.")
            .accessibilityIdentifier("photoStudioCrop")
    }

    private var photoControls: some View {
        VStack(spacing: Spacing.s3) {
            HStack(spacing: Spacing.s2) {
                ForEach(shapes) { each in
                    HolidayCardPaperButton(title: each.title, isPressed: each.id == shape?.id) {
                        shapeId = each.id
                        zoom = 1
                        offset = .zero
                    }
                    .accessibilityIdentifier("photoStudioShape-\(each.id)")
                }
            }
            HolidayCardQuietButton(title: "Change photo") { picking = true }
                .accessibilityIdentifier("photoStudioChange")
        }
    }

    private var styles: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HolidayCardPhotoLabel(text: "STYLE")
            if viewModel.photoCardStyles.isEmpty {
                HStack(spacing: Spacing.s2) {
                    ForEach(frames) { each in
                        HolidayCardPaperButton(title: each.title, isPressed: each == frame, fullWidth: true) { frame = each }
                            .accessibilityIdentifier("photoStudioFrame-\(each.rawValue)")
                    }
                }
            } else {
                // The decorated styles (photo styles): one row of previews that scrolls sideways, edge to edge.
                HolidayCardPhotoStyleRow(
                    frames: frames,
                    styles: viewModel.photoCardStyles,
                    frame: frame,
                    style: style,
                    photo: rowPhoto,
                    aspect: HolidayCardPhotoShapes.freeAspect(shapeId: shapeId, image: image, shapes: spec.shapes),
                    caption: line,
                    year: year
                ) { choose($0) }
                    .padding(.horizontal, -Spacing.s4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// A tile chosen: a frame drops the style; a style sets its fallback frame, and one that fixes the photo's shape
    /// fits the crop to it again.
    private func choose(_ look: HolidayCardPhotoLook) {
        switch look {
        case let .frame(each):
            styleId = nil
            frame = each
        case let .style(each):
            guard style.map({ $0.group == nil || $0.group != each.group }) ?? true else { return }
            let before = shape?.id
            styleId = each.id
            frame = each.frame
            if let allowed = HolidayCardPhotoShapes.allowed(each), let shapeId, !allowed.contains(shapeId) { self.shapeId = nil }
            if shape?.id != before {
                zoom = 1
                offset = .zero
            }
        }
    }

    private var frames: [CardPhotoFrame] {
        let offered = spec.frames.compactMap(CardPhotoFrame.init(rawValue:))
        return offered.isEmpty ? CardPhotoFrame.allCases : offered
    }

    private var captionField: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack {
                HolidayCardPhotoLabel(text: style == nil ? "FRONT CAPTION" : "FAMILY LINE")
                Spacer()
                Text("\(HolidayCardNote.letters(caption)) of \(spec.captionLimit)")
                    .font(.system(size: 12))
                    .foregroundStyle(HolidayCardDesk.muted(.dark))
                    .accessibilityIdentifier("photoStudioCaptionCount")
            }
            TextField(
                "",
                text: $caption,
                prompt: Text(style == nil ? "Optional, one line under the photo" : "The Huber Family")
                    .foregroundStyle(MailPaper.cardTextSoft)
            )
            .font(.system(size: 16))
            .foregroundStyle(MailPaper.cardText)
            .focused($typing)
            .submitLabel(.done)
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 48)
            .typesInFieldOnTap($typing)
            .background(MailPaper.cardField, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(MailPaper.cardFieldEdge, lineWidth: 1))
            .onChange(of: caption) { _, text in
                let one = text.replacingOccurrences(of: "\n", with: " ")
                // Cut as the server counts letters (code points: an emoji can be several), as the note is.
                let kept = String(String.UnicodeScalarView(one.unicodeScalars.prefix(spec.captionLimit)))
                if kept != text { caption = kept }
            }
            .accessibilityLabel(style == nil ? "Front caption" : "Family line")
            .accessibilityIdentifier("photoStudioCaption")
        }
    }

    // MARK: Doing

    /// Closing would lose nothing: the photo, its crop, shape, frame, style and caption are as the studio opened with them.
    private var losesNothing: Bool {
        image === viewModel.photoCardSource && zoom == 1 && offset == .zero && shapeId == nil
            && frame == openedFrame && styleId == openedStyleId && caption == viewModel.photoFront?.caption ?? ""
    }

    /// The photo picked or dropped here, as it loads.
    private func read(_ load: @escaping () async -> Data?) {
        reading = true
        failed = nil
        Task {
            defer { reading = false }
            guard let data = await load(),
                  let photo = await Task.detached(priority: .userInitiated, operation: { CardPhotoCrop.prepared(data) }).value
            else {
                failed = "Couldn’t read that photo. Try another one."
                return
            }
            image = photo
            shapeId = nil
            zoom = 1
            offset = .zero
        }
    }

    private func use() {
        guard let image, size.width > 0 else { return }
        // The card as it shows: the crop's offset is in its points.
        let u = shownCardWidth / 100
        let box = CardPhotoFrontLayout.cutBox(frame: frame, style: style, aspect: aspect)
        let place = CGSize(width: box.width * u, height: box.height * u)
        let zoom = zoom
        let offset = offset
        let frame = frame
        let style = style
        let caption = line
        cutting = true
        failed = nil
        Task {
            defer { cutting = false }
            let data = await Task.detached(priority: .userInitiated) {
                CardPhotoCrop.cut(image, place: place, zoom: zoom, offset: offset)
            }.value
            guard let data else {
                failed = "Couldn’t use this photo. Try another one."
                return
            }
            viewModel.photoCardSource = image
            viewModel.usePhotoCard(photo: data, frame: frame, style: style, caption: caption)
        }
    }
}
