import SwiftUI
import UniformTypeIdentifiers

struct HomeTaskMediaView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State var model: HomeTaskMediaViewModel
    @State private var isVisible = false
    @State private var showPicker = false
    @State private var pickerRevision = 0
    @State private var pickerError: String?
    @State private var removal: HomeTaskMediaDTO?
    /// The task has a file to open, for the layout beside it (`fileToOpen`).
    @State private var hasFile = false

    var body: some View {
        NavigationStack {
            // On a big screen wide enough, the files stay on the left and the open one fills the rest; elsewhere it
            // opens under them in the one page.
            BesidePanes(isOn: model.isActive && hasFile) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        attachments(beside: true)
                        reloadButton
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding()
                }
                .returnsToOpenFile(model.visiblePreview?.record.id)
            } page: { beside in
                if beside {
                    openAttachment
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            if !model.isCurrent {
                                Text("Your session changed. Reopen the task to continue.")
                            } else if !model.isActive {
                                Text("Attachment content is hidden.")
                            } else {
                                content
                            }
                        }.padding()
                    }
                }
            }
            .readableColumnBesideFoldWhereAlone()
            .readableColumn()
            .navigationTitle("Private attachments")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
            .accessibilityIdentifier("homeTaskMedia")
            .onChange(of: fileToOpen, initial: true) { _, known in
                if let known { hasFile = known }
            }
            .onAppear { isVisible = true }
            .task { await model.activate(ifCurrent: model.activationRevision) }
            .onDisappear { isVisible = false
                model.suspend()
            }
            .onChange(of: scenePhase) { _, phase in
                guard isVisible else { return }
                if phase == .active { activate() } else { model.suspend() }
            }
            .onChange(of: model.isCurrent) { _, current in if !current { model.retire() } }
            .fileImporter(isPresented: $showPicker, allowedContentTypes: [.pdf, .plainText, .image]) { result in
                guard isVisible, model.isCurrent else { return }
                do { try model.picked(ClaimPickedFile.read(result.get()), revision: pickerRevision)
                    pickerError = nil
                } catch { pickerError = error.localizedDescription }
            }
        }
        // Not over a file that is chosen and not saved yet.
        .keepsTypedWords(model.pendingUpload != nil || model.busy)
        .closesOnEscape(enabled: model.pendingUpload == nil && !model.busy) { dismiss() }
    }

    /// Asked at the attachment's own Remove.
    private func removalQuestion(_ view: some View, of id: String) -> some View {
        view.confirmationDialog(
            "Remove this attachment?",
            isPresented: DialogPlace.button(id).isPresented($removal),
            titleVisibility: .visible
        ) {
            if let record = removal {
                Button("Remove attachment", role: .destructive) {
                    removal = nil
                    Task { await model.remove(record) }
                }
            }
        } message: { Text("The private file will be removed. Its history remains.") }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 16) {
            attachments(beside: false)
            if let preview = model.visiblePreview, let mime = preview.record.mimeType {
                Divider()
                Text(preview.record.fileName).font(.headline)
                PrivateHomeFilePreview(data: preview.bytes, mimeType: mime, textLimit: 200_000).frame(minHeight: 280)
                closeButton
            }
            reloadButton
        }
    }

    /// The open attachment in its own pane beside the files.
    @ViewBuilder private var openAttachment: some View {
        if let preview = model.visiblePreview, let mime = preview.record.mimeType {
            PrivateHomeFilePane(fileName: preview.record.fileName) {
                closeButton
            } file: {
                PrivateHomeFilePreview(data: preview.bytes, mimeType: mime, textLimit: 200_000)
            }
        } else if model.busy {
            ProgressView().centeredClearOfFold()
        } else {
            PrivateHomeFilePaneNote(words: "Open an attachment to see it here.")
        }
    }

    /// Whether the task has a file to open; nil while the model talks to the server, when it hides them all. The
    /// layout then stays as it was instead of going to one column and back around each file opened.
    private var fileToOpen: Bool? {
        model.busy ? nil : model.media.contains(where: \.available)
    }

    private var closeButton: some View {
        Button("Close preview") { model.closePreview()
            Task { await model.load() }
        }
    }

    private var reloadButton: some View {
        Button("Reload attachments") { Task { await model.load() } }.disabled(model.busy)
    }

    /// What the task can take, then its files.
    private func attachments(beside: Bool) -> some View {
        Group {
            Text("PDF, text or supported images up to 25 MB. Files stay private to people with current task access.")
                .font(.subheadline)
            // Beside an empty pane the wait shows there.
            if model.busy, !beside || model.visiblePreview != nil { ProgressView() }
            if let error = model.error { Text(error).foregroundStyle(Theme.Color.error) }
            if let notice = model.notice { Text(notice).accessibilityIdentifier("homeTaskMedia.notice") }
            if let pickerError { Text(pickerError).foregroundStyle(Theme.Color.error) }
            if model.mayChoose {
                Button("Choose attachment") {
                    pickerRevision = model.activationRevision
                    showPicker = true
                }.accessibilityIdentifier("homeTaskMedia.choose")
            }
            if let pending = model.pendingUpload {
                Text("Selected: \(pending.file.filename)")
                Text(
                    "Retry this same file until upload is confirmed. After leaving the task, reopen attachments to check its status."
                )
                .font(.caption)
                if model.mayAcknowledgeRemovedUpload {
                    Text("The server confirms this upload was removed. Clear its saved request before choosing another file.")
                    Button("Clear removed upload request") { Task { await model.acknowledgeRemovedUpload(id: pending.id) } }
                        .accessibilityIdentifier("homeTaskMedia.clearRemovedUpload")
                } else {
                    Button("Save or retry this attachment") { Task { await model.upload(id: pending.id) } }
                        .disabled(!model.mayRetryUpload).accessibilityIdentifier("homeTaskMedia.retryUpload")
                }
                if model.mayDiscardUnsent { Button("Discard unsubmitted file") { model.discardUnsent(id: pending.id) } }
            }
            if model.pendingRemoval != nil {
                Text("Removal is unconfirmed. Retry removal of the same attachment.")
                Button("Retry attachment removal") { Task { await model.retryRemoval() } }
                    .disabled(!model.mayRetryRemoval)
            }
            ForEach(files(beside: beside)) { record in
                VStack(alignment: .leading, spacing: 8) {
                    Text(record.fileName).font(.headline)
                    Text(status(record)).font(.subheadline)
                    if record.available {
                        Button("Open attachment") { Task { await model.open(record) } }.disabled(model.busy)
                    }
                    if model.mayRemove(record) {
                        Button(record.cleanupPending == true ? "Retry file cleanup" : "Remove attachment", role: .destructive) {
                            removal = record
                        }
                        .dialogsOpenHere { removalQuestion($0, of: record.id) }
                    }
                }
                .privateHomeFileCard(shown: beside, isOpen: model.visiblePreview?.record.id == record.id)
                .accessibilityIdentifier("homeTaskMedia.file.\(record.id)")
            }
        }
    }

    /// The task's files; in one column an open file's own entry stands alone above it.
    private func files(beside: Bool) -> [HomeTaskMediaDTO] {
        guard !beside, let open = model.visiblePreview?.record else { return model.media }
        return [open]
    }

    private func status(_ record: HomeTaskMediaDTO) -> String {
        switch record.state {
        case "legacy": "Older attachment unavailable. Verified reupload is required."
        case "reserved": "Upload incomplete. Retry the original selected file, or remove this reservation before choosing it again."
        case "retired": record.cleanupPending == true ? "Hidden · private file cleanup needs a retry" : "Removed · history retained"
        default: "Private file · \(ByteCountFormatter.string(fromByteCount: Int64(record.fileSize), countStyle: .file))"
        }
    }

    private func activate() {
        let revision = model.activationRevision
        Task {
            guard isVisible, scenePhase == .active else { return }
            await model.activate(ifCurrent: revision)
        }
    }
}
