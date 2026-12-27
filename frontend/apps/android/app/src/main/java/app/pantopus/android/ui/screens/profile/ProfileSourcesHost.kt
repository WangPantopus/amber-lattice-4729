@file:Suppress("LongMethod", "LongParameterList", "CyclomaticComplexMethod", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.profile

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCardContent
import app.pantopus.android.ui.screens.profile.sources.AskedOfYou
import app.pantopus.android.ui.screens.profile.sources.CardsForYouActions
import app.pantopus.android.ui.screens.profile.sources.CirclePerson
import app.pantopus.android.ui.screens.profile.sources.HandshakeFace
import app.pantopus.android.ui.screens.profile.sources.KnownForActions
import app.pantopus.android.ui.screens.profile.sources.KnownForListScreen
import app.pantopus.android.ui.screens.profile.sources.LeaveCardSheet
import app.pantopus.android.ui.screens.profile.sources.OwnerRolesCard
import app.pantopus.android.ui.screens.profile.sources.OwnerWorkStart
import app.pantopus.android.ui.screens.profile.sources.PieceCreditActions
import app.pantopus.android.ui.screens.profile.sources.PieceEditorRequest
import app.pantopus.android.ui.screens.profile.sources.PieceEditorRequestSaver
import app.pantopus.android.ui.screens.profile.sources.PieceEditorResult
import app.pantopus.android.ui.screens.profile.sources.PieceOffer
import app.pantopus.android.ui.screens.profile.sources.ProfileAskRecordScreen
import app.pantopus.android.ui.screens.profile.sources.ProfileBlock
import app.pantopus.android.ui.screens.profile.sources.ProfileCircleScreen
import app.pantopus.android.ui.screens.profile.sources.ProfileCircleState
import app.pantopus.android.ui.screens.profile.sources.ProfileCoverChanges
import app.pantopus.android.ui.screens.profile.sources.ProfileCoverEditor
import app.pantopus.android.ui.screens.profile.sources.ProfileCoverRemovalViewModel
import app.pantopus.android.ui.screens.profile.sources.ProfileCoverSaved
import app.pantopus.android.ui.screens.profile.sources.ProfileCoverStart
import app.pantopus.android.ui.screens.profile.sources.ProfileCoverTop
import app.pantopus.android.ui.screens.profile.sources.ProfileCoverViewer
import app.pantopus.android.ui.screens.profile.sources.ProfileDoorsEditor
import app.pantopus.android.ui.screens.profile.sources.ProfileHandshakeSheet
import app.pantopus.android.ui.screens.profile.sources.ProfileHandshakesList
import app.pantopus.android.ui.screens.profile.sources.ProfileKnownForViewModel
import app.pantopus.android.ui.screens.profile.sources.ProfileMetSheet
import app.pantopus.android.ui.screens.profile.sources.ProfileMonthSheet
import app.pantopus.android.ui.screens.profile.sources.ProfileMonthState
import app.pantopus.android.ui.screens.profile.sources.ProfileOwnerWorkViewModel
import app.pantopus.android.ui.screens.profile.sources.ProfilePage
import app.pantopus.android.ui.screens.profile.sources.ProfilePageAction
import app.pantopus.android.ui.screens.profile.sources.ProfilePageLink
import app.pantopus.android.ui.screens.profile.sources.ProfilePieceEditor
import app.pantopus.android.ui.screens.profile.sources.ProfilePieceScreen
import app.pantopus.android.ui.screens.profile.sources.ProfilePieceState
import app.pantopus.android.ui.screens.profile.sources.ProfileRoleEditor
import app.pantopus.android.ui.screens.profile.sources.ProfileShelfEditor
import app.pantopus.android.ui.screens.profile.sources.ProfileSourcesFrame
import app.pantopus.android.ui.screens.profile.sources.ProfileTiesViewModel
import app.pantopus.android.ui.screens.profile.sources.RecordMonth
import app.pantopus.android.ui.screens.profile.sources.RoleEditorRequest
import app.pantopus.android.ui.screens.profile.sources.RoleEditorRequestSaver
import app.pantopus.android.ui.screens.profile.sources.RoleEditorResult
import app.pantopus.android.ui.screens.profile.sources.RoleSignatureActions
import app.pantopus.android.ui.screens.profile.sources.SourcesBar
import app.pantopus.android.ui.screens.profile.sources.SourcesBlockActions
import app.pantopus.android.ui.screens.profile.sources.SourcesFrameSlots
import app.pantopus.android.ui.screens.profile.sources.SourcesType
import app.pantopus.android.ui.screens.profile.sources.WORKED_LEARNED
import app.pantopus.android.ui.screens.profile.sources.WriteLineSheet
import app.pantopus.android.ui.screens.profile.sources.hasCamera
import app.pantopus.android.ui.screens.profile.sources.newRoleEditor
import app.pantopus.android.ui.screens.profile.sources.withOwnDoors
import app.pantopus.android.ui.screens.profile.sources.withOwnShelf
import app.pantopus.android.ui.screens.saved.SavedRecordCard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import kotlinx.coroutines.flow.StateFlow
import java.util.UUID

/** Where the profile with sources hands off to today's screen and the app. */
internal class SourcesHostCallbacks(
    val onBack: () -> Unit,
    val onOverflow: () -> Unit,
    /** The owner's Share: the share sheet with parts (board 21). */
    val onOpenShareSheet: () -> Unit,
    /** A visitor's Share: the link through the system share sheet. */
    val onShareLink: (String) -> Unit,
    val onSelectTab: (String) -> Unit,
    val onOpenMonth: (RecordMonth) -> Unit,
    val onCloseMonth: () -> Unit,
    val onOpenPost: (String) -> Unit,
    val onOpenProfile: (String) -> Unit,
    val onOpenPlan: (String) -> Unit,
    val onOpenGig: (String) -> Unit,
    val onOpenSupportTrain: (String) -> Unit,
    val onOpenUrl: (String) -> Unit,
    /** Opens a `pantopus://` link through the app's router (a business by its username, a person by theirs). */
    val onOpenAppLink: (Uri) -> Unit,
    /** The person's posts: today's Posts list on its own page (or, on your own page, My posts). */
    val onOpenPosts: () -> Unit,
    /** The person's Moments: their ring's player, when they have one now. */
    val onOpenMoments: (String) -> Unit,
    /** The owner added or removed pieces: the page is read again. */
    val onPiecesChanged: () -> Unit = {},
    /** One piece opened over the page (board 8), and closed again; [onRetryPiece] reads it again. */
    val onOpenPiece: (pieceId: String, ownerId: String?) -> Unit = { _, _ -> },
    val onClosePiece: () -> Unit = {},
    val onRetryPiece: () -> Unit = {},
    /** A short line over the page ("Signed."), in the profile's toast. */
    val onToast: (String) -> Unit = {},
    /** The work circle opened over the page (board 9), someone in it chosen, and closed again. */
    val onOpenCircle: () -> Unit = {},
    val onChooseInCircle: (CirclePerson) -> Unit = {},
    val onCloseCircle: () -> Unit = {},
    /** Today's conversation with someone ([userId], their [name]), with [draft] in the box, unsent (a door, a write back). */
    val onOpenConversation: (userId: String, name: String?, draft: String?) -> Unit = { _, _, _ -> },
    /** Today's card flow, to someone (a "Send a card" door). */
    val onSendCard: (userId: String, name: String?) -> Unit = { _, _ -> },
)

/**
 * A flow of a view-model that only some modes have (the owner's Work, signing, Known for: none in Preview as),
 * collected in its own group. Collected through `?.` instead, switching between the owner's page and Preview as left
 * the page's remembered state out of step and closed the app.
 */
@Composable
private fun <T> collectedOrNull(flow: StateFlow<T>?): T? = if (flow == null) null else flow.collectAsStateWithLifecycle().value

/**
 * The profile with sources inside today's profile screen: [page] is drawn by `ProfileSourcesFrame`, and everything
 * around it (Connect, Message and their sheets, ⋯, the owner's Edit profile, Preview as, tips, account list and Log
 * out, the pinned row) is today's, so it all works as it does today (SPEC §2, "What stays").
 */
@Composable
internal fun ProfileSourcesPage(
    page: ProfilePage,
    content: PublicProfileContent,
    mode: ProfileFrameMode,
    actions: ProfileActionsState,
    callbacks: ProfileActionCallbacks,
    pinned: List<PinnedCard>?,
    selectedTab: String?,
    month: ProfileMonthState?,
    viewerId: String?,
    host: SourcesHostCallbacks,
    /** The signed-in viewer's own face, beside the other person's on a handshake (board 19). */
    viewerFace: HandshakeFace? = null,
    piece: ProfilePieceState? = null,
    circle: ProfileCircleState? = null,
) {
    val owner = mode as? ProfileFrameMode.Owner
    val preview = mode as? ProfileFrameMode.Preview
    val header = page.header
    val shareUrl = page.actions.filterIsInstance<ProfilePageAction.Share>().firstOrNull()?.url
    val context = LocalContext.current
    // Phase 2 (board 10): the owner's offers and pieces at the top of Work, and the piece editor over the page.
    val ownerWork: ProfileOwnerWorkViewModel? = if (owner != null && preview == null) hiltViewModel() else null
    val ownerPieces = collectedOrNull(ownerWork?.state)
    LaunchedEffect(ownerWork) { ownerWork?.load() }
    // Signing (P2.5): "Asked of you" on the owner's own Work, and a signer's own choices on any piece they signed.
    val ties: ProfileTiesViewModel? = if (preview == null && viewerId != null) hiltViewModel() else null
    val asks = collectedOrNull(ties?.asks).orEmpty()
    val asksBusy = collectedOrNull(ties?.busy).orEmpty()
    val tiesNotice = collectedOrNull(ties?.notice)
    val tiesChanged = collectedOrNull(ties?.changed) ?: 0
    LaunchedEffect(ties, owner != null) { if (owner != null) ties?.loadAsks() }
    LaunchedEffect(tiesNotice) {
        tiesNotice?.let {
            host.onToast(it)
            ties?.dismissNotice()
        }
    }
    LaunchedEffect(tiesChanged) {
        if (tiesChanged > 0) {
            ownerWork?.load()
            host.onPiecesChanged()
            if (piece != null) host.onRetryPiece()
        }
    }
    var editor by rememberSaveable(stateSaver = PieceEditorRequestSaver) { mutableStateOf<PieceEditorRequest?>(null) }
    // Known for (P3.2): the writer's sheet, a line taken back, every line opened, the person's Lines for you.
    val knownFor: ProfileKnownForViewModel? = if (preview == null && viewerId != null) hiltViewModel() else null
    val knownForList = collectedOrNull(knownFor?.list)
    val knownForSheet = collectedOrNull(knownFor?.sheet)
    val knownForBusy = collectedOrNull(knownFor?.busy).orEmpty()
    val knownForNotice = collectedOrNull(knownFor?.notice)
    val knownForChanged = collectedOrNull(knownFor?.changed) ?: 0
    LaunchedEffect(knownForNotice) {
        knownForNotice?.let {
            host.onToast(it)
            knownFor?.dismissNotice()
        }
    }
    LaunchedEffect(knownForChanged) { if (knownForChanged > 0) host.onPiecesChanged() }
    // Roles and schools (P2.6): the owner's role editor over the page.
    var roleEditor by rememberSaveable(stateSaver = RoleEditorRequestSaver) { mutableStateOf<RoleEditorRequest?>(null) }
    // The shelf (P3.1) and doors (P3.3): the owner's editors over the page (each session keys its view-model).
    var shelfEditor by rememberSaveable { mutableStateOf<String?>(null) }
    var doorsEditor by rememberSaveable { mutableStateOf<String?>(null) }
    // Leave your card (P3.3, board 20) on someone else's page.
    var leaveCard by rememberSaveable { mutableStateOf<String?>(null) }
    // The handshake (P4.2): its sheet over the page, and your own handshakes (Met in person).
    var handshake by rememberSaveable { mutableStateOf<String?>(null) }
    var handshakesList by rememberSaveable { mutableStateOf<String?>(null) }
    // "You and Maria have met" opened (board 19): the viewer's own handshake with the person.
    var youMet by rememberSaveable { mutableStateOf<String?>(null) }
    // The picture at the top: open on the whole screen, and the window that sets, changes or adjusts your own. What was
    // just saved shows at once, until the page has read itself again.
    var coverOpen by rememberSaveable { mutableStateOf(false) }
    var coverEditor by rememberSaveable { mutableStateOf<String?>(null) }
    var coverStart by rememberSaveable { mutableStateOf(ProfileCoverStart.None) }
    var coverTop by remember { mutableStateOf(ProfileCoverTop(shape = 2.4f, mark = 0.34f)) }
    var coverSaved by remember(page) { mutableStateOf<ProfileCoverSaved?>(null) }
    val cover = coverSaved.let { if (it != null) it.cover else header.cover }
    val coverRemoval: ProfileCoverRemovalViewModel? = if (owner != null && preview == null) hiltViewModel() else null
    val coverRemoving = collectedOrNull(coverRemoval?.state)
    val ownFace = HandshakeFace(header.name, header.portraitUrl)
    // Ask the record (P5.3): its screen over the page, on someone else's page only.
    var askRecord by rememberSaveable { mutableStateOf<String?>(null) }
    val askAction =
        page.actions
            .filterIsInstance<ProfilePageAction.Ask>()
            .firstOrNull()
            ?.takeIf { owner == null && preview == null && viewerId != null }
    val shakeHands =
        page.actions
            .filterIsInstance<ProfilePageAction.Handshake>()
            .firstOrNull()
            ?.takeIf { preview == null && viewerId != null }
    val ownPage = owner != null && preview == null
    // A signed-in visitor on a page with a username to leave the card at.
    val canLeaveCard = viewerId != null && header.username != null
    // The owner's first tab has a shelf and doors to fill even where the server sent none.
    val drawnPage =
        remember(page, ownPage, coverSaved) {
            (if (ownPage) page.withOwnShelf().withOwnDoors() else page).let { p ->
                if (coverSaved == null) p else p.copy(header = p.header.copy(cover = cover))
            }
        }

    fun openEditor(
        pieceId: String?,
        offer: PieceOffer?,
    ) {
        editor = PieceEditorRequest(UUID.randomUUID().toString(), pieceId, offer)
    }

    fun openCoverEditor(start: ProfileCoverStart) {
        coverStart = start
        coverEditor = UUID.randomUUID().toString()
    }
    val onOpenLink: (ProfilePageLink) -> Unit = { link ->
        when (link) {
            is ProfilePageLink.Tab -> host.onSelectTab(link.key)
            ProfilePageLink.Record -> host.onSelectTab("record")
            is ProfilePageLink.Month ->
                link.month.split("-").takeIf { it.size == 2 }?.let { (y, m) ->
                    val year = y.toIntOrNull()
                    val index = m.toIntOrNull()?.minus(1)
                    if (year != null && index != null && index in 0..11) host.onOpenMonth(RecordMonth(year, index))
                }
            is ProfilePageLink.Piece -> host.onOpenPiece(link.id, link.userId)
            is ProfilePageLink.Business -> host.onOpenAppLink(Uri.parse("pantopus://b/${Uri.encode(link.username)}"))
            is ProfilePageLink.Profile ->
                link.userId?.let(host.onOpenProfile)
                    ?: link.username?.let { host.onOpenAppLink(Uri.parse("pantopus://u/${Uri.encode(it)}")) }
            is ProfilePageLink.Plan -> host.onOpenPlan(link.id)
            is ProfilePageLink.Gig -> host.onOpenGig(link.id)
            is ProfilePageLink.SupportTrain -> host.onOpenSupportTrain(link.id)
            is ProfilePageLink.Posts -> host.onOpenPosts()
            is ProfilePageLink.Moments -> host.onOpenMoments(link.userId)
            is ProfilePageLink.Url -> host.onOpenUrl(link.url)
            is ProfilePageLink.Message -> host.onOpenConversation(link.userId, header.name, link.text)
            is ProfilePageLink.SendCard -> host.onSendCard(link.userId, link.name ?: header.name)
            ProfilePageLink.Circle -> host.onOpenCircle()
            ProfilePageLink.KnownFor -> knownFor?.openList(header.userId, owner = owner != null, audience = null)
            ProfilePageLink.KnownForWrite -> header.username?.let { knownFor?.openSheet(it) }
            ProfilePageLink.Handshakes -> if (owner != null && preview == null) handshakesList = UUID.randomUUID().toString()
        }
    }
    val blockActions =
        SourcesBlockActions(
            onOpenLink = onOpenLink,
            onOpenMonth = host.onOpenMonth,
            onConnect = callbacks.onConnect.takeIf { actions.connection == ProfileConnection.None && preview == null },
            viewerId = viewerId,
            interactive = preview == null,
            onEditRole = if (owner != null && preview == null) { role -> roleEditor = newRoleEditor(role) } else null,
            roleSignature =
                ties?.takeIf { owner == null && preview == null }?.let { vm ->
                    RoleSignatureActions(onNameOnLinks = vm::setBusinessNameOnLinks, onTakeOff = vm::takeBusinessNameOff)
                },
            knownFor =
                knownFor?.let { vm ->
                    KnownForActions(
                        onWrite = { header.username?.let(vm::openSheet) },
                        onTakeBack = { line -> line.id?.let(vm::takeBack) },
                        onShow = { line, shown -> line.id?.let { vm.setShown(it, shown) } },
                        busy = knownForBusy,
                    )
                },
            onEditShelf = if (ownPage) ({ shelfEditor = UUID.randomUUID().toString() }) else null,
            onEditDoors = if (ownPage) ({ doorsEditor = UUID.randomUUID().toString() }) else null,
            onAddPiece = if (ownPage) ({ openEditor(pieceId = null, offer = null) }) else null,
            onOpenYouMet = if (owner == null && preview == null && viewerId != null) ({ youMet = UUID.randomUUID().toString() }) else null,
            onLeaveCard =
                if (owner == null && preview == null && canLeaveCard) {
                    { leaveCard = UUID.randomUUID().toString() }
                } else {
                    null
                },
            cardsForYou =
                if (ownPage) {
                    CardsForYouActions(
                        onReply = { userId, name -> host.onOpenConversation(userId, name, null) },
                        onChanged = host.onPiecesChanged,
                    )
                } else {
                    null
                },
        )
    // With no roles yet, the owner's Work still ends with the way to add one.
    val workHasRoles = page.tabs.firstOrNull { it.key == "work" }?.blocks?.any { it.id == WORKED_LEARNED } == true
    val slots =
        SourcesFrameSlots(
            // A preview's banner sits above the page; your own page and someone else's have the bar over it ([bar]).
            topBar = { (mode as? ProfileFrameMode.Preview)?.let { PreviewBanner(audience = it.audience, onDone = it.onDone) } },
            bar =
                when (mode) {
                    is ProfileFrameMode.Preview -> null
                    // Shake hands moved from under the name into the bar (phone profile spec §5), the same sheet.
                    is ProfileFrameMode.Owner ->
                        SourcesBar(
                            onMenu = mode.onMenu,
                            onBack = host.onBack,
                            closes = mode.cover,
                            backTag = "ownerProfileClose",
                            onShakeHands = shakeHands?.let { { handshake = UUID.randomUUID().toString() } },
                            shakeHandsLabel = shakeHands?.text ?: "Shake hands",
                            onShare = host.onOpenShareSheet,
                            shareLabel = "Share your profile",
                            shareTag = "ownerProfileShare",
                            tag = "ownerProfileTopBar",
                        )
                    ProfileFrameMode.Visitor ->
                        SourcesBar(
                            onMenu = null,
                            onBack = host.onBack,
                            backTag = "publicProfileBack",
                            onShakeHands = shakeHands?.let { { handshake = UUID.randomUUID().toString() } },
                            shakeHandsLabel = "Shake hands with ${header.firstName}",
                            onShare = shareUrl?.let { url -> { host.onShareLink(url) } },
                            shareLabel = "Share ${header.firstName}'s page",
                            onMore = host.onOverflow,
                        )
                },
            headerActions = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    ProfileFrameHeaderActions(
                        mode = mode,
                        content = content,
                        header = owner?.extras?.let { ownerHeader(content.header, it) } ?: content.header,
                        actions = actions,
                        callbacks = callbacks,
                        hasNoPins = pinned?.isEmpty() == true,
                        // The web's SourcesProfile draws the owner's tips on the first tab, not under the name.
                        withTips = false,
                    )
                    askAction?.let { action ->
                        ProfileActionButton(
                            title = action.text,
                            icon = PantopusIcon.Sparkles,
                            primary = false,
                            onClick = { askRecord = UUID.randomUUID().toString() },
                            modifier = Modifier.fillMaxWidth(),
                            testTag = "profileSources.askRecord",
                        )
                    }
                    if (mode == ProfileFrameMode.Visitor) {
                        ReachButtons(
                            page = page,
                            onCall = { phone -> context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${Uri.encode(phone)}"))) },
                            onEmail = {
                                    email ->
                                context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:${Uri.encode(email)}")))
                            },
                        )
                    }
                }
            },
            afterHeader = {
                ProfileFrameOwnerTips(
                    mode = mode,
                    content = content,
                    header = owner?.extras?.let { ownerHeader(content.header, it) } ?: content.header,
                    callbacks = callbacks,
                    hasNoPins = pinned?.isEmpty() == true,
                    topPadding = 0.dp,
                )
            },
            pinnedPosts = {
                PinnedRow(
                    cards = pinned.orEmpty(),
                    onOpen = host.onOpenPost.takeIf { preview == null },
                    onEdit = callbacks.onEditProfile.takeIf { owner != null },
                )
            },
            workStart =
                owner?.takeIf { preview == null }?.let {
                    {
                        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                            AskedOfYou(
                                asks = asks,
                                busy = asksBusy,
                                onOpen = { ask -> ask.pieceId?.let { id -> host.onOpenPiece(id, ask.fromUserId) } },
                                onSign = { ask, choices -> ties?.sign(ask, choices) },
                                onDecline = { ask -> ties?.decline(ask) },
                            )
                            OwnerWorkStart(
                                offers = ownerPieces?.offered.orEmpty(),
                                onStart = { offer -> openEditor(pieceId = null, offer = offer) },
                                onAdd = { openEditor(pieceId = null, offer = null) },
                            )
                        }
                    }
                },
            workEnd =
                owner?.takeIf { preview == null && !workHasRoles }?.let {
                    { OwnerRolesCard(title = null, lines = emptyList(), onEdit = { role -> roleEditor = newRoleEditor(role) }) }
                },
            recordSaved = if (owner != null && preview == null) ({ SavedRecordCard() }) else null,
            pageEnd = {
                if (owner != null) {
                    OwnerAccountSection(
                        extras = owner.extras ?: OwnerExtras(),
                        navigation = owner.navigation,
                        onOpenMonth = owner.actions.onOpenMonth,
                        onShareMonth = owner.actions.onShareMonth,
                        onOpenInvite = owner.actions.onOpenInvite,
                        onLogOut = owner.actions.onLogOut,
                    )
                }
            },
            onShare =
                when {
                    preview != null -> null
                    owner != null -> host.onOpenShareSheet
                    else -> shareUrl?.let { url -> { host.onShareLink(url) } }
                },
            onOpenCover =
                if (cover != null || ownPage) {
                    { top ->
                        coverTop = top
                        if (cover != null) coverOpen = true else openCoverEditor(ProfileCoverStart.None)
                    }
                } else {
                    null
                },
            onBack = {
                if (selectedTab != null && selectedTab != page.tabs.firstOrNull()?.key) {
                    host.onSelectTab(
                        page.tabs.first().key,
                    )
                } else {
                    host.onBack()
                }
            },
        )
    // An opened piece covers the page, which stays where it was underneath (its scroll, its tab) for Back.
    Box(Modifier.fillMaxSize()) {
        // Whatever is open over the page hides the page from TalkBack.
        val covered =
            listOfNotNull(
                piece,
                editor,
                circle,
                roleEditor,
                knownForList,
                shelfEditor,
                doorsEditor,
                handshake,
                handshakesList,
                youMet,
                askRecord,
                coverEditor,
            ).isNotEmpty()
        Box(if (covered) Modifier.clearAndSetSemantics { } else Modifier) {
            ProfileSourcesFrame(
                page = drawnPage,
                selectedTab = selectedTab,
                onSelectTab = host.onSelectTab,
                slots = slots,
                actions = blockActions,
                month = month?.takeIf { it !is ProfileMonthState.Empty }?.at,
                scrollToTop = owner?.scrollToTop,
                covered = covered,
            )
        }
        if (knownForList != null) {
            KnownForListScreen(
                state = knownForList,
                firstName = header.firstName,
                busy = knownForBusy,
                onClose = { knownFor?.closeList() },
                onShow = { line, shown -> line.id?.let { knownFor?.setShown(it, shown) } },
                onToggleTop = { line -> line.id?.let { knownFor?.toggleOnTop(it) } },
                onTakeBack = { line -> line.id?.let { knownFor?.takeBack(it) } },
            )
            BackHandler { knownFor?.closeList() }
        }
        if (circle != null) {
            Box(if (piece != null || editor != null) Modifier.clearAndSetSemantics { } else Modifier) {
                ProfileCircleScreen(
                    state = circle,
                    header = header,
                    onClose = host.onCloseCircle,
                    onChoose = host.onChooseInCircle,
                    onOpenPiece = { p ->
                        val link = p.line.link as? ProfilePageLink.Piece
                        host.onOpenPiece(link?.id ?: p.id, link?.userId)
                    },
                )
            }
        }
        if (piece != null) {
            Box(if (editor != null) Modifier.clearAndSetSemantics { } else Modifier) {
                ProfilePieceScreen(
                    state = piece,
                    firstName = if (owner != null && preview == null) "you" else header.firstName,
                    onBack = host.onClosePiece,
                    onRetry = host.onRetryPiece,
                    onOpenLink = onOpenLink,
                    onEdit =
                        { openEditor(pieceId = piece.id, offer = null) }
                            .takeIf { owner != null && preview == null && (piece as? ProfilePieceState.Ready)?.foreign != true },
                    credits =
                        ties?.let { vm ->
                            PieceCreditActions(
                                owner = header,
                                onOpenPerson = { id -> if (id != header.userId) host.onOpenProfile(id) },
                                onTakeNameOff = vm::takeNameOff,
                                onChangeChoices = vm::change,
                            )
                        },
                )
            }
        }
        editor?.let { request ->
            ProfilePieceEditor(
                ownerId = header.userId,
                request = request,
                onClose = { result ->
                    editor = null
                    if (result != PieceEditorResult.Cancelled) {
                        ownerWork?.load()
                        host.onPiecesChanged()
                        when {
                            piece == null -> Unit
                            result == PieceEditorResult.Removed -> host.onClosePiece()
                            else -> host.onRetryPiece()
                        }
                    }
                },
            )
        }
        coverEditor?.let { session ->
            ProfileCoverEditor(
                session = session,
                current = cover,
                top = coverTop,
                start = coverStart,
                name = header.name,
                portraitUrl = header.portraitUrl,
                userId = header.userId,
                onClose = { saved ->
                    coverEditor = null
                    if (saved != null) {
                        coverSaved = ProfileCoverSaved(saved)
                        coverOpen = false
                        host.onPiecesChanged()
                    }
                },
            )
        }
        shelfEditor?.let { session ->
            ProfileShelfEditor(
                session = session,
                onClose = { saved ->
                    shelfEditor = null
                    if (saved) host.onPiecesChanged()
                },
            )
        }
        doorsEditor?.let { session ->
            ProfileDoorsEditor(
                session = session,
                firstName = header.firstName,
                onClose = { saved ->
                    doorsEditor = null
                    if (saved) host.onPiecesChanged()
                },
            )
        }
        handshakesList?.let { session ->
            Box(if (handshake != null) Modifier.clearAndSetSemantics { } else Modifier) {
                ProfileHandshakesList(
                    session = session,
                    me = ownFace,
                    shaking = handshake != null,
                    onShakeHands = { handshake = UUID.randomUUID().toString() },
                    onOpenPerson = host.onOpenProfile,
                    // "Who sees it: Change": your Share your profile, as on the web.
                    onChangeWho = {
                        handshakesList = null
                        host.onOpenShareSheet()
                    },
                    onChanged = host.onPiecesChanged,
                    onClose = { handshakesList = null },
                )
            }
        }
        askRecord?.let { session ->
            ProfileAskRecordScreen(
                session = session,
                userId = header.userId,
                firstName = header.firstName,
                onClose = { askRecord = null },
            )
        }
        handshake?.let { session ->
            ProfileHandshakeSheet(
                session = session,
                // From someone's page, only that person can read the code.
                withUserId = header.userId.takeIf { owner == null },
                me = if (owner != null) ownFace else viewerFace,
                onChanged = host.onPiecesChanged,
                onClose = { handshake = null },
            )
        }
        youMet?.let { session ->
            ProfileMetSheet(
                session = session,
                met = null,
                personId = header.userId,
                me = viewerFace,
                onChangeWho = null,
                // "Ask Maria to connect" while the viewer isn't connected (the web's sheet does the same).
                onConnect =
                    callbacks.onConnect.takeIf { actions.connection == ProfileConnection.None }?.let { connect ->
                        {
                            youMet = null
                            connect()
                        }
                    },
                onGone = {
                    youMet = null
                    host.onPiecesChanged()
                },
                onClose = { youMet = null },
            )
        }
        roleEditor?.let { request ->
            ProfileRoleEditor(
                request = request,
                onClose = { result ->
                    roleEditor = null
                    if (result != RoleEditorResult.Cancelled) host.onPiecesChanged()
                },
            )
        }
    }
    // The whole picture; while it is being changed or moved the window for that has its place, and leaving it comes back.
    if (coverOpen && coverEditor == null && cover != null) {
        ProfileCoverViewer(
            cover = cover,
            label = if (ownPage) "Your picture at the top" else "${header.firstName}'s picture at the top",
            changes =
                coverRemoval?.let { removal ->
                    ProfileCoverChanges(
                        onChoose = { openCoverEditor(ProfileCoverStart.Library) },
                        onTake = if (context.hasCamera()) ({ openCoverEditor(ProfileCoverStart.Camera) }) else null,
                        onAdjust = { openCoverEditor(ProfileCoverStart.None) },
                        onRemove = {
                            removal.remove {
                                coverSaved = ProfileCoverSaved(null)
                                coverOpen = false
                                host.onPiecesChanged()
                            }
                        },
                        removing = coverRemoving?.removing == true,
                        problem = coverRemoving?.problem,
                    )
                },
            onClose = {
                coverOpen = false
                coverRemoval?.dismiss()
            },
        )
    }
    leaveCard?.let { session ->
        header.username?.let { username ->
            LeaveCardSheet(
                session = session,
                username = username,
                firstName = header.firstName,
                viewerId = viewerId,
                onChanged = host.onPiecesChanged,
                onDismiss = { leaveCard = null },
            )
        }
    }
    knownForSheet?.let { state ->
        WriteLineSheet(
            state = state,
            firstName = header.firstName,
            onDismiss = { knownFor?.closeSheet() },
            onWrite = { text, reason, nameOnLinks -> header.username?.let { knownFor?.write(it, text, reason, nameOnLinks) } },
        )
    }
    val chart = page.tabs.flatMap { it.blocks }.filterIsInstance<ProfileBlock.RecordChart>().firstOrNull()
    if (month != null && month !is ProfileMonthState.Empty && chart != null) {
        ProfileMonthSheet(
            state = month,
            chart = chart,
            onOpenMonth = host.onOpenMonth,
            onOpenLink = { link ->
                host.onCloseMonth()
                onOpenLink(link)
            },
            onDismiss = host.onCloseMonth,
        )
    }
}

/** Call and Email for someone who shows them to this viewer (board 3, connections and household only). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReachButtons(
    page: ProfilePage,
    onCall: (String) -> Unit,
    onEmail: (String) -> Unit,
) {
    val call = page.actions.filterIsInstance<ProfilePageAction.Call>().firstOrNull()
    val email = page.actions.filterIsInstance<ProfilePageAction.Email>().firstOrNull()
    if (call == null && email == null) return
    ProfileActionRow(profileLargeText()) {
        call?.let {
            ProfileActionButton(
                title = "Call",
                icon = PantopusIcon.Phone,
                primary = false,
                onClick = { onCall(it.phone) },
                modifier = Modifier.weight(1f),
                testTag = "profileSources.call",
            )
        }
        email?.let {
            ProfileActionButton(
                title = "Email",
                icon = PantopusIcon.Mail,
                primary = false,
                onClick = { onEmail(it.email) },
                modifier = Modifier.weight(1f),
                testTag = "profileSources.email",
            )
        }
    }
}

/**
 * The person's posts on their own page (the November 1 Posts tab, which the profile with sources turns into a row;
 * SPEC §2): today's Pulse cards, empty state and Try again.
 */
@Composable
internal fun ProfileSourcesPostsPage(
    firstName: String,
    content: PublicProfileContent,
    cards: List<PulsePostCardContent>,
    actions: ProfilePostCardActions,
    loadFailed: Boolean,
    loading: Boolean,
    hiddenByBlock: Boolean,
    onSayHi: (() -> Unit)?,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.posts")) {
        Row(
            modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ProfileIconButton(
                icon = PantopusIcon.ChevronLeft,
                label = "Back",
                onClick = onBack,
                iconSize = 26.dp,
                testTag = "profileSources.posts.back",
            )
            Text(
                text = "$firstName's posts",
                style = SourcesType.title,
                textAlign = TextAlign.Center,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            Spacer(Modifier.size(48.dp))
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 12.dp)) {
            Box(Modifier.fillMaxWidth()) {
                LocalProfilePosts(
                    cards = cards,
                    actions = actions,
                    firstName = firstName,
                    joinedRecently = content.header.trust.joinedRecently,
                    isOwnProfile = content.isOwner,
                    loadFailed = loadFailed,
                    hiddenByBlock = hiddenByBlock,
                    onSayHi = onSayHi,
                    onRetry = onRetry,
                    loading = loading,
                )
            }
            Spacer(Modifier.height(40.dp))
        }
    }
}
