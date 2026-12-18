@file:Suppress("LongMethod", "TooManyFunctions", "MagicNumber", "LongParameterList")

package app.pantopus.android.ui.screens.profile.sources

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.profile.HandshakeMet
import app.pantopus.android.data.profile.HandshakeOffer
import app.pantopus.android.data.profile.HandshakePerson
import app.pantopus.android.data.profile.MyHandshakes
import app.pantopus.android.data.profile.ProfileHandshakeRepository
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.QrCameraPreview
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.mailbox.cards.activity
import app.pantopus.android.ui.screens.profile.profileLargeText
import app.pantopus.android.ui.screens.scheduling.bookingpage.QrCanvas
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.SubcomposeAsyncImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

// The handshake (CONTRACT P4.2, boards 18 and 19) from this phone's side. The sheet opens showing a code at once; the
// other phone reads it when the two are held together (HandshakeTouch.kt) or with its camera, or "Scan their code" reads
// theirs. Both phones read the offer every 2 seconds while the sheet is open: the code turns over every 20 seconds, and
// each side sees the other say yes. Both yeses within two minutes make it. Nothing is read about where the phones are.

sealed interface HandshakePhase {
    data object Starting : HandshakePhase

    data class Offer(
        val offer: HandshakeOffer,
    ) : HandshakePhase

    /** The server's own sentence (a refusal, or a failed read), and whether trying again can help. */
    data class Failed(
        val message: String,
        val retry: Boolean,
    ) : HandshakePhase
}

data class HandshakeState(
    val phase: HandshakePhase = HandshakePhase.Starting,
    val working: Boolean = false,
    val problem: String? = null,
    /** The camera is open over the code. */
    val scanning: Boolean = false,
    /** Undo went through in the made view. */
    val undone: Boolean = false,
) {
    val offer: HandshakeOffer? get() = (phase as? HandshakePhase.Offer)?.offer
}

@HiltViewModel
class ProfileHandshakeViewModel
    @Inject
    constructor(
        private val handshakes: ProfileHandshakeRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(HandshakeState())
        val state: StateFlow<HandshakeState> = _state.asStateFlow()

        /** Bumped when a handshake was made or undone: the page under the sheet reads itself again. */
        private val _changed = MutableStateFlow(0)
        val changed: StateFlow<Int> = _changed.asStateFlow()

        private var withUserId: String? = null
        private var polling: Job? = null
        private var started = false

        /**
         * An unfinished handshake this person is already part of comes back (the app was closed mid-way); otherwise
         * this phone starts showing a new code. [with] (from someone's page): only that person can read it.
         */
        fun open(with: String?) {
            if (started) return
            started = true
            withUserId = with
            _state.value = HandshakeState()
            viewModelScope.launch {
                val open = (handshakes.mine() as? NetworkResult.Success)?.data?.open
                if (open != null && open.state !in NOT_RESUMED) show(open) else startNow()
            }
        }

        /** Shows a new code (it ends this phone's earlier unfinished ones). */
        fun start() {
            viewModelScope.launch { startNow() }
        }

        private suspend fun startNow() {
            _state.update { it.copy(phase = HandshakePhase.Starting, problem = null, undone = false) }
            when (val result = handshakes.start(withUserId)) {
                is NetworkResult.Success -> show(result.data)
                is NetworkResult.Failure ->
                    _state.update {
                        it.copy(
                            phase =
                                when (result.error) {
                                    // The server's one answer for "you two can't" (their switch, a block, a business):
                                    // no "Start again", which would only get the same.
                                    NetworkError.NotFound -> HandshakePhase.Failed(CANNOT, retry = false)
                                    is NetworkError.ClientError -> HandshakePhase.Failed(result.error.message, retry = false)
                                    else -> HandshakePhase.Failed("Couldn't start a handshake. Try again.", retry = true)
                                },
                        )
                    }
            }
        }

        fun setScanning(on: Boolean) = _state.update { it.copy(scanning = on, problem = null) }

        /** The code read off the other phone, exactly as scanned, or as it came when the phones were held together. */
        fun read(
            code: String,
            touched: Boolean = false,
        ) {
            val text = code.trim()
            if (text.isEmpty() || _state.value.working) return
            _state.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                when (val result = handshakes.read(text)) {
                    is NetworkResult.Success -> {
                        // This phone's own code, shown while it scanned theirs, is no longer needed.
                        _state.value.offer?.takeIf { it.role == SHOWER && it.id != result.data.id }?.let { stopUnfinished(it.id) }
                        _state.update { it.copy(working = false, scanning = false) }
                        show(result.data)
                    }
                    is NetworkResult.Failure ->
                        _state.update {
                            it.copy(working = false, problem = sentence(result.error, if (touched) TOUCH_FAILED else CODE_FAILED))
                        }
                }
            }
        }

        /** The reader's "We met", or the shower's "Yes". */
        fun sayYes() {
            val offer = _state.value.offer ?: return
            if (_state.value.working) return
            _state.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                when (val result = handshakes.sayYes(offer.id)) {
                    is NetworkResult.Success -> {
                        _state.update { it.copy(working = false) }
                        show(result.data)
                    }
                    is NetworkResult.Failure ->
                        if (result.error == NetworkError.NotFound) {
                            // The shower gets the server's "you two can't" (a block, a switch or the day's limit since
                            // the code was read); the reader, a handshake that is gone. Saying yes again only gets the
                            // same, so it ends here, for the other phone too.
                            close()
                            _state.update {
                                it.copy(
                                    working = false,
                                    phase =
                                        if (offer.role == SHOWER) {
                                            HandshakePhase.Failed(CANNOT, retry = false)
                                        } else {
                                            HandshakePhase.Failed(ENDED_WORDS, retry = true)
                                        },
                                )
                            }
                        } else {
                            _state.update { it.copy(working = false, problem = sentence(result.error, "Couldn't say yes. Try again.")) }
                        }
                }
            }
        }

        /** "Undo" within 24 hours of it being made: gone with no trace for either person. */
        fun undo() {
            val met = _state.value.offer?.met ?: return
            if (_state.value.working) return
            _state.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                when (val result = handshakes.stop(met.id, unfinished = false)) {
                    is NetworkResult.Success -> {
                        _state.update { it.copy(working = false, undone = true) }
                        _changed.update { it + 1 }
                    }
                    is NetworkResult.Failure ->
                        _state.update { it.copy(working = false, problem = sentence(result.error, "Couldn't undo it. Try again.")) }
                }
            }
        }

        /** The sheet went away ("Not now", Done, Back): no more reading, and an unfinished one stops for both phones. */
        fun close() {
            polling?.cancel()
            polling = null
            val offer = _state.value.offer ?: return
            if (offer.state != ProfileHandshakeRepository.MADE && offer.state != ProfileHandshakeRepository.ENDED) {
                stopUnfinished(offer.id)
            }
        }

        override fun onCleared() {
            close()
        }

        /**
         * Stops a handshake that isn't made yet, for both phones, and says that is all it means: the plain DELETE undoes
         * a made one, and what this phone last read can be two seconds old (the other person's Yes may just have made it).
         */
        private fun stopUnfinished(id: String) {
            viewModelScope.launch(NonCancellable) { handshakes.stop(id, unfinished = true) }
        }

        private fun show(offer: HandshakeOffer) {
            val wasMade = _state.value.offer?.state == ProfileHandshakeRepository.MADE
            _state.update { s ->
                // Someone read this phone's own code while its camera was open: what to do next is under the scanner.
                val read = offer.role == SHOWER && (offer.state == READ || offer.state == WAITING_FOR_YOU)
                s.copy(phase = HandshakePhase.Offer(offer), scanning = s.scanning && !read)
            }
            if (offer.state == ProfileHandshakeRepository.MADE && !wasMade) _changed.update { it + 1 }
            if (offer.state == ProfileHandshakeRepository.MADE || offer.state == ProfileHandshakeRepository.ENDED) {
                polling?.cancel()
                polling = null
            } else {
                poll()
            }
        }

        /** Reads the offer every 2 seconds while it is in progress. */
        private fun poll() {
            if (polling?.isActive == true) return
            polling =
                viewModelScope.launch {
                    while (true) {
                        delay(POLL_MS)
                        val current = _state.value.offer ?: return@launch
                        val result = handshakes.get(current.id)
                        // The offer changed while this was asked (a code was read, a yes was said): the answer is
                        // about the one before; the one held now is read next.
                        if (_state.value.offer != current) continue
                        when (result) {
                            is NetworkResult.Success -> {
                                polling = null
                                show(result.data)
                                return@launch
                            }
                            is NetworkResult.Failure ->
                                if (result.error == NetworkError.NotFound) {
                                    // An ended offer answers once more as ended, then 404: it is over.
                                    polling = null
                                    _state.update { it.copy(phase = HandshakePhase.Failed(ENDED_WORDS, retry = true)) }
                                    return@launch
                                }
                        }
                    }
                }
        }

        private fun sentence(
            error: NetworkError,
            otherwise: String,
        ): String = (error as? NetworkError.ClientError)?.message ?: otherwise

        companion object {
            const val SHOWER = "shower"
            const val READER = "reader"
            const val READ = "read"
            const val WAITING_FOR_YOU = "waiting_for_you"
            const val WAITING_FOR_THEM = "waiting_for_them"
            private const val POLL_MS = 2_000L

            /** An open handshake comes back unless it only shows a code (a new one is shown instead) or it ended. */
            private val NOT_RESUMED = setOf(null, ProfileHandshakeRepository.SHOWING, ProfileHandshakeRepository.ENDED)
            private const val CODE_FAILED = "That code didn't work. Ask them to show it again."
            private const val TOUCH_FAILED = "That didn't work. Hold your phones together again, or use the code."
            private const val CANNOT = "You can't shake hands here."
            private const val ENDED_WORDS = "This handshake ended. Start again."
        }
    }

/**
 * "Shake hands" (boards 18 and 19), over the page. This phone shows a code at once; the other person's camera reads
 * it, or "Scan their code" reads theirs. The one who read sees who they are about to shake hands with and taps "We
 * met"; the one who showed sees them and taps "Yes". Made, it says what is kept and who sees it, with Undo for 24 hours.
 * [onChanged] reads the page again (made, or undone).
 */
@Composable
internal fun ProfileHandshakeSheet(
    session: String,
    withUserId: String?,
    /** The viewer's own face, beside the other person's once it is made (board 19). */
    me: HandshakeFace?,
    onChanged: () -> Unit,
    onClose: () -> Unit,
) {
    val vm: ProfileHandshakeViewModel = hiltViewModel(key = "handshake-$session")
    LaunchedEffect(session) { vm.open(withUserId) }
    val s by vm.state.collectAsStateWithLifecycle()
    val changed by vm.changed.collectAsStateWithLifecycle()
    LaunchedEffect(changed) { if (changed > 0) onChanged() }
    val close: () -> Unit = {
        vm.close()
        onClose()
    }
    // Turning the phone takes the sheet away for a moment; only leaving it ends the handshake.
    val activity = LocalContext.current.activity()
    DisposableEffect(Unit) { onDispose { if (activity?.isChangingConfigurations != true) vm.close() } }
    BackHandler {
        if (s.scanning) vm.setScanning(false) else close()
    }
    val made = s.offer?.state == ProfileHandshakeRepository.MADE
    var asking by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.handshake")) {
        SheetBar(
            scanning = s.scanning,
            done = made || s.undone,
            onBack = { if (s.scanning) vm.setScanning(false) else close() },
        )
        if (s.scanning) {
            HandshakeScanner(state = s, onCode = { vm.read(it) })
            return@Column
        }
        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .imePadding()
                .navigationBarsPadding()
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            // Over a code it comes first: two people holding their phones together look at the top of the screen.
            val showing = s.offer?.state == ProfileHandshakeRepository.SHOWING
            if (showing) Problem(s.problem)
            when (val phase = s.phase) {
                HandshakePhase.Starting -> {
                    Shimmer(width = 200.dp, height = 28.dp)
                    Shimmer(height = 260.dp, cornerRadius = 20.dp, modifier = Modifier.fillMaxWidth())
                }
                is HandshakePhase.Failed -> {
                    Text(phase.message, style = SourcesType.body.copy(fontSize = SourcesType.title.fontSize))
                    if (phase.retry) PrimaryButton(title = "Start again", onClick = vm::start, modifier = Modifier.fillMaxWidth())
                    ScanButton(onClick = { vm.setScanning(true) })
                }
                is HandshakePhase.Offer -> OfferContent(phase.offer, s, vm, me, onDone = close)
            }
            if (!showing) Problem(s.problem)
        }
        // Made: Undo (it asks first) beside Done, as the web's handshake sheet ends.
        val met = s.offer?.met?.takeIf { made && !s.undone }
        met?.let { MetFooter(it, working = s.working, onTakeBack = { asking = true }, onDone = close) }
    }
    if (asking) {
        s.offer?.met?.let { m ->
            TakeBackDialog(
                met = m,
                onConfirm = {
                    asking = false
                    vm.undo()
                },
                onDismiss = { asking = false },
            )
        }
    }
}

/** What went wrong, in the server's words or this app's; read out when it appears. */
@Composable
private fun Problem(text: String?) {
    text ?: return
    Text(
        text,
        style = SourcesType.secondary.copy(color = PantopusColors.error),
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("profileSources.handshake.problem"),
    )
}

@Composable
private fun OfferContent(
    offer: HandshakeOffer,
    s: HandshakeState,
    vm: ProfileHandshakeViewModel,
    me: HandshakeFace?,
    onDone: () -> Unit,
) {
    val first = offer.them?.firstName ?: "They"
    when (offer.state) {
        ProfileHandshakeRepository.SHOWING ->
            Showing(offer, me, onScan = { vm.setScanning(true) }, onTouch = { vm.read(it, touched = true) })
        ProfileHandshakeViewModel.READ ->
            if (offer.role == ProfileHandshakeViewModel.READER) {
                Confirm(
                    offer.them,
                    ask = "Is this who you're with?",
                    yes = "We met",
                    working = s.working,
                    onYes = vm::sayYes,
                    onNo = onDone,
                )
            } else {
                Waiting("Someone read your code. Waiting for them to say yes.")
            }
        ProfileHandshakeViewModel.WAITING_FOR_YOU ->
            Confirm(offer.them, ask = "$first says you met. Did you?", yes = "Yes", working = s.working, onYes = vm::sayYes, onNo = onDone)
        ProfileHandshakeViewModel.WAITING_FOR_THEM -> {
            Person(offer.them)
            Waiting("Waiting for $first to say yes on their phone.")
        }
        ProfileHandshakeRepository.MADE ->
            offer.met?.let {
                if (s.undone) {
                    Text(
                        "Undone. Nothing of it is kept, for either of you.",
                        style = SourcesType.body.copy(fontSize = SourcesType.title.fontSize),
                    )
                    PrimaryButton(title = "Done", onClick = onDone, modifier = Modifier.fillMaxWidth())
                } else {
                    MetDetail(it, me)
                }
            }
        else -> {
            Text("This handshake ended. Start again.", style = SourcesType.body.copy(fontSize = SourcesType.title.fontSize))
            PrimaryButton(title = "Start again", onClick = vm::start, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** The sheet's bar: Not now (Done once made, Back over the camera) and its title. */
@Composable
private fun SheetBar(
    scanning: Boolean,
    done: Boolean,
    onBack: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(
            onClick = onBack,
            modifier = Modifier.heightIn(min = 48.dp).widthIn(min = 96.dp).testTag("profileSources.handshake.close"),
        ) {
            Text(
                when {
                    scanning -> "Back"
                    done -> "Done"
                    else -> "Not now"
                },
                style = SourcesType.link,
            )
        }
        Text(
            if (scanning) "Scan their code" else "Handshake",
            style = SourcesType.title,
            textAlign = TextAlign.Center,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        Box(Modifier.size(width = 96.dp, height = 48.dp))
    }
}

// ── showing a code (board 18) ──────────────────────────────────────────────────

@Composable
private fun Showing(
    offer: HandshakeOffer,
    me: HandshakeFace?,
    onScan: () -> Unit,
    /** The other phone's code, read by holding the two together. */
    onTouch: (String) -> Unit,
) {
    val touch = rememberHandshakeTouch()
    var large by rememberSaveable { mutableStateOf(false) }
    if (touch == HandshakeTouch.Ready) HandshakeTouching(code = offer.code, onCode = onTouch)
    if (touch == HandshakeTouch.Ready && !large) {
        HoldTogether(me)
        offer.code?.let { code -> CodeBeside(onLarger = { large = true }) { ShownCode(code, it, padding = 0, corner = 8) } }
        TimeLeft(offer)
    } else {
        if (touch == HandshakeTouch.Off) NfcIsOff()
        Text("Show this code", style = SourcesType.h3, modifier = Modifier.semantics { heading() })
        Words("Each of you confirms on your own phone. Pantopus keeps that you met, the day and the city, and nothing else.")
        offer.code?.let { ShownCode(it, Modifier.fillMaxWidth()) }
        TimeLeft(offer)
        Words("The other person points a camera at it. It works for two minutes, and only while you are side by side.")
    }
    ScanButton(onClick = onScan)
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(PantopusColors.appSurfaceSunken).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Note(PantopusIcon.ShieldCheck, "A handshake is Seen: both phones were in the same place and both people said yes.")
        Note(PantopusIcon.Home, "Both of you need a verified home. That is what makes it count.")
    }
}

/** On white so any camera reads it. Drawn exactly as sent. */
@Composable
private fun ShownCode(
    code: String,
    modifier: Modifier,
    padding: Int = 16,
    corner: Int = 20,
) {
    Box(
        modifier
            .aspectRatio(1f)
            .clip(RoundedCornerShape(corner.dp))
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(corner.dp))
            .padding(padding.dp)
            .clearAndSetSemantics { contentDescription = "Your handshake code. The other person points their camera at it." }
            .testTag("profileSources.handshake.code"),
    ) {
        QrCanvas(url = code, modifier = Modifier.fillMaxSize())
    }
}

@Composable
private fun TimeLeft(offer: HandshakeOffer) {
    offer.endsAt?.let { ends ->
        var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
        LaunchedEffect(ends) {
            while (true) {
                now = System.currentTimeMillis()
                delay(1_000)
            }
        }
        val left = ((ends.toEpochMilli() - now) / 1_000).coerceAtLeast(0)
        Text(
            if (left > 0) "Works for ${left / 60}:${"%02d".format(left % 60)} more" else "This code has run out",
            style = SourcesType.secondary.copy(fontWeight = FontWeight.SemiBold),
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
private fun ScanButton(onClick: () -> Unit) {
    GhostButton(title = "Scan their code", onClick = onClick, modifier = Modifier.fillMaxWidth().testTag("profileSources.handshake.scan"))
}

@Composable
private fun Note(
    icon: PantopusIcon,
    text: String,
) {
    Row(Modifier.semantics(mergeDescendants = true) { }, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
        Text(text, style = SourcesType.secondary)
    }
}

@Composable
private fun Words(text: String) {
    Text(text, style = SourcesType.body.copy(color = PantopusColors.appTextSecondary))
}

// ── saying yes ─────────────────────────────────────────────────────────────────

@Composable
private fun Confirm(
    them: HandshakePerson?,
    ask: String,
    yes: String,
    working: Boolean,
    onYes: () -> Unit,
    onNo: () -> Unit,
) {
    Person(them)
    Text(ask, style = SourcesType.title)
    Words("Only say yes if you are side by side now. Pantopus keeps that you met, the day and the city, and nothing else.")
    PrimaryButton(
        title = yes,
        onClick = onYes,
        isLoading = working,
        modifier = Modifier.fillMaxWidth().testTag("profileSources.handshake.yes"),
    )
    GhostButton(title = "Not now", onClick = onNo, modifier = Modifier.fillMaxWidth())
}

@Composable
private fun Waiting(text: String) {
    Row(
        Modifier.semantics(mergeDescendants = true) { },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = PantopusColors.primary600)
        Words(text)
    }
}

@Composable
private fun Person(them: HandshakePerson?) {
    them ?: return
    Row(
        Modifier
            .sourcesCard()
            .padding(16.dp)
            .semantics(mergeDescendants = true) { }
            .testTag("profileSources.handshake.them"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        HandshakeAvatar(them.name, them.portraitUrl, size = 56)
        Column(Modifier.weight(1f)) {
            Text(them.name ?: "Someone on Pantopus", style = SourcesType.h3)
            them.seenAs?.let { Text(it, style = SourcesType.secondary) }
        }
    }
}

@Composable
internal fun HandshakeAvatar(
    name: String?,
    url: String?,
    size: Int = 40,
) {
    Box(
        Modifier.size(size.dp).clip(CircleShape).background(PantopusColors.appSurfaceSunken),
        contentAlignment = Alignment.Center,
    ) {
        if (url != null) {
            SubcomposeAsyncImage(
                model = url,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Text(
                name?.split(' ')?.mapNotNull { it.firstOrNull()?.uppercaseChar() }?.take(2)?.joinToString("").orEmpty(),
                style = SourcesType.rowTitle,
            )
        }
    }
}

// ── reading their code ─────────────────────────────────────────────────────────

/** The app's QR camera over the code; a code read goes to the server as it is. */
@Composable
private fun HandshakeScanner(
    state: HandshakeState,
    onCode: (String) -> Unit,
) {
    val context = LocalContext.current
    var granted by remember {
        mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
    }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted = it }
    LaunchedEffect(Unit) { if (!granted) ask.launch(Manifest.permission.CAMERA) }
    // A code just sent isn't sent again while it is being read, nor a code that already failed.
    var last by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize().testTag("profileSources.handshake.scanner")) {
        Box(Modifier.weight(1f).fillMaxWidth().background(PantopusColors.appText)) {
            if (granted) {
                QrCameraPreview(isPaused = state.working) { payload ->
                    if (!state.working && payload != last) {
                        last = payload
                        onCode(payload)
                    }
                }
            } else {
                Column(
                    Modifier.fillMaxSize().padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
                ) {
                    PantopusIconImage(icon = PantopusIcon.Camera, contentDescription = null, tint = PantopusColors.appTextInverse)
                    Text(
                        "Camera access is off. Allow it to read the code on their phone.",
                        style = SourcesType.body.copy(color = PantopusColors.appTextInverse),
                        textAlign = TextAlign.Center,
                    )
                    GhostButton(title = "Allow the camera", onClick = { ask.launch(Manifest.permission.CAMERA) })
                }
            }
            Text(
                state.problem ?: "Point your camera at the code on their phone.",
                style = SourcesType.body.copy(color = PantopusColors.appTextInverse),
                textAlign = TextAlign.Center,
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .background(PantopusColors.appText.copy(alpha = 0.55f))
                        .padding(12.dp)
                        .testTag("profileSources.handshake.scanHint"),
            )
        }
        // An emulator has no other phone to point at: a debug build takes the code as text too. No other build shows it.
        if (BuildConfig.DEBUG) DebugCodeBox(working = state.working, onCode = onCode)
    }
}

@Composable
private fun DebugCodeBox(
    working: Boolean,
    onCode: (String) -> Unit,
) {
    var text by remember { mutableStateOf("") }
    Row(
        Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            singleLine = true,
            placeholder = { Text("Debug: paste a code") },
            modifier = Modifier.weight(1f).testTag("profileSources.handshake.debugCode"),
        )
        TextButton(onClick = { onCode(text) }, enabled = !working && text.isNotBlank(), modifier = Modifier.heightIn(min = 48.dp)) {
            Text("Read")
        }
    }
}

// ── made (board 19) ────────────────────────────────────────────────────────────

/** A face on board 19: the viewer's own beside the other person's. */
data class HandshakeFace(
    val name: String?,
    val portraitUrl: String?,
)

/**
 * One handshake (board 19), as the web draws it: the two faces, "You and Maria have met", the day and the city, what is
 * kept, who sees it ([onChangeWho] opens your Share your profile, on your own list only) and "Ask Maria to connect"
 * ([onConnect], on their page while you aren't connected).
 */
@Composable
internal fun MetDetail(
    met: HandshakeMet,
    me: HandshakeFace?,
    onChangeWho: (() -> Unit)? = null,
    onConnect: (() -> Unit)? = null,
) {
    val first = met.them?.firstName ?: "Their"
    Column(
        Modifier.fillMaxWidth().padding(top = 8.dp).testTag("profileSources.handshake.made"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.clearAndSetSemantics { }, verticalAlignment = Alignment.CenterVertically) {
            me?.let {
                Box(
                    Modifier.clip(
                        CircleShape,
                    ).background(PantopusColors.appBg).border(1.dp, PantopusColors.appBorder, CircleShape).padding(4.dp),
                ) {
                    HandshakeAvatar(it.name, it.portraitUrl, size = 96)
                }
            }
            Box(
                Modifier
                    .then(if (me != null) Modifier.offset(x = (-12).dp) else Modifier)
                    .clip(CircleShape)
                    .background(PantopusColors.appBg)
                    .border(2.dp, PantopusColors.appText, CircleShape)
                    .padding(4.dp),
            ) {
                HandshakeAvatar(met.them?.name, met.them?.portraitUrl, size = 96)
            }
        }
        Text(
            met.text,
            style = SourcesType.h3.copy(fontSize = 22.sp, fontWeight = FontWeight.Bold),
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 12.dp).semantics { heading() },
        )
        met.detail?.let { Text(it, style = SourcesType.body.copy(color = PantopusColors.appTextSecondary), textAlign = TextAlign.Center) }
    }
    Column(
        Modifier.sourcesCard().padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        SourcesOverline("What is kept")
        Row(Modifier.semantics(mergeDescendants = true) { }, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.padding(top = 5.dp)) { InkGlyph(ProfileInk.Seen) }
            Column {
                Text(if (met.city == null) "That you met, and the day" else "That you met, the day and the city", style = SourcesType.body)
                Text("Seen · confirmed on both phones", style = SourcesType.caption)
            }
        }
        Text("Never the address, the time of day, or who else was there.", style = SourcesType.caption)
    }
    Column(Modifier.sourcesCard()) {
        SourcesOverline("Who sees it", modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 2.dp))
        Row(
            Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) { }) {
                Text("On your profile", style = SourcesType.rowTitle)
                Text("A count. People signed in see the names of those they know.", style = SourcesType.caption)
            }
            onChangeWho?.let {
                TextButton(onClick = it, modifier = Modifier.heightIn(min = 48.dp)) { Text("Change", style = SourcesType.link) }
            }
        }
        SourcesDivider()
        Column(
            Modifier.fillMaxWidth().heightIn(
                min = 52.dp,
            ).padding(horizontal = 16.dp, vertical = 12.dp).semantics(mergeDescendants = true) { },
        ) {
            Text("On $first's profile", style = SourcesType.rowTitle)
            Text("$first's choice", style = SourcesType.caption)
        }
    }
    onConnect?.let {
        GhostButton(
            title = "Ask $first to connect",
            onClick = it,
            modifier = Modifier.fillMaxWidth().testTag("profileSources.handshake.connect"),
        )
    }
}

/** Undo (24 hours) or Remove beside Done, and what each means, as the web's handshake sheet ends. */
@Composable
internal fun MetFooter(
    met: HandshakeMet,
    working: Boolean,
    onTakeBack: () -> Unit,
    onDone: () -> Unit,
) {
    val first = met.them?.firstName ?: "their"
    val large = profileLargeText()
    Column(
        Modifier.fillMaxWidth().background(PantopusColors.appBg).navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        val buttons: @Composable (Modifier) -> Unit = { m ->
            GhostButton(
                title = if (met.canUndo) "Undo" else "Remove",
                onClick = onTakeBack,
                isLoading = working,
                modifier = m.testTag(if (met.canUndo) "profileSources.handshake.undo" else "profileSources.handshake.remove"),
            )
            PrimaryButton(title = "Done", onClick = onDone, modifier = m.testTag("profileSources.handshake.done"))
        }
        if (large) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { buttons(Modifier.fillMaxWidth()) }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { buttons(Modifier.weight(1f)) }
        }
        Text(
            if (met.canUndo) {
                "You can undo for 24 hours. Either of you can remove it later."
            } else {
                "Removing it takes it off your page and $first's."
            },
            style = SourcesType.caption,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/** Undo or Remove asks first, in the web's words. */
@Composable
internal fun TakeBackDialog(
    met: HandshakeMet,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    val first = met.them?.firstName ?: "them"
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (met.canUndo) "Undo this handshake?" else "Remove your handshake with $first?") },
        text = {
            Text(
                if (met.canUndo) {
                    "It goes from your page and $first's, with no trace for either of you."
                } else {
                    "It goes from your page and $first's."
                },
            )
        },
        confirmButton = { TextButton(onClick = onConfirm) { Text(if (met.canUndo) "Undo" else "Remove", color = PantopusColors.error) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

// ── one handshake opened: from your list, or "You and Maria have met" ───────────

data class MetSheetState(
    val met: HandshakeMet? = null,
    val loading: Boolean = false,
    val working: Boolean = false,
    val problem: String? = null,
    /** Undone or removed: the sheet closes and the page reads itself again. */
    val gone: Boolean = false,
    /** "You and Maria have met" was already taken back: nothing to open, the page reads itself again. */
    val missing: Boolean = false,
)

@HiltViewModel
class ProfileMetSheetViewModel
    @Inject
    constructor(
        private val handshakes: ProfileHandshakeRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(MetSheetState())
        val state: StateFlow<MetSheetState> = _state.asStateFlow()

        fun show(met: HandshakeMet) {
            _state.value = MetSheetState(met = met)
        }

        /** The viewer's handshake with [personId], read when "You and Maria have met" is opened (as the web does). */
        fun find(personId: String) {
            _state.value = MetSheetState(loading = true)
            viewModelScope.launch {
                when (val result = handshakes.mine()) {
                    is NetworkResult.Success -> {
                        val met = result.data.handshakes.firstOrNull { it.them?.userId == personId }
                        _state.value = if (met != null) MetSheetState(met = met) else MetSheetState(missing = true)
                    }
                    is NetworkResult.Failure ->
                        _state.value = MetSheetState(problem = "Couldn't open it. Check your connection and try again.")
                }
            }
        }

        fun takeBack() {
            val met = _state.value.met ?: return
            if (_state.value.working) return
            _state.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                when (val result = handshakes.stop(met.id, unfinished = false)) {
                    is NetworkResult.Success -> _state.update { it.copy(working = false, gone = true) }
                    is NetworkResult.Failure ->
                        _state.update {
                            it.copy(
                                working = false,
                                problem = (result.error as? NetworkError.ClientError)?.message ?: "That didn't work. Try again.",
                            )
                        }
                }
            }
        }
    }

/**
 * One handshake opened over the page (the web's handshake sheet): [met] from your own list, or, with [personId], the
 * viewer's handshake with the page's person ("You and Maria have met"). [onGone] after an undo or a remove (or when it
 * was already gone): the page reads itself again.
 */
@Composable
internal fun ProfileMetSheet(
    session: String,
    met: HandshakeMet?,
    personId: String?,
    me: HandshakeFace?,
    onChangeWho: (() -> Unit)?,
    onConnect: (() -> Unit)?,
    onGone: () -> Unit,
    onClose: () -> Unit,
) {
    val vm: ProfileMetSheetViewModel = hiltViewModel(key = "met-$session")
    LaunchedEffect(session) {
        when {
            met != null -> vm.show(met)
            personId != null -> vm.find(personId)
        }
    }
    val s by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(s.gone, s.missing) { if (s.gone || s.missing) onGone() }
    var asking by remember { mutableStateOf(false) }
    BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.met")) {
        EditorTopBar(title = "Handshake", onClose = onClose, onSaveDraft = null, draftEnabled = false)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            s.met?.let { MetDetail(it, me, onChangeWho, onConnect) }
            if (s.loading) Shimmer(height = 220.dp, cornerRadius = 20.dp, modifier = Modifier.fillMaxWidth())
            s.problem?.let { Text(it, style = SourcesType.secondary.copy(color = PantopusColors.error)) }
        }
        s.met?.let { MetFooter(it, working = s.working, onTakeBack = { asking = true }, onDone = onClose) }
    }
    if (asking) {
        s.met?.let { m ->
            TakeBackDialog(
                met = m,
                onConfirm = {
                    asking = false
                    vm.takeBack()
                },
                onDismiss = { asking = false },
            )
        }
    }
}

// ── Met in person: your handshakes ─────────────────────────────────────────────

sealed interface HandshakesListState {
    data object Loading : HandshakesListState

    data class Loaded(
        val mine: MyHandshakes,
    ) : HandshakesListState

    data object Failed : HandshakesListState
}

@HiltViewModel
class ProfileHandshakesListViewModel
    @Inject
    constructor(
        private val handshakes: ProfileHandshakeRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<HandshakesListState>(HandshakesListState.Loading)
        val state: StateFlow<HandshakesListState> = _state.asStateFlow()

        fun load(quiet: Boolean = false) {
            if (!quiet) _state.value = HandshakesListState.Loading
            viewModelScope.launch {
                when (val result = handshakes.mine()) {
                    is NetworkResult.Success -> _state.value = HandshakesListState.Loaded(result.data)
                    is NetworkResult.Failure -> if (!quiet) _state.value = HandshakesListState.Failed
                }
            }
        }
    }

/**
 * Your own handshakes, from "Met in person" on your page (the web's list): everyone you met, newest first, each opening
 * its handshake (Undo for 24 hours, then Remove), and an unfinished one to pick up again.
 */
@Composable
internal fun ProfileHandshakesList(
    session: String,
    me: HandshakeFace,
    /** The handshake is open over the list: read again once it closes, so a finished one isn't still to pick up. */
    shaking: Boolean,
    onShakeHands: () -> Unit,
    onOpenPerson: (String) -> Unit,
    onChangeWho: (() -> Unit)?,
    onChanged: () -> Unit,
    onClose: () -> Unit,
) {
    val vm: ProfileHandshakesListViewModel = hiltViewModel(key = "handshakes-$session")
    LaunchedEffect(session, shaking) { if (!shaking) vm.load(quiet = vm.state.value is HandshakesListState.Loaded) }
    val state by vm.state.collectAsStateWithLifecycle()
    var opened by remember { mutableStateOf<HandshakeMet?>(null) }
    var openedSession by remember { mutableStateOf(0) }
    var status by remember { mutableStateOf<String?>(null) }
    BackHandler(enabled = opened == null, onBack = onClose)
    Box(Modifier.fillMaxSize()) {
        Column(
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .then(if (opened != null) Modifier.clearAndSetSemantics { } else Modifier)
                .testTag("profileSources.handshakes"),
        ) {
            EditorTopBar(title = "Met in person", onClose = onClose, onSaveDraft = null, draftEnabled = false)
            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).navigationBarsPadding().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    "Everyone you shook hands with. Undo one for 24 hours; after that, either of you can remove it.",
                    style = SourcesType.secondary.copy(color = PantopusColors.appTextSecondary),
                )
                status?.let {
                    Box(
                        Modifier.size(1.dp).semantics {
                            liveRegion = LiveRegionMode.Polite
                            contentDescription = it
                        },
                    )
                }
                when (val s = state) {
                    HandshakesListState.Loading ->
                        repeat(2) { Shimmer(height = 60.dp, cornerRadius = 20.dp, modifier = Modifier.fillMaxWidth()) }
                    HandshakesListState.Failed -> {
                        Words("Couldn't load your handshakes. Check your connection and try again.")
                        GhostButton(title = "Try again", onClick = { vm.load() })
                    }
                    is HandshakesListState.Loaded -> {
                        val open = s.mine.open
                        if (open != null && open.state !in FINISHED) {
                            UnfinishedRow(onShakeHands)
                        }
                        val made = s.mine.handshakes.filter { it.them != null }
                        if (made.isEmpty()) {
                            Words("No handshakes yet.")
                        } else {
                            Column(Modifier.sourcesCard()) {
                                made.forEachIndexed { i, met ->
                                    if (i > 0) SourcesDivider()
                                    MetListRow(
                                        met = met,
                                        onOpenPerson = onOpenPerson,
                                        onOpen = {
                                            openedSession += 1
                                            opened = met
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        opened?.let { met ->
            ProfileMetSheet(
                session = "$session-$openedSession",
                met = met,
                personId = null,
                me = me,
                onChangeWho = onChangeWho,
                onConnect = null,
                onGone = {
                    status = if (met.canUndo) "Undone." else "Removed."
                    opened = null
                    vm.load(quiet = true)
                    onChanged()
                },
                onClose = { opened = null },
            )
        }
    }
}

/** An open handshake that no longer needs picking up. */
private val FINISHED = setOf(ProfileHandshakeRepository.ENDED, ProfileHandshakeRepository.MADE)

/** "A handshake isn't finished": pick it up again. */
@Composable
private fun UnfinishedRow(onShakeHands: () -> Unit) {
    Row(
        Modifier
            .sourcesCard()
            .clickable(role = Role.Button, onClick = onShakeHands)
            .padding(horizontal = 16.dp, vertical = 12.dp)
            .semantics(mergeDescendants = true) { },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SourcesTile(PantopusIcon.Users, PantopusColors.personalBg, PantopusColors.personal)
        Column(Modifier.weight(1f)) {
            Text("A handshake isn't finished", style = SourcesType.rowTitle)
            Text("Pick it up again before it runs out.", style = SourcesType.caption)
        }
    }
}

/** One person met: their face (to their page), their name and the day, "Can undo" for 24 hours, and the handshake. */
@Composable
private fun MetListRow(
    met: HandshakeMet,
    onOpenPerson: (String) -> Unit,
    onOpen: () -> Unit,
) {
    val them = met.them ?: return
    Row(Modifier.fillMaxWidth().testTag("profileSources.handshakes.row"), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier
                .padding(start = 16.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClickLabel = null) { onOpenPerson(them.userId) }
                .semantics { contentDescription = "${them.name ?: "Their"}'s profile" },
        ) {
            HandshakeAvatar(them.name, them.portraitUrl, size = 44)
        }
        Row(
            Modifier
                .weight(1f)
                .heightIn(min = 60.dp)
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(horizontal = 12.dp, vertical = 12.dp)
                .semantics(mergeDescendants = true) { },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(them.name ?: "Someone on Pantopus", style = SourcesType.rowTitle)
                met.detail?.let { Text(it, style = SourcesType.caption) }
            }
            if (met.canUndo) {
                Text(
                    "Can undo",
                    style = SourcesType.caption.copy(color = PantopusColors.appTextSecondary, fontWeight = FontWeight.SemiBold),
                )
            }
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextMuted)
        }
    }
}
