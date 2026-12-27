//
//  ReinventedPostLayersEditor.swift
//  Pantopus
//
//  The page that Stamp, Play and Illuminate open from the Post composer (`ReinventedPostLayers.swift`): the post's first
//  photo, whole, with what was placed on it, and the two tools. On a phone the words are above the photo and the tools
//  under it; on a big screen held sideways the photo has the left half to itself, and on the Duo standing on a table the
//  half that stands.
//

import SwiftUI
import UIKit

/// The Studio's tools over the post's first photo, shown whole: a place on it is a place on the picture. Stamps and Play
/// open the Studio's tray, Illuminate its sheet; what is placed is dragged where it belongs. Done keeps everything.
struct ReinventedPostLayersEditor: View {
    let layers: ReinventedPostLayers
    let model: MomentsComposerModel
    let image: UIImage
    let onDone: () -> Void
    @State private var sheet: PulseComposeLayerTool?
    /// The tool last opened, shown while its sheet or panel goes away.
    @State private var shownTool: PulseComposeLayerTool = .stamp
    @State private var opened = false
    /// How the screen is held: on the open Duo sideways and a wide iPad window the photo has the left half and the words,
    /// Done and the tools the right one, where a tool opens as a panel over them (`studioToolSheet`), as in the Studio;
    /// standing on a table, the photo has the half that stands and the rest the flat one.
    @State private var duo = MomentsDuoScreen()

    var body: some View {
        let halves = PostLayersHalves(duo)
        let layout = halves.map { AnyLayout($0) } ?? AnyLayout(VStackLayout(spacing: 0))
        ZStack {
            Color.black.ignoresSafeArea()
            layout {
                header
                picture
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, halves == nil ? 0 : Spacing.s3)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                tools
            }
        }
        .environment(\.colorScheme, .dark)
        // A sheet from the bottom on phones, as before; a panel beside the photo on big screens.
        .studioToolSheet(isPresented: Binding(get: { sheet != nil }, set: { if !$0 { sheet = nil } }), onDismiss: model.studioToolClosed) {
            if (sheet ?? shownTool) == .dots {
                MomentsStudioIlluminate(model: model) { sheet = nil }
            } else {
                MomentsStudioTray(model: model, stamps: layers.stamps) { sheet = nil }
            }
        }
        .onChange(of: sheet) { _, tool in if let tool { shownTool = tool } }
        .environment(\.momentsDuoScreen, duo)
        .readsMomentsDuoScreen($duo)
        // The button pressed in the composer opens its own sheet, once.
        .task {
            guard !opened else { return }
            opened = true
            sheet = layers.editing
        }
        // Closed from outside with a tool still open (a link, the window): the microphone is let go.
        .onDisappear(perform: model.studioToolClosed)
        .closesOnEscape("Done", enabled: sheet == nil, perform: onDone)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composePulseLayers.editor")
    }

    private var header: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text("On the first photo")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Color.white)
                    .accessibilityAddTraits(.isHeader)
                Text("People see these when they open the photo.")
                    .font(.system(size: 12))
                    .foregroundStyle(Color.white.opacity(0.75))
            }
            Spacer(minLength: 0)
            Button(action: onDone) {
                Text("Done")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Color.black)
                    .padding(.horizontal, Spacing.s4)
                    .frame(height: 34)
                    .background(Capsule().fill(Color.white))
                    .pointerLift(cornerRadius: Radii.pill)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("composePulseLayers.editor.done")
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
    }

    /// The photo fitted whole, the Studio's layers exactly over it (the overlay is the picture's own frame).
    private var picture: some View {
        Image(uiImage: image)
            .resizable()
            .scaledToFit()
            .accessibilityLabel("The post's first photo")
            .overlay {
                ZStack {
                    MomentsStudioStampLayer(model: model, stamps: layers.stamps, picture: nil)
                    MomentsStudioDotLayer(model: model, picture: nil) { sheet = .dots }
                    MomentsStudioPlayLayer(model: model, picture: nil)
                }
            }
    }

    private var tools: some View {
        HStack(spacing: Spacing.s2) {
            tool("Stamps and Play", .stamp)
            tool("Illuminate", .dots)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s3)
    }

    private func tool(_ title: String, _ opens: PulseComposeLayerTool) -> some View {
        Button { sheet = opens } label: {
            Text(title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(maxWidth: .infinity)
                .frame(height: 44)
                .background(Capsule().fill(Color.white.opacity(0.14)))
                .overlay(Capsule().stroke(Color.white.opacity(0.26), lineWidth: 1))
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("composePulseLayers.editor.\(opens.rawValue)")
    }
}

/// The editor in two halves, on a big screen held sideways and on the Duo standing on a table: the photo as large as the
/// half before the fold (or the middle) lets it be, and at the top of the other half the words with Done, then the two
/// tools. Nil elsewhere: the photo between them.
private struct PostLayersHalves: Layout {
    /// Where the photo ends, and where the controls start; nil across the way the halves share.
    private let photoWidth: CGFloat?
    private let photoHeight: CGFloat?
    private let controls: CGPoint

    init?(_ duo: MomentsDuoScreen) {
        if duo.pose == .table, let fold = duo.fold {
            photoWidth = nil
            photoHeight = max(fold.minY - duo.insets.top, 0)
            controls = CGPoint(x: 0, y: fold.maxY + 7.5 - duo.insets.top)
            return
        }
        guard duo.pose.isWide, let divide = duo.divide, divide.minX > 120 else { return nil }
        photoWidth = divide.minX - duo.insets.leading
        photoHeight = nil
        controls = CGPoint(x: divide.maxX + 7.5 - duo.insets.leading, y: 0)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews _: Subviews, cache _: inout ()) -> CGSize {
        proposal.replacingUnspecifiedDimensions()
    }

    /// The words, the photo, the tools: the order they are read in, and the phone's from top to bottom.
    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        guard subviews.count == 3 else { return }
        let side = ProposedViewSize(width: max(bounds.width - controls.x, 0), height: nil)
        let photo = ProposedViewSize(width: photoWidth ?? bounds.width, height: photoHeight ?? bounds.height)
        let left = bounds.minX + controls.x
        let top = bounds.minY + controls.y
        subviews[0].place(at: CGPoint(x: left, y: top), proposal: side)
        subviews[1].place(at: bounds.origin, proposal: photo)
        subviews[2].place(at: CGPoint(x: left, y: top + subviews[0].sizeThatFits(side).height), proposal: side)
    }
}
