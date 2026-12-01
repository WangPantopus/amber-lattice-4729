package app.pantopus.android.ui.screens.feed.reinvented.after

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.reinvented.PinboardDto
import app.pantopus.android.data.api.models.reinvented.PinboardPieceDto
import app.pantopus.android.data.api.models.reinvented.shownPinboard
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.pulse.TogetherRepository
import app.pantopus.android.ui.screens.feed.reinvented.window.LocalMomentWindow
import app.pantopus.android.ui.screens.feed.reinvented.window.ReinventedWindow
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/*
 * Pinboards ("Pulse, reinvented" phase 3, PHASE-3 piece 3; CONTRACT 8i; iPhone's `MomentPinboard.swift`, the web's
 * `pinboard/Pinboard.tsx`): add your piece to a shared prompt, such as "Best fall tree on your walk". A pinboard is its
 * first photo and the pieces people add for a week, one each; it stays. In Pulse it is one row ("Pinboard · 4 pieces")
 * that opens the board; in the viewer a chip opens it too. "Add your piece" opens the Studio with the prompt in its
 * drawer. A tap on a piece plays it in today's viewer, and closing the viewer returns to the board (LEAD-8, 10:37; as the
 * iPhone's #5287 and the web's #5286). Only while the switch is on (a Moment carries `pinboard` only then).
 */

/** The pinboard open, from Pulse ([fromList]) or over the viewer ([inViewer]), one at a time: the start's id. */
internal object MomentPinboardState {
    val fromList = mutableStateOf<String?>(null)
    val inViewer = mutableStateOf<String?>(null)

    /** A piece asked to play (its Moment's id); Pulse reads it and plays it, the board staying open under the viewer. */
    val piece = mutableStateOf<String?>(null)

    /** A piece that has ended (its id): it opens as its kept card over the board, never "isn't there" (LEAD-9, 11-28). */
    val keptPiece = mutableStateOf<String?>(null)

    /** A piece tapped on [boardId]'s board: the board is Pulse's own from here, so closing the viewer comes back to it. */
    fun openPiece(
        boardId: String,
        pieceId: String,
    ) {
        inViewer.value = null
        fromList.value = boardId
        piece.value = pieceId
    }

    /** A Moment of a pinboard opens the board; anything else opens as before (false). */
    fun opens(moment: MomentDto): Boolean {
        val board = moment.shownPinboard ?: return false
        if (!ReinventedWindow.openBoardIfHosted(board.startId)) fromList.value = board.startId
        return true
    }

    /** "Add your piece": the board closes, then the Studio opens over Pulse with the prompt in its drawer. */
    fun addPiece(board: PinboardDto) {
        fromList.value = null
        inViewer.value = null
        TogetherStudio.openFor(TogetherStudio.Context.PinboardPiece(board.startId, board.prompt))
    }
}

data class MomentPinboardUi(
    val id: String? = null,
    val board: PinboardDto? = null,
    val failed: Boolean = false,
    /** A piece that could not open: the line under the pieces. */
    val pieceProblem: String? = null,
)

@HiltViewModel
class MomentPinboardViewModel
    @Inject
    constructor(
        private val repository: TogetherRepository,
        private val moments: MomentsRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(MomentPinboardUi())
        val ui: StateFlow<MomentPinboardUi> = _ui.asStateFlow()

        fun read(id: String) {
            val loading = MomentPinboardUi(id = id)
            _ui.value = loading
            viewModelScope.launch {
                val answer = repository.pinboard(id)
                if (_ui.value != loading) return@launch
                _ui.value =
                    when (answer) {
                        is NetworkResult.Success -> MomentPinboardUi(id = id, board = answer.data)
                        is NetworkResult.Failure -> MomentPinboardUi(id = id, failed = true)
                    }
            }
        }

        /** A live piece plays in the viewer. The board decides which ended pieces are still kept. */
        suspend fun openPiece(
            boardId: String,
            pieceId: String,
            onOpen: (MomentDto) -> Unit,
        ) {
            _ui.update { it.copy(pieceProblem = null) }
            when (val answer = moments.moment(pieceId)) {
                is NetworkResult.Success -> onOpen(answer.data)
                is NetworkResult.Failure ->
                    if (answer.error.code == HTTP_GONE || answer.error.serverCode == "MOMENT_ENDED") {
                        openKeptPiece(boardId, pieceId)
                    } else {
                        _ui.update { it.copy(pieceProblem = PIECE_GONE) }
                    }
            }
        }

        private suspend fun openKeptPiece(
            boardId: String,
            pieceId: String,
        ) {
            // The Moment read also says “ended” after its author removes it. Use the current board for the card.
            when (val answer = repository.pinboard(boardId)) {
                is NetworkResult.Success -> {
                    val board = answer.data
                    val present = board.pieces.any { it.id == pieceId }
                    _ui.value = MomentPinboardUi(id = boardId, board = board, pieceProblem = if (present) null else PIECE_GONE)
                    MomentPinboardState.keptPiece.value = pieceId.takeIf { present }
                }
                is NetworkResult.Failure -> _ui.value = MomentPinboardUi(id = boardId, failed = true)
            }
        }

        private companion object {
            const val HTTP_GONE = 410
            const val PIECE_GONE = "This piece isn’t there any more."
        }
    }

/**
 * Pulse's list opens a pinboard here (`ReinventedPulseScreen`), and a piece asked from any board plays through
 * [onOpenPiece] (today's viewer, as the piece itself), the board waiting under it.
 */
@Composable
fun MomentPinboardListSheet(
    onOpenPiece: (MomentDto) -> Unit,
    viewModel: MomentPinboardViewModel = hiltViewModel(),
) {
    val id = MomentPinboardState.fromList.value ?: return
    val asked = MomentPinboardState.piece.value
    LaunchedEffect(id, asked) {
        val pieceId = asked ?: return@LaunchedEffect
        try {
            viewModel.openPiece(id, pieceId, onOpenPiece)
        } finally {
            if (MomentPinboardState.piece.value == pieceId) MomentPinboardState.piece.value = null
        }
    }
    MomentPinboardSheet(
        id,
        onAdd = MomentPinboardState::addPiece,
        onPiece = { piece -> MomentPinboardState.openPiece(id, piece.id) },
        viewModel = viewModel,
    ) { MomentPinboardState.fromList.value = null }
}

/**
 * In the viewer's chip row: "Pinboard · 4 pieces", opening the board over the viewer (which holds still meanwhile).
 * [onClose] closes the viewer before "Add your piece" opens the Studio.
 */
@Composable
internal fun MomentPinboardChip(
    moment: MomentDto,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val board = moment.shownPinboard ?: return
    DisposableEffect(moment.id) { onDispose { MomentPinboardState.inViewer.value = null } }
    val windowed = LocalMomentWindow.current
    val spoken = "${board.tag}. Opens the pinboard"
    Row(
        modifier =
            modifier
                .clip(RoundedCornerShape(percent = 50))
                .background(Color.Black.copy(alpha = 0.45f))
                .border(1.dp, Color.White.copy(alpha = 0.35f), RoundedCornerShape(percent = 50))
                .clickable(role = Role.Button) {
                    if (!windowed || !ReinventedWindow.openBoardIfHosted(board.startId)) MomentPinboardState.inViewer.value = board.startId
                }
                .padding(horizontal = 12.dp, vertical = 6.dp)
                .testTag("moments.viewer.pinboard")
                .semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.LayoutGrid, contentDescription = null, size = 15.dp, tint = Color.White)
        Text(board.tag, color = Color.White, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
    }
    val open = MomentPinboardState.inViewer.value ?: return
    MomentPinboardSheet(
        open,
        onAdd = { found ->
            onClose()
            MomentPinboardState.addPiece(found)
        },
        // The viewer closes; Pulse then plays the piece over the board (which waits under it).
        onPiece = { piece ->
            onClose()
            MomentPinboardState.openPiece(open, piece.id)
        },
    ) { MomentPinboardState.inViewer.value = null }
}

/** The same board and authorized pieces, hosted by a wide Pulse window. */
@Composable
internal fun MomentPinboardWindowPage(
    id: String,
    onOpenPiece: (MomentDto) -> Unit,
    onAdd: (PinboardDto) -> Unit,
    viewModel: MomentPinboardViewModel = hiltViewModel(),
) {
    val scope = rememberCoroutineScope()
    MomentPinboardSheet(
        id,
        onAdd,
        onPiece = { piece -> scope.launch { viewModel.openPiece(id, piece.id, onOpenPiece) } },
        viewModel = viewModel,
        windowed = true,
        onDismiss = ReinventedWindow::close,
    )
}

/** The board: its prompt, who started it, its pieces newest first, and "Add your piece" while the reader may. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MomentPinboardSheet(
    id: String,
    onAdd: (PinboardDto) -> Unit,
    onPiece: (PinboardPieceDto) -> Unit,
    viewModel: MomentPinboardViewModel = hiltViewModel(),
    windowed: Boolean = false,
    onDismiss: () -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LaunchedEffect(id) { viewModel.read(id) }
    // A kept card left open never comes back with the next board.
    DisposableEffect(id) { onDispose { MomentPinboardState.keptPiece.value = null } }
    val board = ui.board.takeIf { ui.id == id }
    PinboardSurface(windowed, "together.pinboard", onDismiss) {
        val kept = MomentPinboardState.keptPiece.value?.let { id -> board?.pieces?.firstOrNull { it.id == id } }
        if (windowed && board != null && kept != null) {
            val back = { MomentPinboardState.keptPiece.value = null }
            BackHandler(onBack = back)
            MomentPinboardKeptPiece(kept, board.prompt, windowed = true, onClose = back)
            return@PinboardSurface
        }
        Column(
            modifier =
                Modifier
                    .keepsSheetStill()
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s5)
                    .navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            BoardHeader(board)
            when {
                board == null -> BoardNote(if (ui.failed && ui.id == id) "This pinboard couldn’t load." else "Loading…")
                else -> {
                    Pieces(board.pieces, onPiece)
                    ui.pieceProblem?.let { BoardNote(it) }
                    // An ended piece: its kept card, over the board (as the iPhone's #5342).
                    kept?.let { piece -> MomentPinboardKeptPiece(piece, board.prompt) { MomentPinboardState.keptPiece.value = null } }
                    if (board.canAdd) {
                        AddButton { onAdd(board) }
                    } else {
                        BoardNote(if (board.open) "You’ve added your piece." else "This pinboard has closed.")
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PinboardSurface(
    windowed: Boolean,
    tag: String,
    onDismiss: () -> Unit,
    content: @Composable () -> Unit,
) {
    if (windowed) {
        Box(Modifier.fillMaxWidth().testTag(tag)) { content() }
    } else {
        ModalBottomSheet(
            onDismissRequest = onDismiss,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = PantopusColors.appBg,
            modifier = Modifier.testTag(tag),
        ) {
            content()
        }
    }
}

@Composable
private fun BoardHeader(board: PinboardDto?) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            "PINBOARD",
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.primary600,
        )
        Text(
            board?.prompt ?: "…",
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() }.testTag("together.pinboard.prompt"),
        )
        if (board != null) {
            Text(
                board.subtitle(),
                fontSize = 13.5.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.testTag("together.pinboard.subtitle"),
            )
        }
    }
}

/** The pieces, two to a row, each clipped to its cell, with whose it is. */
@Composable
private fun Pieces(
    pieces: List<PinboardPieceDto>,
    onPiece: (PinboardPieceDto) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("together.pinboard.pieces")) {
        pieces.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth()) {
                pair.forEach { piece ->
                    val whose = piece.author?.name ?: "Someone"
                    Column(
                        modifier =
                            Modifier
                                .weight(1f)
                                .clickable(role = Role.Button, onClickLabel = "Play") { onPiece(piece) }
                                .testTag("together.pinboard.piece.${piece.id}")
                                .semantics(mergeDescendants = true) { contentDescription = "$whose’s piece" },
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .height(PIECE_HEIGHT.dp)
                                .clip(RoundedCornerShape(Radii.md))
                                .background(PantopusColors.appSurfaceRaised),
                        ) {
                            AsyncImage(
                                model = piece.picture,
                                contentDescription = null,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize(),
                            )
                        }
                        Text(
                            whose,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = PantopusColors.appTextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun AddButton(onClick: () -> Unit) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(percent = 50))
                .background(PantopusColors.primary600)
                .clickable(role = Role.Button, onClick = onClick)
                .testTag("together.pinboard.add"),
        contentAlignment = Alignment.Center,
    ) {
        Text("Add your piece", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun BoardNote(words: String) {
    Text(words, fontSize = 14.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.testTag("together.pinboard.note"))
}

private const val PIECE_HEIGHT = 180
