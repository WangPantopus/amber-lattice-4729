import ImageIO
import PDFKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Bytes remain in memory and are rendered without a public URL or a browser.
struct PrivateClaimEvidenceView: View {
    @Environment(\.dismiss) private var dismiss
    @State var model: PrivateClaimEvidenceViewModel
    /// Reviewers open a sheet; the claimant's document route already has navigation.
    var showsDismissButton = true
    @State private var removal: PrivateClaimEvidenceDTO?
    @State private var showFilePicker = false
    @State private var pickerError: String?
    /// The claim has a file to open, for the layout beside it (`fileToOpen`).
    @State private var hasFile = false

    var body: some View {
        if showsDismissButton {
            NavigationStack {
                content
                    .readableColumnBesideFoldWhereAlone()
                    .readableColumn()
                    .navigationTitle("Private claim documents")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Close", systemImage: "xmark") { dismiss() }
                                .accessibilityIdentifier("claimEvidence.close")
                        }
                    }
            }
            // Not over a file that is chosen and not saved yet.
            .keepsTypedWords(model.pendingUpload != nil || model.busy)
            .closesOnEscape(enabled: model.pendingUpload == nil && !model.busy) { dismiss() }
        } else {
            content
        }
    }

    /// On a big screen wide enough, the files stay on the left and the open one fills the rest; elsewhere it opens under
    /// them in the one page.
    private var content: some View {
        BesidePanes(isOn: model.isCurrent && hasFile) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    files(beside: true)
                    reloadButton
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
            }
            .returnsToOpenFile(model.visiblePreview?.record.id)
        } page: { beside in
            if beside {
                openDocument
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        if !model.isCurrent { Text("Your session changed. Reopen the claim to continue.") } else {
                            files(beside: false)
                            if let preview = model.visiblePreview {
                                Divider()
                                Text(preview.record.fileName).font(.headline)
                                filePreview(preview).frame(minHeight: 280)
                                verification(preview)
                                closeButton
                            }
                            reloadButton
                        }
                    }.padding()
                }
            }
        }
        .onChange(of: fileToOpen, initial: true) { _, known in
            if let known { hasFile = known }
        }
        .task { await model.load() }
        .onDisappear { model.retire() }
        .onChange(of: model.isCurrent) { _, current in if !current { model.retire() } }
        .fileImporter(isPresented: $showFilePicker, allowedContentTypes: [.pdf, .plainText, .image]) { result in
            do {
                guard model.mayUpload else { return }
                try model.picked(ClaimPickedFile.read(result.get()))
                pickerError = nil
            } catch { pickerError = error.localizedDescription }
        }
    }

    /// Asked at the document's own Remove.
    private func removalQuestion(_ view: some View, of id: String) -> some View {
        view.confirmationDialog(
            "Remove this pending document?",
            isPresented: DialogPlace.button(id).isPresented($removal),
            titleVisibility: .visible
        ) {
            if let record = removal {
                Button("Remove pending document", role: .destructive) { Task { await model.remove(record) }
                    removal = nil
                }
            }
        } message: { Text("Its private file will be retired. Claim and document history remain.") }
    }

    /// Whether the claim has a file to open; nil while the model talks to the server, when it hides them all. The
    /// layout then stays as it was instead of going to one column and back around each file opened.
    private var fileToOpen: Bool? {
        model.busy ? nil : model.evidence.contains(where: \.available)
    }

    /// What the claim says and can take, then its files.
    @ViewBuilder
    private func files(beside: Bool) -> some View {
        if !showsDismissButton { Text("Private claim documents").font(.headline) }
        Text("Saving a file does not verify it or approve the claim.").font(.subheadline)
        // Beside an empty pane the wait shows there.
        if model.busy, !beside || model.visiblePreview != nil { ProgressView() }
        if let error = model.error { Text(error).foregroundStyle(Theme.Color.error) }
        if let notice = model.notice { Text(notice).accessibilityIdentifier("claimEvidence.notice") }
        if model.pendingVerification, model.visiblePreview == nil {
            Text("The verification result is unknown. Retry the same decision after checking current access.")
            Button("Retry document verification") { Task { await model.verify() } }.disabled(!model.mayVerify)
        }
        if let pickerError { Text(pickerError).foregroundStyle(Theme.Color.error) }
        if model.mayUpload {
            Picker("Document type", selection: $model.selectedDocumentType) {
                ForEach(model.documentOptions) { option in Text(option.label).tag(option.id) }
            }.disabled(model.pendingUpload != nil)
            if let pending = model.pendingUpload {
                Text(pending.file.filename)
                Button("Save or retry this document") { Task { await model.upload() } }
            } else { Button("Choose private document") { showFilePicker = true } }
        }
        if model.evidence.isEmpty, !model.busy, model.error == nil, !model.pendingVerification {
            Text("No documents on this claim yet.")
        }
        ForEach(model.evidence) { record in
            VStack(alignment: .leading, spacing: 8) {
                Text(record.fileName).font(.headline)
                Text(record.state == "retired" ? "Removed · history retained" : record.status.capitalized)
                HStack {
                    if record.available {
                        Button("Open document") { Task { await model.open(record) } }
                            .disabled(model.busy || model.pendingVerification)
                    }
                    if model.mayRetire(record) {
                        Button(record.state == "retired" ? "Retry file cleanup" : "Remove pending file", role: .destructive) {
                            removal = record
                        }
                        .dialogsOpenHere { removalQuestion($0, of: record.id) }
                    }
                }
            }
            .privateHomeFileCard(shown: beside, isOpen: model.visiblePreview?.record.id == record.id)
            .accessibilityIdentifier("claimEvidence.file.\(record.id)")
        }
    }

    /// The open document in its own pane beside the files.
    @ViewBuilder private var openDocument: some View {
        if let preview = model.visiblePreview {
            PrivateHomeFilePane(fileName: preview.record.fileName) {
                closeButton
            } file: {
                filePreview(preview)
                verification(preview)
            }
        } else if model.busy {
            ProgressView().centeredClearOfFold()
        } else {
            PrivateHomeFilePaneNote(words: "Open a document to see it here.")
        }
    }

    private func filePreview(_ preview: PrivateClaimEvidenceViewModel.Preview) -> some View {
        PrivateHomeFilePreview(
            data: preview.bytes,
            mimeType: preview.record.mimeType,
            unavailableMessage: "This document cannot be previewed. Do not verify it until you can inspect its contents."
        )
    }

    @ViewBuilder
    private func verification(_ preview: PrivateClaimEvidenceViewModel.Preview) -> some View {
        if preview.inspection != nil, preview.canRender {
            Toggle(
                "I inspected this document and confirm it supports this claim.",
                isOn: $model.confirmedDocument
            )
            .disabled(model.busy || model.pendingVerification)
            Button(model.pendingVerification ? "Retry document verification" : "Verify this document") {
                Task { await model.verify() }
            }.disabled(!model.mayVerify).accessibilityIdentifier("claimEvidence.verify")
        }
    }

    private var closeButton: some View {
        Button("Close document") { model.closePreview() }.disabled(model.busy || model.pendingVerification)
    }

    private var reloadButton: some View {
        Button("Reload documents") { Task { await model.load() } }
            .disabled(model.busy || model.pendingVerification)
    }
}

struct PrivateHomeFilePreview: View {
    let data: Data
    let mimeType: String
    var unavailableMessage = "This file cannot be previewed."
    var textLimit: Int?
    var body: some View {
        if mimeType == "application/pdf", let document = PDFDocument(data: data) {
            LazyVStack(spacing: 16) {
                ForEach(0..<document.pageCount, id: \.self) { index in
                    if let page = document.page(at: index) {
                        Image(uiImage: page.thumbnail(of: CGSize(width: 1200, height: 1600), for: .mediaBox))
                            .resizable().scaledToFit().accessibilityLabel("Document page \(index + 1)")
                    }
                }
            }
        } else if mimeType == "text/plain", let text = String(data: data, encoding: .utf8) {
            Text(textLimit.map { String(text.prefix($0)) } ?? text).frame(maxWidth: .infinity, alignment: .leading)
            if let textLimit, text.count > textLimit { Text("This preview shows the first \(textLimit) characters.").font(.caption) }
        } else if let image = PrivateClaimImagePreview.decode(data) {
            Image(uiImage: image).resizable().scaledToFit()
        } else { Text(unavailableMessage) }
    }
}

/// Decode only a bounded thumbnail, avoiding full-resolution image allocations.
enum PrivateClaimImagePreview {
    static let maximumPixelSize = 1600

    static func decode(_ data: Data, maximumPixelSize: Int = maximumPixelSize) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceShouldCacheImmediately: true,
                  kCGImageSourceThumbnailMaxPixelSize: maximumPixelSize
              ] as CFDictionary) else { return nil }
        return UIImage(cgImage: image)
    }
}
