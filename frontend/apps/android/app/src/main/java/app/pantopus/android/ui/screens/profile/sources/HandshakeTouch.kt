@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.profile.sources

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.cardemulation.CardEmulation
import android.nfc.tech.IsoDep
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import app.pantopus.android.data.profile.HandshakeCard
import app.pantopus.android.data.profile.HandshakeCardService
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.screens.mailbox.cards.activity
import app.pantopus.android.ui.screens.moments.components.MomentHaptics
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlin.random.Random

// "Hold your phones together" (board 18): the handshake's code carried by NFC instead of the camera. One phone answers as a
// card (HandshakeCard), the other reads it; an iPhone only ever reads. An Android phone can't do both at once (reader mode
// turns card emulation off), so each takes turns at random lengths until one has read the other. What is read is the same
// code the camera reads, and everything after it is the same.

/** Can this phone be held to another one? */
enum class HandshakeTouch {
    /** No NFC, or it can't answer as a card: nothing about touching is shown. */
    None,

    /** It could, but NFC is switched off in Settings. */
    Off,
    Ready,
}

internal fun handshakeTouch(context: Context): HandshakeTouch {
    val phone = context.packageManager
    val able =
        phone.hasSystemFeature(PackageManager.FEATURE_NFC) && phone.hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION)
    val adapter = if (able) NfcAdapter.getDefaultAdapter(context) else null
    return when {
        adapter == null -> HandshakeTouch.None
        adapter.isEnabled -> HandshakeTouch.Ready
        else -> HandshakeTouch.Off
    }
}

/** [handshakeTouch], read again when the app comes back and when NFC is switched on or off over it (quick settings). */
@Composable
internal fun rememberHandshakeTouch(): HandshakeTouch {
    val context = LocalContext.current
    var touch by remember { mutableStateOf(handshakeTouch(context)) }
    LifecycleResumeEffect(context) {
        touch = handshakeTouch(context)
        onPauseOrDispose { }
    }
    DisposableEffect(context) {
        val receiver =
            object : BroadcastReceiver() {
                override fun onReceive(
                    context: Context,
                    intent: Intent,
                ) {
                    touch = handshakeTouch(context)
                }
            }
        ContextCompat.registerReceiver(
            context,
            receiver,
            IntentFilter(NfcAdapter.ACTION_ADAPTER_STATE_CHANGED),
            ContextCompat.RECEIVER_EXPORTED,
        )
        onDispose { context.unregisterReceiver(receiver) }
    }
    return touch
}

/**
 * This phone's NFC while the sheet shows a code: turns at answering as a card and at reading the other phone, from
 * [start] to [stop]. Main thread only, but for [read].
 */
private class HandshakeRadio(
    private val activity: Activity,
    private val onCode: (String) -> Unit,
    private val onTouched: () -> Unit,
) {
    private val adapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(activity)
    private val main = Handler(Looper.getMainLooper())
    private val card = adapter?.let { runCatching { CardEmulation.getInstance(it) }.getOrNull() }
    private val service = ComponentName(activity, HandshakeCardService::class.java)
    private var running = false
    private var waiting: Runnable? = null

    /** The code this phone answers with; the sheet hands over each new one. */
    var code: String? = null
        set(value) {
            field = value
            if (running && !settled) HandshakeCard.offer(value)
        }

    /** The code has just passed, one way or the other: which phone shows and which reads is decided. */
    @Volatile
    private var settled = false

    /** This turn was already made longer for a phone found during it. Once only: a card left against the phone, or one
     *  that comes and goes, must not keep it from ever answering. */
    private var longer = false

    /** A phone Android itself found during this one's turn as a card: read here, so nothing else opens over the sheet. */
    private val found =
        object : BroadcastReceiver() {
            override fun onReceive(
                context: Context,
                intent: Intent,
            ) {
                val tag = IntentCompat.getParcelableExtra(intent, NfcAdapter.EXTRA_TAG, Tag::class.java) ?: return
                Thread { read(tag) }.start()
            }
        }

    fun start() {
        if (running || adapter == null) return
        running = true
        ContextCompat.registerReceiver(activity, found, IntentFilter(FOUND), ContextCompat.RECEIVER_NOT_EXPORTED)
        // While the sheet is open this phone's answers are the app's, not a wallet's (whose Observe Mode can keep the
        // phone from answering at all).
        runCatching { card?.setPreferredService(activity, service) }
        HandshakeCard.listen(
            // Another phone is asking: keep answering until it has the code.
            onSpokenTo = { next(after = SPOKEN_TO_MS, ::takeTurnReading) },
            // It has it, so it is the one that reads, and this phone stays the one that shows.
            onServed = {
                settled = true
                onTouched()
                next(after = SETTLED_MS, ::takeTurnReading)
            },
        )
        if (Random.nextBoolean()) takeTurnReading() else takeTurnAnswering()
    }

    fun stop() {
        if (!running) return
        running = false
        waiting?.let(main::removeCallbacks)
        HandshakeCard.withdraw()
        runCatching { adapter?.disableReaderMode(activity) }
        runCatching { adapter?.disableForegroundDispatch(activity) }
        runCatching { card?.unsetPreferredService(activity) }
        runCatching { activity.unregisterReceiver(found) }
    }

    private fun takeTurnReading() {
        begin()
        val extras = Bundle().apply { putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 1_000) }
        val flags = NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK
        runCatching { adapter?.enableReaderMode(activity, ::read, flags, extras) }
        next(after = aTurn(), ::takeTurnAnswering)
    }

    private fun takeTurnAnswering() {
        begin()
        runCatching { adapter?.disableReaderMode(activity) }
        val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val intent =
            PendingIntent.getBroadcast(
                activity,
                0,
                Intent(FOUND).setPackage(activity.packageName),
                PendingIntent.FLAG_UPDATE_CURRENT or mutable,
            )
        runCatching { adapter?.enableForegroundDispatch(activity, intent, null, null) }
        next(after = aTurn(), ::takeTurnReading)
    }

    private fun begin() {
        settled = false
        longer = false
        HandshakeCard.offer(code)
    }

    /** Off the main thread: asks the phone found for its code. */
    private fun read(tag: Tag) {
        val phone = IsoDep.get(tag) ?: return
        if (settled) return
        // Not cut off by this phone's next turn.
        main.post {
            if (!longer && !settled) {
                longer = true
                next(after = READ_MS, ::takeTurnAnswering)
            }
        }
        val theirs =
            runCatching {
                phone.use {
                    it.connect()
                    it.timeout = READ_MS.toInt()
                    HandshakeCard.read(it::transceive)
                }
            }.getOrNull() ?: return
        main.post {
            if (!running || settled) return@post
            // This phone has read, so it stops answering. The server's word comes next; a refusal starts the turns again.
            settled = true
            HandshakeCard.offer(null)
            onTouched()
            next(after = SETTLED_MS, ::takeTurnAnswering)
            onCode(theirs)
        }
    }

    private fun next(
        after: Long,
        turn: () -> Unit,
    ) {
        waiting?.let(main::removeCallbacks)
        if (!running) return
        waiting = Runnable { if (running) turn() }.also { main.postDelayed(it, after) }
    }

    /** Different each time, so two phones held together don't keep taking the same turn at once. */
    private fun aTurn(): Long = Random.nextLong(SHORTEST_TURN_MS, LONGEST_TURN_MS)

    private companion object {
        const val FOUND = "app.pantopus.android.handshake.FOUND"
        const val SHORTEST_TURN_MS = 500L
        const val LONGEST_TURN_MS = 1_300L
        const val SPOKEN_TO_MS = 1_500L
        const val READ_MS = 2_000L
        const val SETTLED_MS = 6_000L
    }
}

/** This phone's NFC, on while this is composed and the app is in front. [onCode] gets the other phone's code. */
@Composable
internal fun HandshakeTouching(
    code: String?,
    onCode: (String) -> Unit,
) {
    val activity = LocalContext.current.activity() ?: return
    val view = LocalView.current
    val latest by rememberUpdatedState(onCode)
    val radio = remember(activity, view) { HandshakeRadio(activity, { latest(it) }, { MomentHaptics.success(view) }) }
    LaunchedEffect(radio, code) { radio.code = code }
    LifecycleResumeEffect(radio) {
        radio.start()
        onPauseOrDispose { radio.stop() }
    }
}

// ── board 18 ───────────────────────────────────────────────────────────────────

/** The top of board 18: your face beside the place for theirs, and what to do. */
@Composable
internal fun HoldTogether(me: HandshakeFace?) {
    Column(
        Modifier.fillMaxWidth().padding(top = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.clearAndSetSemantics { }, verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .clip(CircleShape)
                    .background(PantopusColors.appBg)
                    .border(2.dp, PantopusColors.appText, CircleShape)
                    .padding(4.dp),
            ) {
                HandshakeAvatar(me?.name, me?.portraitUrl, size = 96)
            }
            Box(Modifier.offset(x = (-12).dp).size(104.dp), contentAlignment = Alignment.Center) {
                val dots = PantopusColors.appTextMuted
                Canvas(Modifier.fillMaxSize()) {
                    val width = 2.dp.toPx()
                    drawCircle(
                        color = dots,
                        radius = (size.minDimension - width) / 2,
                        style =
                            Stroke(
                                width = width,
                                cap = StrokeCap.Round,
                                pathEffect = PathEffect.dashPathEffect(floatArrayOf(0.1f, width * 2.5f)),
                            ),
                    )
                }
                PantopusIconImage(
                    icon = PantopusIcon.Smartphone,
                    contentDescription = null,
                    size = 30.dp,
                    tint = PantopusColors.appTextSecondary,
                )
            }
        }
        Text("Looking for a phone beside yours", style = SourcesType.caption, textAlign = TextAlign.Center)
        Text(
            "Hold your phones together",
            style = SourcesType.h3.copy(fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold),
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() }.testTag("profileSources.handshake.touch"),
        )
        Text(
            "Both of you open Shake hands, then hold your phones back to back. Each of you confirms on your own phone. " +
                "Pantopus keeps that you met, the day and the city, and nothing else.",
            style = SourcesType.body.copy(color = PantopusColors.appTextSecondary),
            textAlign = TextAlign.Center,
        )
        Text(
            "With an iPhone, they tap \u201cTheir phone is an Android\u201d first. If they don't have that, use the code.",
            style = SourcesType.secondary,
            textAlign = TextAlign.Center,
        )
    }
}

/** "Phones won't tap? Show this code": the code beside the words, as board 18 draws it; tapped, it is large. */
@Composable
internal fun CodeBeside(
    onLarger: () -> Unit,
    code: @Composable (Modifier) -> Unit,
) {
    Row(
        Modifier
            .sourcesCard()
            .clickable(onClickLabel = "Show the code larger", role = Role.Button, onClick = onLarger)
            .padding(14.dp)
            .testTag("profileSources.handshake.codeLarger"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        code(Modifier.size(104.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Phones won't tap? Show this code", style = SourcesType.rowTitle)
            Text(
                "The other person points a camera at it. It works for two minutes, and only while you are side by side.",
                style = SourcesType.caption,
            )
            Text("Make it larger", style = SourcesType.link, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

/** NFC is switched off: said plainly, with the way to Settings; the code is under it. */
@Composable
internal fun NfcIsOff() {
    val context = LocalContext.current
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(PantopusColors.appSurfaceSunken)
            .padding(16.dp)
            .testTag("profileSources.handshake.nfcOff"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("NFC is off on this phone", style = SourcesType.title)
        Text(
            "Turn it on to shake hands by holding your phones together, or use the code.",
            style = SourcesType.secondary,
        )
        GhostButton(
            title = "Turn on NFC in Settings",
            onClick = {
                runCatching { context.startActivity(Intent(Settings.ACTION_NFC_SETTINGS)) }
                    .onFailure { runCatching { context.startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS)) } }
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}
