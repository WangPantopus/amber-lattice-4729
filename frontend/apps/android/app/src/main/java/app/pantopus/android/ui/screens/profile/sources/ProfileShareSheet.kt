@file:Suppress("LongMethod", "MagicNumber", "LongParameterList", "MatchingDeclarationName", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.profile.sources

import android.content.Context
import android.print.PrintManager
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.BuildConfig
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.screens.profile.PreviewAudience
import app.pantopus.android.ui.screens.profile.PreviewBanner
import app.pantopus.android.ui.screens.profile.ProfileAvatar
import app.pantopus.android.ui.screens.profile.ProfileIconButton
import app.pantopus.android.ui.screens.profile.profileLargeText
import app.pantopus.android.ui.screens.scheduling.bookingpage.QrCanvas
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import kotlinx.coroutines.delay
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** The words for each part's switch (board 21), as the web's `parts.ts` GROUPS; a key the app doesn't know is left out. */
internal data class PartWords(
    val title: String,
    val note: String?,
)

private const val NEW_LINK = "new"

private const val SWITCHED_OFF_NOTE =
    "A part you switch off simply isn't there. Nothing on the page says it exists, and the page closes up around it."

private val ABOUT_YOU =
    linkedMapOf(
        "says" to PartWords("Says", "Your one line"),
        "prompts" to PartWords("Get to know", "Your answers"),
        "shelf" to PartWords("Shelf", null),
        "city" to PartWords("City", null),
    )

private val WHAT_YOU_DID =
    linkedMapOf(
        "work" to PartWords("Work", "Your pieces and what you can do"),
        "known_for" to PartWords("Known for", "Writers show by name only if they allow it."),
        "reviews" to PartWords("Reviews", "What people wrote after a paid job"),
        "record_work" to PartWords("Record: work and learning", null),
        "record_home" to PartWords("Record: home", "That your home is verified. Never the address."),
        "record_others" to PartWords("Record: with others", null),
        "met" to PartWords("Met in person", "A count. Names are never on a shared page."),
    )

private val REACHING_YOU =
    linkedMapOf(
        "doors" to PartWords("Doors", "Hire, ask, send a card, leave a card. A visitor signs in to use one."),
    )

/** Every part's words, in the web's order (Who sees what and a link for one purpose list them the same way). */
internal val PART_WORDS: Map<String, PartWords> = ABOUT_YOU + WHAT_YOU_DID + REACHING_YOU

/**
 * Share your profile (board 21): the link with Copy link, Send and Show code; a switch for each part the link shows
 * (on: anyone with the link; off: only people signed in to Pantopus); search engines; then See it as a visitor and
 * Save as PDF. Links for one purpose wait on the founder (SPEC 9.1) and are not here. A made-up username is never
 * shared: [onPickUsername] opens the app's username prompt first.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ProfileShareSheet(
    name: String,
    portraitUrl: String?,
    userId: String,
    onPickUsername: (currentUsername: String) -> Unit,
    onDismiss: () -> Unit,
    /** Bumped after the username prompt saved a new name: the sheet reads its link again. */
    reloadKey: Int = 0,
    /** Who sees what's "See your profile as" (phase 5): the owner's Preview as at that distance; null leaves it out. */
    onPreview: ((PreviewAudience) -> Unit)? = null,
    /** "Who sees your city" (Edit profile), for the city note's "Change it" in Who sees what (phase 5). */
    onOpenCitySetting: (() -> Unit)? = null,
    model: ProfileShareViewModel = hiltViewModel(),
) {
    val state by model.state.collectAsStateWithLifecycle()
    val notice by model.notice.collectAsStateWithLifecycle()
    val saveError by model.saveError.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val uriHandler = LocalUriHandler.current
    var showVisitor by rememberSaveable { mutableStateOf(false) }
    // Who sees what (board 15): how far each part travels.
    var showWho by rememberSaveable { mutableStateOf(false) }
    var showCode by rememberSaveable { mutableStateOf<String?>(null) }
    // A link for one purpose: "new" to make one, else the open link's id.
    var linkSheet by rememberSaveable { mutableStateOf<String?>(null) }
    val linkPreview by model.linkPreview.collectAsStateWithLifecycle()
    val linkSaving by model.linkSaving.collectAsStateWithLifecycle()
    LaunchedEffect(reloadKey) { model.load() }
    // A link's page shown last time doesn't come back when the sheet opens again.
    DisposableEffect(Unit) { onDispose { model.endLinkPreview() } }
    LaunchedEffect(notice) {
        if (notice != null) {
            delay(2_000)
            model.clearNotice()
        }
    }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PantopusColors.appBg,
        modifier = Modifier.testTag("profileSources.shareSheet"),
    ) {
        Box(Modifier.fillMaxWidth().fillMaxHeight(0.96f)) {
            val loaded = state as? ProfileShareUiState.Loaded
            val visitor = loaded?.share?.visitor
            val linkPage = (linkPreview as? LinkPreviewState.Ready)?.page
            // Back ends a visitor's view first; only then does it close the sheet.
            BackHandler(enabled = linkPage != null) { model.endLinkPreview() }
            BackHandler(enabled = linkPage == null && showVisitor) { showVisitor = false }
            BackHandler(enabled = linkPage == null && !showVisitor && showWho) { showWho = false }
            if (linkPage != null) {
                ProfileSourcesFrame(
                    page = linkPage,
                    selectedTab = null,
                    onSelectTab = {},
                    slots =
                        SourcesFrameSlots(
                            topBar = { PreviewBanner(audience = PreviewAudience.Anyone, onDone = model::endLinkPreview) },
                            headerActions = {},
                            pinnedPosts = {},
                            onShare = null,
                            onBack = model::endLinkPreview,
                        ),
                    actions = SourcesBlockActions(interactive = false),
                )
            } else if (showWho && loaded != null) {
                WhoSeesWhatScreen(
                    share = loaded.share,
                    saving = "reach" in loaded.saving,
                    error = saveError,
                    onPick = model::setReach,
                    onPreview = onPreview,
                    onOpenCitySetting = onOpenCitySetting,
                    onClose = { showWho = false },
                )
            } else if (showVisitor && visitor != null) {
                ProfileSourcesFrame(
                    page = visitor,
                    selectedTab = null,
                    onSelectTab = {},
                    slots =
                        SourcesFrameSlots(
                            topBar = { PreviewBanner(audience = PreviewAudience.Anyone, onDone = { showVisitor = false }) },
                            headerActions = {},
                            pinnedPosts = {},
                            onShare = null,
                            onBack = { showVisitor = false },
                        ),
                    actions = SourcesBlockActions(interactive = false),
                )
            } else {
                Column(Modifier.fillMaxSize()) {
                    ShareBar(onClose = onDismiss)
                    when (val s = state) {
                        ProfileShareUiState.Loading -> Box(Modifier.fillMaxWidth().padding(32.dp)) { }
                        is ProfileShareUiState.Error ->
                            Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                Text(s.message, style = SourcesType.body)
                                TextButton(onClick = model::load, modifier = Modifier.heightIn(min = 48.dp)) { Text("Try again") }
                            }
                        is ProfileShareUiState.Loaded -> {
                            val share = s.share
                            val guard: (() -> Unit) -> Unit = { act ->
                                if (share.usernameIsMadeUp) onPickUsername(share.username) else act()
                            }
                            // The app's own link (this build's web origin), as `InviteLinks` builds every shared page.
                            val mainUrl = InviteLinks.profilePageUrl(share.username)
                            Column(
                                modifier =
                                    Modifier
                                        .weight(1f)
                                        .verticalScroll(rememberScrollState())
                                        .padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 16.dp),
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                LinkCard(
                                    name = name,
                                    portraitUrl = portraitUrl,
                                    userId = userId,
                                    url = mainUrl,
                                    onCopy = {
                                        guard {
                                            clipboard.setText(AnnotatedString(mainUrl))
                                            model.say("Copied.")
                                        }
                                    },
                                    onSend = { guard { context.shareText(mainUrl) } },
                                    onShowCode = { guard { showCode = mainUrl } },
                                )
                                // "Your card" (board 17, P4.4): the printable card of what the main link shows, made on
                                // the web; it opens there in the browser, where Save as PDF prints it.
                                if (!share.usernameIsMadeUp) {
                                    YourCardRow(onOpen = { runCatching { uriHandler.openUri("$mainUrl?card=1") } })
                                }
                                Text(
                                    text = SWITCHED_OFF_NOTE,
                                    style = SourcesType.secondary.copy(color = PantopusColors.primary900),
                                    modifier =
                                        Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(16.dp))
                                            .background(PantopusColors.primary50)
                                            .border(1.dp, PantopusColors.primary200, RoundedCornerShape(16.dp))
                                            .padding(horizontal = 14.dp, vertical = 12.dp),
                                )
                                if (share.parts.any { it.choices != null }) {
                                    WhoSeesWhatRow(onOpen = { showWho = true })
                                }
                                // A failed save says so here, in place, as the web's share sheet does.
                                saveError?.let { ShareSaveError(it) }
                                PartsCard(
                                    title = "About you",
                                    words = ABOUT_YOU,
                                    share = share,
                                    saving = s.saving,
                                    leading = { FixedShareRow("Portrait, name and rings", "Always shown", divider = false) },
                                    onToggle = model::setPart,
                                    onOpenWho = { showWho = true },
                                )
                                PartsCard(
                                    title = "What you've done",
                                    words = WHAT_YOU_DID,
                                    share = share,
                                    saving = s.saving,
                                    onToggle = model::setPart,
                                    trailing = {
                                        // P2.5: the person's own choice (not a switch of the app's): off, nobody can ask them.
                                        // P3.2: the person's own choice. Off: nobody can write, and shown lines stop showing.
                                        share.knownForEnabled?.let { on ->
                                            SourcesDivider()
                                            ShareSwitchRow(
                                                title = "Let people write lines about me",
                                                note = "People you did something with can write a line. You choose which show.",
                                                on = on,
                                                enabled = "known_for_enabled" !in s.saving,
                                                tag = "profileSources.share.knownFor",
                                                onToggle = model::setKnownForEnabled,
                                            )
                                        }
                                        // P4.5: the person's own choice. Off, nobody can shake hands with them.
                                        share.handshakesEnabled?.let { on ->
                                            SourcesDivider()
                                            ShareSwitchRow(
                                                title = "Let people shake hands with me",
                                                note =
                                                    if (on) {
                                                        "Someone with a verified home beside you can confirm you met, on both phones."
                                                    } else {
                                                        "Off: nobody can shake hands with you, and your handshakes stop showing."
                                                    },
                                                on = on,
                                                enabled = "handshakes_enabled" !in s.saving,
                                                tag = "profileSources.share.handshakes",
                                                onToggle = model::setHandshakesEnabled,
                                            )
                                        }
                                        // P5.3: the person's own choice. Off, nobody can ask about their record.
                                        share.askEnabled?.let { on ->
                                            SourcesDivider()
                                            ShareSwitchRow(
                                                title = "Let people ask about my record",
                                                note =
                                                    if (on) {
                                                        "Someone signed in can ask Pantopus AI about your Seen and Signed " +
                                                            "lines they can see. You aren't told who asked."
                                                    } else {
                                                        "Off: nobody can ask about your record."
                                                    },
                                                on = on,
                                                enabled = "ask_enabled" !in s.saving,
                                                tag = "profileSources.share.ask",
                                                onToggle = model::setAskEnabled,
                                            )
                                        }
                                        share.tiesEnabled?.let { on ->
                                            SourcesDivider()
                                            ShareSwitchRow(
                                                title = "Let people name me on their work",
                                                note = "People you worked with can ask you to sign their pieces.",
                                                on = on,
                                                enabled = "ties_enabled" !in s.saving,
                                                tag = "profileSources.share.ties",
                                                onToggle = model::setTiesEnabled,
                                            )
                                        }
                                    },
                                )
                                PartsCard(
                                    title = "Reaching you",
                                    words = REACHING_YOU,
                                    share = share,
                                    saving = s.saving,
                                    trailing = {
                                        FixedShareRow("Phone and email", "Never on a link. Connections only.")
                                        // P3.3: the person's own choice. Off, nobody can leave a card.
                                        share.cardsEnabled?.let { on ->
                                            SourcesDivider()
                                            ShareSwitchRow(
                                                title = "Let people leave me a card",
                                                note =
                                                    if (on) {
                                                        "Someone signed in can leave you a plain hello. Only you see your cards."
                                                    } else {
                                                        "Off: nobody can leave you a card."
                                                    },
                                                on = on,
                                                enabled = "cards_enabled" !in s.saving,
                                                tag = "profileSources.share.cards",
                                                onToggle = model::setCardsEnabled,
                                            )
                                        }
                                    },
                                    onToggle = model::setPart,
                                )
                                Column(Modifier.sourcesCard()) {
                                    ShareSwitchRow(
                                        title = "Let search engines list this page",
                                        note = "On unless you switch it off. Links for one purpose are never listed.",
                                        on = share.searchEngines,
                                        enabled = "search_engines" !in s.saving,
                                        tag = "profileSources.share.search_engines",
                                        onToggle = model::setSearchEngines,
                                    )
                                }
                                ShareLinksSection(
                                    share = share,
                                    saving = s.saving,
                                    onSetEnabled = model::setLinksEnabled,
                                    onOpen = { link -> linkSheet = link.id },
                                    onMake = { guard { linkSheet = NEW_LINK } },
                                )
                            }
                            ShareFooter(
                                onSeeVisitor = share.visitor?.let { { showVisitor = true } },
                                onSavePdf = { guard { printProfileLink(context, mainUrl, "$name on Pantopus") } },
                            )
                            showCode?.let { url -> CodeDialog(url = url, onDismiss = { showCode = null }) }
                            linkSheet?.let { id ->
                                val link = share.links.firstOrNull { it.id == id }
                                if (id == NEW_LINK || link != null) {
                                    val linkUrl: (
                                        ShareLink,
                                    ) -> String? = { it.key?.let { key -> InviteLinks.profileKeyUrl(share.username, key) } }
                                    ShareLinkSheet(
                                        link = link,
                                        share = share,
                                        saving = linkSaving,
                                        onCreate = { linkName, parts, endsOn ->
                                            model.createLink(linkName, parts, endsOn) { made -> linkSheet = made.id }
                                        },
                                        onUpdate = { parts, endsOn, clearEnd, switchedOff ->
                                            link?.let { model.updateLink(it.id, null, parts, endsOn, clearEnd, switchedOff) }
                                        },
                                        onDelete = { link?.let { model.deleteLink(it.id) { linkSheet = null } } },
                                        onCopy = { l ->
                                            linkUrl(l)?.let {
                                                clipboard.setText(AnnotatedString(it))
                                                model.say("Copied.")
                                            }
                                        },
                                        onSend = { l -> linkUrl(l)?.let { context.shareText(it) } },
                                        onPreview = { l ->
                                            linkSheet = null
                                            model.previewLink(l)
                                        },
                                        onDismiss = { linkSheet = null },
                                    )
                                }
                            }
                            if (linkPreview == LinkPreviewState.Failed) {
                                LaunchedEffect(Unit) {
                                    model.say("That link doesn't open right now.")
                                    model.endLinkPreview()
                                }
                            }
                        }
                    }
                }
            }
            notice?.let { message ->
                Toast(
                    text = message,
                    appearance =
                        ToastAppearance(
                            background = PantopusColors.appText.copy(alpha = 0.9f),
                            foreground = PantopusColors.appTextInverse,
                            textStyle = PantopusTextStyle.small,
                        ),
                    modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp),
                )
            }
        }
    }
}

@Composable
private fun ShareBar(onClose: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ProfileIconButton(
            icon = PantopusIcon.X,
            label = "Close",
            onClick = onClose,
            iconSize = 22.dp,
            testTag = "profileSources.share.close",
        )
        Text(
            text = "Share your profile",
            style = SourcesType.title.copy(color = PantopusColors.appTextStrong),
            textAlign = TextAlign.Center,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        Spacer(Modifier.size(48.dp))
    }
}

/** The link with its three ways out (board 21). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LinkCard(
    name: String,
    portraitUrl: String?,
    userId: String,
    url: String,
    onCopy: () -> Unit,
    onSend: () -> Unit,
    onShowCode: () -> Unit,
) {
    Column(Modifier.sourcesCard().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.border(2.dp, PantopusColors.appText, androidx.compose.foundation.shape.CircleShape).padding(2.dp)) {
                ProfileAvatar(name = name, photoUrl = portraitUrl, seed = userId, size = 40.dp)
            }
            Column(Modifier.weight(1f)) {
                Text(
                    url.removePrefix("https://").removePrefix("http://"),
                    style = SourcesType.title,
                    modifier = Modifier.testTag("profileSources.share.url"),
                )
                Text("Anyone with this link can open it. No account needed.", style = SourcesType.caption)
            }
        }
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            // At the largest text sizes each button takes a row of its own, as the profile's own actions do.
            maxItemsInEachRow = if (profileLargeText()) 1 else 3,
        ) {
            ShareButton("Copy link", primary = true, onClick = onCopy, tag = "profileSources.share.copy", modifier = Modifier.weight(1f))
            ShareButton("Send", primary = false, onClick = onSend, tag = "profileSources.share.send", modifier = Modifier.weight(1f))
            ShareButton(
                "Show code",
                primary = false,
                onClick = onShowCode,
                tag = "profileSources.share.code",
                modifier = Modifier.weight(1f),
            )
        }
    }
}

@Composable
private fun ShareButton(
    title: String,
    primary: Boolean,
    onClick: () -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .widthIn(min = 96.dp)
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(if (primary) PantopusColors.primary600 else PantopusColors.appSurface)
                .then(if (primary) Modifier else Modifier.border(1.dp, PantopusColors.appBorderStrong, RoundedCornerShape(12.dp)))
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 8.dp, vertical = 10.dp)
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = title,
            style = SourcesType.title.copy(color = if (primary) PantopusColors.appTextInverse else PantopusColors.appText),
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun PartsCard(
    title: String,
    words: Map<String, PartWords>,
    share: ProfileShareState,
    saving: Set<String>,
    onToggle: (String, Boolean) -> Unit,
    leading: @Composable () -> Unit = {},
    trailing: @Composable () -> Unit = {},
    /** Phase 5: a part that can't reach the link (the city) shows its reach word, which opens Who sees what. */
    onOpenWho: (() -> Unit)? = null,
) {
    // A part with nothing in it yet has no switch (contract §6): there is nothing it could show.
    val parts = words.keys.mapNotNull { key -> share.parts.firstOrNull { it.key == key && it.hasContent } }
    Column(Modifier.sourcesCard()) {
        SourcesOverline(title, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 2.dp))
        leading()
        parts.forEach { part ->
            SourcesDivider()
            val word = words.getValue(part.key)
            val note =
                when {
                    part.key == "city" && share.cityLimit == "none" -> "Only you see your city (Settings, Privacy)."
                    part.key == "city" && share.cityLimit != "anyone" -> "Your privacy setting keeps your city to your connections."
                    part.key == "city" && !part.on -> "Off, the page names no place"
                    // P2.5: counted from each piece's who-sees-it.
                    part.key == "work" && share.workPieces != null ->
                        share.workPieces.let { (shown, total) -> "$shown of your $total ${if (total == 1) "piece" else "pieces"}" }
                    else -> word.note
                }
            val cityHeld = part.key == "city" && share.cityLimit != "anyone"
            // Phase 5: a part kept to a distance says how far it goes (the switch still means anyone with the link).
            val reachNote = part.reachNote().takeIf { !cityHeld } ?: note
            if (!part.linkable && !cityHeld && onOpenWho != null) {
                ShareReachRow(
                    title = word.title,
                    note = reachNote,
                    reach = REACH_WORD[part.reach] ?: part.reach,
                    tag = "profileSources.share.${part.key}",
                    onOpen = onOpenWho,
                )
            } else {
                ShareSwitchRow(
                    title = word.title,
                    note = reachNote,
                    on = part.on && !cityHeld,
                    enabled = part.key !in saving && "reach" !in saving && !cityHeld,
                    tag = "profileSources.share.${part.key}",
                    onToggle = { onToggle(part.key, it) },
                )
            }
        }
        trailing()
    }
}

@Composable
private fun WhoSeesWhatRow(onOpen: () -> Unit) {
    Row(
        modifier =
            Modifier
                .sourcesCard()
                .heightIn(min = 56.dp)
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .semantics(mergeDescendants = true) { }
                .testTag("profileSources.share.whoSeesWhat"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text("Who sees what", style = SourcesType.rowTitle)
            Text("Choose how far each part travels, from your connections to anyone with the link.", style = SourcesType.caption)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

/** A part that can't go to anyone with the link (the city, with distances): its reach word opens Who sees what. */
@Composable
private fun ShareReachRow(
    title: String,
    note: String?,
    reach: String,
    tag: String,
    onOpen: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button, onClickLabel = "Choose how far it travels", onClick = onOpen)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .semantics(mergeDescendants = true) { }
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = SourcesType.rowTitle)
            note?.let { Text(it, style = SourcesType.caption) }
        }
        Text(reach, style = SourcesType.link)
    }
}

@Composable
private fun YourCardRow(onOpen: () -> Unit) {
    Row(
        modifier =
            Modifier
                .sourcesCard()
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .semantics(mergeDescendants = true) { }
                .testTag("profileSources.share.yourCard"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SourcesTile(PantopusIcon.IdCard, PantopusColors.appSurfaceSunken, PantopusColors.appTextStrong)
        Column(Modifier.weight(1f)) {
            Text("Your card", style = SourcesType.rowTitle)
            Text(
                "Your record on one card to hand over, send or print. Only what your link shows. Opens in your browser.",
                style = SourcesType.caption,
            )
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

@Composable
internal fun FixedShareRow(
    title: String,
    note: String,
    divider: Boolean = true,
) {
    if (divider) SourcesDivider()
    Column(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 12.dp).semantics(mergeDescendants = true) { },
    ) {
        Text(title, style = SourcesType.rowTitle)
        Text(note, style = SourcesType.caption)
    }
}

/** A part's row: the whole row toggles (a 48 dp target), and TalkBack reads it as a switch with its words. */
@Composable
internal fun ShareSwitchRow(
    title: String,
    note: String?,
    on: Boolean,
    enabled: Boolean,
    tag: String,
    onToggle: (Boolean) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = onToggle)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = SourcesType.rowTitle)
            note?.let { Text(it, style = SourcesType.caption) }
        }
        Switch(
            checked = on,
            onCheckedChange = null,
            enabled = enabled,
            colors =
                SwitchDefaults.colors(
                    checkedTrackColor = PantopusColors.primary600,
                    uncheckedTrackColor = PantopusColors.appBorderStrong,
                    uncheckedBorderColor = PantopusColors.appBorderStrong,
                    uncheckedThumbColor = PantopusColors.appSurface,
                ),
        )
    }
}

@Composable
private fun ShareFooter(
    onSeeVisitor: (() -> Unit)?,
    onSavePdf: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (onSeeVisitor != null) {
            ShareButton(
                "See it as a visitor",
                primary = false,
                onClick = onSeeVisitor,
                tag = "profileSources.share.visitor",
                modifier = Modifier.weight(1f),
            )
        }
        Box(
            modifier =
                Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(PantopusColors.appSurfaceSunken)
                    .clickable(role = Role.Button, onClick = onSavePdf)
                    .padding(horizontal = 8.dp, vertical = 10.dp)
                    .testTag("profileSources.share.pdf"),
            contentAlignment = Alignment.Center,
        ) {
            Text("Save as PDF", style = SourcesType.title, textAlign = TextAlign.Center)
        }
    }
}

/** Show code: the link as a code someone can scan from this screen. */
@Composable
private fun CodeDialog(
    url: String,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Done") } },
        title = { Text("Scan to open your profile", style = SourcesType.title) },
        text = {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                Box(Modifier.size(240.dp).background(PantopusColors.appSurface).padding(12.dp)) {
                    QrCanvas(url = url, modifier = Modifier.fillMaxSize().semantics { heading() })
                }
                Spacer(Modifier.height(8.dp))
                Text(url.removePrefix("https://"), style = SourcesType.caption.copy(fontWeight = FontWeight.SemiBold))
            }
        },
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.testTag("profileSources.share.codeDialog"),
    )
}

/**
 * Save as PDF: the system's print, to "Save as PDF", of the page a signed-out visitor gets at [url] (the web's print
 * style lays it out; profile-web DECISIONS 11-23). The page loads without the app's sign-in, so a part that is off is
 * absent from the PDF too. The view reads no files or content of the phone's, loads nothing over plain http from an
 * https page, and stays on the Pantopus site: a navigation anywhere else is not followed.
 */
private fun printProfileLink(
    context: Context,
    url: String,
    jobName: String,
) {
    val printManager = context.getSystemService(Context.PRINT_SERVICE) as? PrintManager ?: return
    if (!isPantopusSite(url)) return
    val webView = WebView(context)
    webView.webViewClient =
        object : WebViewClient() {
            private var printed = false

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean =
                if (request.isForMainFrame) {
                    !isPantopusSite(request.url.toString())
                } else {
                    request.url.scheme != "https" && request.url.scheme != "http"
                }

            override fun onPageFinished(
                view: WebView,
                loadedUrl: String?,
            ) {
                if (printed || !isPantopusSite(loadedUrl)) return
                printed = true
                printManager.print(jobName, view.createPrintDocumentAdapter(jobName), null)
            }
        }
    webView.settings.apply {
        javaScriptEnabled = true
        allowFileAccess = false
        allowContentAccess = false
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
    }
    webView.loadUrl(url)
}

/**
 * Whether [url] is on the Pantopus web site (`PANTOPUS_WEB_BASE_URL`'s scheme, host and port; the host with or
 * without `www.`, which the site serves both ways).
 */
private fun isPantopusSite(url: String?): Boolean {
    val site = BuildConfig.PANTOPUS_WEB_BASE_URL.toHttpUrlOrNull() ?: return false
    val target = url?.toHttpUrlOrNull() ?: return false
    return target.scheme == site.scheme &&
        target.port == site.port &&
        target.host.removePrefix("www.") == site.host.removePrefix("www.")
}
