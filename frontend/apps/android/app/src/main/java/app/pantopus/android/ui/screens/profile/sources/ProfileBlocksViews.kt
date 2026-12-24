@file:Suppress("LongMethod", "LongParameterList", "MagicNumber", "TooManyFunctions", "MatchingDeclarationName", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.profile.sources

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.screens.profile.InCommonLine
import app.pantopus.android.ui.screens.profile.ProfileAvatar
import app.pantopus.android.ui.screens.profile.ProfileInCommon
import app.pantopus.android.ui.screens.profile.ProfilePrompt
import app.pantopus.android.ui.screens.profile.inCommonLines
import app.pantopus.android.ui.screens.profile.profileLargeText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.SubcomposeAsyncImage

/** What the blocks do when tapped. In a preview nothing acts ([interactive] false): it shows the page, it doesn't use it. */
internal class SourcesBlockActions(
    val onOpenLink: (ProfilePageLink) -> Unit = {},
    /** A month on the Record chart; null on a page that can't open months. */
    val onOpenMonth: ((RecordMonth) -> Unit)? = null,
    /** `more_closer`'s Ask to connect; null when the viewer can't ask (already asked, a preview). */
    val onConnect: (() -> Unit)? = null,
    /** Leave your card (phase 3); null leaves the button out. */
    val onLeaveCard: (() -> Unit)? = null,
    /** The signed-in viewer, for "You and …" words ("You're going to Maria's …"). */
    val viewerId: String? = null,
    val interactive: Boolean = true,
    /** The owner's own page: change a role or school ("Worked and learned"), or add one (null); null elsewhere. */
    val onEditRole: ((ProfileRole?) -> Unit)? = null,
    /** A business's owner reading a role their business signed (p2.11); null where nobody signed in can act. */
    val roleSignature: RoleSignatureActions? = null,
    /** Known for (P3.2): write a line, take one's own back, and the person's show or keep hidden. */
    val knownFor: KnownForActions? = null,
    /** The owner's own page: open the shelf editor (P3.1); null elsewhere. */
    val onEditShelf: (() -> Unit)? = null,
    /** The owner's own page: the empty place on their wall opens the piece editor; null elsewhere. */
    val onAddPiece: (() -> Unit)? = null,
    /** "You and Maria have met" on someone's page: open that handshake (board 19); null where it can't. */
    val onOpenYouMet: (() -> Unit)? = null,
    /** The owner's own page: open the doors editor (P3.3); null elsewhere. */
    val onEditDoors: (() -> Unit)? = null,
    /** The owner's own page: "Cards left for you" (P3.3) write back, remove and block; null elsewhere. */
    val cardsForYou: CardsForYouActions? = null,
)

/** A notice (something waiting on pantopus.com): its words in a row that opens the page in the browser. */
@Composable
private fun NoticeRow(
    block: ProfileBlock.Notice,
    open: (ProfilePageLink?) -> (() -> Unit)?,
) {
    val onOpen = open(ProfilePageLink.Url(block.url, block.site))
    Row(
        modifier =
            Modifier
                .sourcesCard()
                .heightIn(min = 48.dp)
                .then(
                    if (onOpen != null) {
                        Modifier.clickable(
                            onClickLabel = "Open on pantopus.com",
                            role = Role.Button,
                            onClick = onOpen,
                        )
                    } else {
                        Modifier
                    },
                )
                .padding(horizontal = 16.dp, vertical = 14.dp)
                .semantics(mergeDescendants = true) { },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SourcesTile(PantopusIcon.Bell, PantopusColors.primary50, PantopusColors.primary600)
        Text(block.text, style = SourcesType.body, modifier = Modifier.weight(1f))
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

/** The viewer's own handshake with the person, on the person's page (phase 4). */
internal const val YOU_MET = "you_met"

/** Every piece on the page's tabs (for the work line's dots). */
internal fun ProfilePage.workPieces(): List<WorkPiece> =
    tabs
        .flatMap { it.blocks }
        .filterIsInstance<ProfileBlock.Pieces>()
        .flatMap { it.pieces }

/** One block, in its card. A block the app can't draw here draws nothing. */
@Composable
internal fun SourcesBlock(
    block: ProfileBlock,
    page: ProfilePage,
    actions: SourcesBlockActions,
    slots: SourcesFrameSlots,
    month: RecordMonth?,
) {
    val open: (ProfilePageLink?) -> (() -> Unit)? = { link -> link?.takeIf { actions.interactive }?.let { { actions.onOpenLink(it) } } }
    when (block) {
        is ProfileBlock.Lines ->
            if (block.id == WORKED_LEARNED && actions.onEditRole != null && actions.interactive) {
                OwnerRolesCard(block.title, block.lines, actions.onEditRole)
            } else {
                LinesCard(
                    block,
                    // "You and Maria have met" opens that handshake (board 19), as on the web.
                    if (block.id == YOU_MET) { _ -> actions.onOpenYouMet?.takeIf { actions.interactive } } else open,
                    page.header.firstName,
                    actions.roleSignature?.takeIf { actions.interactive },
                )
            }
        is ProfileBlock.Circle -> CircleCard(block, open(ProfilePageLink.Circle))
        is ProfileBlock.Says -> CardColumn { SaysContent(block) }
        is ProfileBlock.KnownFor -> CardColumn { KnownForContent(block, open, actions.knownFor?.takeIf { actions.interactive }) }
        // The web's KnownForHiddenBlock: the Known for card with the server's note; never in a preview.
        is ProfileBlock.KnownForHidden ->
            if (actions.interactive) {
                // The link's 48 dp row takes the card's top inset, so the over-line sits where the Doors card's does.
                CardColumn(top = 2.dp) {
                    BlockTitle(title = block.title ?: "Known for", more = block.more, onMore = open(block.more?.link))
                    Text(
                        block.text,
                        style = SourcesType.body.copy(lineHeight = 22.sp, color = PantopusColors.appTextSecondary),
                        modifier = Modifier.testTag("profileSources.knownForHidden"),
                    )
                }
            }
        is ProfileBlock.KnownForWriteOnly ->
            CardColumn {
                BlockTitle(title = block.title ?: "Known for")
                WriteLineRow(block.write, actions.knownFor?.takeIf { actions.interactive }?.onWrite)
            }
        is ProfileBlock.LinesForYou -> LinesForYouCard(block, actions.knownFor?.takeIf { actions.interactive })
        is ProfileBlock.InCommon -> InCommonCard(block, page, actions)
        is ProfileBlock.Doors -> DoorsCard(block, actions, open)
        is ProfileBlock.Shelf -> ShelfCard(block, actions.onEditShelf?.takeIf { actions.interactive })
        is ProfileBlock.Wall ->
            ProfileWallBlock(
                block = block,
                rings = page.header.rings,
                onOpen = open,
                onAdd = actions.onAddPiece?.takeIf { actions.interactive },
                opensPage = page.tabs.firstOrNull()?.blocks.orEmpty().none { it.waitsForOwner() },
                readAt = page.readAt,
            )
        is ProfileBlock.Cards -> CardsForYouCard(block, actions.cardsForYou?.takeIf { actions.interactive })
        is ProfileBlock.Prompts -> PromptsCard(block)
        is ProfileBlock.PinnedPosts -> slots.pinnedPosts()
        is ProfileBlock.Rows -> RowsCard(block, open)
        is ProfileBlock.MoreCloser -> MoreCloserCard(block, actions)
        is ProfileBlock.RecordChart -> RecordChartCard(block, page.header.firstName, actions, month)
        is ProfileBlock.CanDo -> CanDoCard(block)
        is ProfileBlock.Pieces -> if (block.pinned) PinnedPieces(block, open) else PieceList(block, open)
        is ProfileBlock.WorkRings ->
            WorkLineCard(
                rings = block,
                list = null,
                known = page.workPieces(),
                firstName = page.header.firstName,
                open = open,
            )
        is ProfileBlock.Owns -> OwnsCard(block, open)
        is ProfileBlock.Notice -> NoticeRow(block, open)
    }
}

/**
 * A card with the boards' inner padding (16 20 18) and 12 between its parts. No test tag on a card: a tagged card would
 * become one accessibility node, and TalkBack reads a scrolling page's top-level node as a single item.
 */
@Composable
private fun CardColumn(
    modifier: Modifier = Modifier,
    top: androidx.compose.ui.unit.Dp = 16.dp,
    content: @Composable () -> Unit,
) {
    Column(
        modifier = modifier.sourcesCard().padding(start = 20.dp, end = 20.dp, top = top, bottom = 18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) { content() }
}

/** A block's title row: the over-line, and a quiet note or a link on the right. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BlockTitle(
    title: String?,
    color: Color = PantopusColors.appTextSecondary,
    trailing: String? = null,
    more: ProfileMore? = null,
    onMore: (() -> Unit)? = null,
) {
    if (title == null && trailing == null && more == null) return
    // At the largest text the note goes under the title, so neither is squeezed to a sliver.
    val stacked = profileLargeText() && more == null
    if (stacked && title != null && trailing != null) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            SourcesOverline(title, color = color)
            Text(trailing, style = SourcesType.caption)
        }
        return
    }
    if (more == null) {
        // The title and its note at the two ends (the web's Section: justify-between); the note goes under the title
        // when both don't fit.
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (title != null) {
                SourcesOverline(title, modifier = Modifier.alignByBaseline().padding(end = 12.dp), color = color)
            } else {
                Spacer(Modifier)
            }
            trailing?.let { Text(it, style = SourcesType.caption, modifier = Modifier.alignByBaseline()) }
        }
        return
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        title?.let { SourcesOverline(it, modifier = Modifier.weight(1f), color = color) } ?: Spacer(Modifier.weight(1f))
        trailing?.let {
            Text(
                it,
                style = SourcesType.caption,
                textAlign = TextAlign.End,
                modifier = Modifier.padding(start = 8.dp).weight(1f, fill = false),
            )
        }
        Box(
            modifier =
                Modifier
                    .heightIn(min = 48.dp)
                    .then(if (onMore != null) Modifier.clickable(role = Role.Button, onClick = onMore) else Modifier)
                    .padding(start = 8.dp),
            contentAlignment = Alignment.CenterEnd,
        ) {
            Text(more.text, style = SourcesType.link)
        }
    }
}

/** A Record group's over-line takes its lane's colour (board 12); elsewhere titles are the quiet grey. */
private fun laneTitleColor(id: String): Color =
    when (id) {
        "record_home" -> PantopusColors.home
        "record_work" -> PantopusColors.magic
        "record_others" -> PantopusColors.personal
        else -> PantopusColors.appTextSecondary
    }

@Composable
private fun LinesCard(
    block: ProfileBlock.Lines,
    open: (ProfilePageLink?) -> (() -> Unit)?,
    firstName: String,
    signature: RoleSignatureActions?,
) {
    CardColumn {
        BlockTitle(title = block.title, color = laneTitleColor(block.id), more = block.more, onMore = open(block.more?.link))
        block.lines.forEach { line ->
            val who = line.who
            if (who != null) WrittenLine(line, who, open) else InkLineRow(line = line, onOpen = open(line.link))
            // A role the viewer's business signed: its name on links, or its name off (p2.11, p2.13).
            val role = line.role
            if (role?.mineShowNameOnLinks != null && signature != null) BusinessSignature(role, firstName, signature)
        }
    }
}

/** The `lines` block of roles and schools on Work (p2.6). */
internal const val WORKED_LEARNED = "worked_learned"

/**
 * A line someone wrote about the person (a review, contract v1.2): the words, then the writer by name and portrait
 * where they allow it (a tap opens their page), else by what they did, and when. The line itself opens what it is tied
 * to (a review's gig).
 */
@Composable
internal fun WrittenLine(
    line: ProfileLine,
    who: ProfileWho,
    open: (ProfilePageLink?) -> (() -> Unit)?,
) {
    val onLine = open(line.link)
    val onWriter = open(who.userId?.let { ProfilePageLink.Profile(it, who.username) })
    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .then(if (onLine != null) Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onLine) else Modifier)
                    .semantics(mergeDescendants = true) { },
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.width(16.dp).padding(top = 5.5.dp, start = 3.dp)) { InkGlyph(line.ink) }
            Column(Modifier.weight(1f)) {
                Text(text = line.text, style = if (line.ink == ProfileInk.Said) SourcesType.said else SourcesType.body)
                Text(text = inkHow(line.ink, line.how), style = SourcesType.caption, modifier = Modifier.padding(top = 2.dp))
            }
        }
        Row(
            modifier =
                Modifier
                    .padding(start = 26.dp)
                    .then(
                        if (onWriter != null) {
                            Modifier.heightIn(
                                min = 48.dp,
                            ).clickable(role = Role.Button, onClick = onWriter)
                        } else {
                            Modifier
                        },
                    )
                    .semantics(mergeDescendants = true) { },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (who.name != null || who.portraitUrl != null) {
                ProfileAvatar(name = who.name.orEmpty(), photoUrl = who.portraitUrl, seed = who.userId, size = 22.dp)
            }
            Text(text = listOfNotNull(who.name, who.did, line.whenText).joinToString(" · "), style = SourcesType.caption)
        }
    }
}

/** Says (board 1): the person's one line in their serif, large, with "Said · when". */
@Composable
private fun SaysContent(block: ProfileBlock.Says) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.semantics(mergeDescendants = true) { }) {
        block.title?.let { SourcesOverline(it) }
        Text(text = block.line.text, style = SourcesType.said.copy(fontSize = 20.sp, lineHeight = 27.sp, color = PantopusColors.appText))
        Text(text = inkHow(block.line.ink, block.line.how), style = SourcesType.caption)
    }
}

/** Known for (board 1, phase 3): what others wrote, each with who (or what they did) and when. */
@Composable
private fun KnownForContent(
    block: ProfileBlock.KnownFor,
    open: (ProfilePageLink?) -> (() -> Unit)?,
    actions: KnownForActions?,
) {
    BlockTitle(title = block.title, more = block.more, onMore = open(block.more?.link))
    block.lines.forEach { item -> KnownForLineView(item, onTakeBack = actions?.let { a -> { a.onTakeBack(item) } }, showTie = false) }
    block.write?.let { WriteLineRow(it, actions?.onWrite) }
}

/** Says and Known for in one card with a rule between them, as board 1 draws them. */
@Composable
internal fun SaysAndKnownForCard(
    says: ProfileBlock.Says,
    knownFor: ProfileBlock.KnownFor,
    actions: SourcesBlockActions,
) {
    val open: (ProfilePageLink?) -> (() -> Unit)? = { link -> link?.takeIf { actions.interactive }?.let { { actions.onOpenLink(it) } } }
    CardColumn {
        SaysContent(says)
        SourcesDivider()
        KnownForContent(knownFor, open, actions.knownFor?.takeIf { actions.interactive })
    }
}

/** "You and Maria" (board 1): today's in-common words (shared with web and iOS) in the board's rows. */
@Composable
private fun InCommonCard(
    block: ProfileBlock.InCommon,
    page: ProfilePage,
    actions: SourcesBlockActions,
) {
    val viewer = actions.viewerId ?: return
    val lines = inCommonLines(ProfileInCommon(block.body, page.header.userId, viewer), page.header.firstName)
    if (lines.isEmpty()) return
    Column(Modifier.sourcesCard()) {
        block.title?.let { SourcesOverline(it, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 2.dp)) }
        lines.forEachIndexed { index, line ->
            if (index > 0) SourcesDivider()
            val target = line.target?.takeIf { actions.interactive }
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .then(
                            if (target != null) {
                                Modifier.clickable(role = Role.Button) {
                                    actions.onOpenLink(
                                        when (target) {
                                            is app.pantopus.android.ui.screens.profile.InCommonTarget.Plan ->
                                                ProfilePageLink.Plan(
                                                    target.id,
                                                )
                                            is app.pantopus.android.ui.screens.profile.InCommonTarget.SupportTrain ->
                                                ProfilePageLink.SupportTrain(target.id)
                                        },
                                    )
                                }
                            } else {
                                Modifier
                            },
                        ).padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                when (line.kind) {
                    InCommonLine.Kind.Plans -> SourcesTile(PantopusIcon.Calendar, PantopusColors.personalBg, PantopusColors.personal)
                    InCommonLine.Kind.SupportTrains -> SourcesTile(PantopusIcon.Heart, PantopusColors.homeBg, PantopusColors.home)
                    InCommonLine.Kind.Connections ->
                        SourcesTile(
                            PantopusIcon.Users,
                            PantopusColors.appSurfaceSunken,
                            PantopusColors.appTextStrong,
                        )
                    InCommonLine.Kind.Skills -> SourcesTile(PantopusIcon.Hand, PantopusColors.businessBg, PantopusColors.business)
                }
                Column(Modifier.weight(1f)) {
                    Text(text = line.text, style = SourcesType.rowTitle.copy(fontWeight = FontWeight.Normal))
                    line.detail?.let { Text(text = it, style = SourcesType.caption) }
                }
                if (target != null) {
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronRight,
                        contentDescription = null,
                        size = 18.dp,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
        }
    }
}

private fun doorTile(key: String): Triple<PantopusIcon, Color, Color> =
    when (key) {
        "hire", "see_work" -> Triple(PantopusIcon.Hammer, PantopusColors.businessBg, PantopusColors.business)
        "ask" -> Triple(PantopusIcon.MessageCircle, PantopusColors.personalBg, PantopusColors.personal)
        "borrow" -> Triple(PantopusIcon.ArrowRightLeft, PantopusColors.homeBg, PantopusColors.home)
        "invite" -> Triple(PantopusIcon.Calendar, PantopusColors.personalBg, PantopusColors.personal)
        "send_card" -> Triple(PantopusIcon.Mail, PantopusColors.appSurfaceSunken, PantopusColors.appTextSecondary)
        else -> Triple(PantopusIcon.Mail, PantopusColors.appSurfaceSunken, PantopusColors.appTextStrong)
    }

/**
 * Doors (board 1, phase 3): the person's chosen ways in, then Leave your card. On the owner's own page
 * ([SourcesBlockActions.onEditDoors]) the rows only show what the doors say, with Change, or, with none yet, a way to
 * choose them.
 */
@Composable
private fun DoorsCard(
    block: ProfileBlock.Doors,
    actions: SourcesBlockActions,
    open: (ProfilePageLink?) -> (() -> Unit)?,
) {
    val onEdit = actions.onEditDoors?.takeIf { actions.interactive }
    val owner = actions.onEditDoors != null
    // A visitor's page with nothing to draw draws nothing; the owner's always offers their doors.
    val nothingToDraw = block.doors.isEmpty() && block.leaveCardText == null && block.signInNote == null
    if (nothingToDraw && !owner) return
    Column(Modifier.sourcesCard().testTag("profileSources.doors")) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(
                        start = 16.dp,
                        end = 8.dp,
                        top = if (onEdit != null && block.doors.isNotEmpty()) 2.dp else 14.dp,
                        bottom = 2.dp,
                    ),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            block.title?.let { SourcesOverline(it, modifier = Modifier.weight(1f)) } ?: Spacer(Modifier.weight(1f))
            if (onEdit != null && block.doors.isNotEmpty()) {
                Box(
                    modifier =
                        Modifier
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(role = Role.Button, onClick = onEdit)
                            .semantics { contentDescription = "Change your doors" }
                            .padding(horizontal = 8.dp)
                            .testTag("profileSources.doors.change"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("Change", style = SourcesType.link)
                }
            }
        }
        if (block.doors.isEmpty() && owner) {
            Column(
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    "Up to five ways people can reach you: hire you, ask you, borrow, invite you, or send you a card.",
                    style = SourcesType.body,
                )
                onEdit?.let {
                    GhostButton(
                        title = "Choose your doors",
                        onClick = it,
                        modifier = Modifier.fillMaxWidth().testTag("profileSources.doors.choose"),
                    )
                }
            }
        }
        block.doors.forEachIndexed { index, door ->
            if (index > 0) SourcesDivider()
            // The owner's own rows only show what their doors say; Change is in the title row.
            val onOpen = if (owner) null else open(door.link)
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier)
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                        .semantics(mergeDescendants = true) { }
                        .testTag("profileSources.door.${door.key}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                val (icon, bg, tint) = doorTile(door.key)
                SourcesTile(icon, bg, tint)
                Column(Modifier.weight(1f)) {
                    Text(text = door.text, style = SourcesType.rowTitle)
                    door.note?.let { Text(text = it, style = SourcesType.caption) }
                }
                if (onOpen != null) {
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronRight,
                        contentDescription = null,
                        size = 18.dp,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
        }
        // Leave your card (or the day this visitor left one), then the note for a visitor who isn't signed in.
        val leave = block.leaveCardText
        if (leave != null || block.signInNote != null) {
            if (block.doors.isNotEmpty()) SourcesDivider()
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val leftOn = profileDayText(block.leaveCardLeftAt)
                if (leave != null && leftOn != null) {
                    Box(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(PantopusColors.appSurfaceSunken)
                                .padding(horizontal = 12.dp, vertical = 10.dp)
                                .testTag("profileSources.doors.cardLeft"),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("You left a card on $leftOn", style = SourcesType.body.copy(color = PantopusColors.appTextSecondary))
                    }
                } else if (leave != null) {
                    GhostButton(
                        title = leave,
                        onClick = { actions.onLeaveCard?.invoke() },
                        isEnabled = actions.interactive && actions.onLeaveCard != null,
                        modifier = Modifier.fillMaxWidth().testTag("profileSources.doors.leaveCard"),
                    )
                    block.leaveCardNote?.let {
                        Text(
                            it,
                            style = SourcesType.caption,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
                block.signInNote?.let {
                    Text(
                        it,
                        style = SourcesType.caption,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

/**
 * The shelf (board 1, phase 3): up to five objects on a wooden plank, each with its caption in the person's words.
 * On the owner's own page ([onEdit]) an empty shelf asks for its first things, and a filled one has Change.
 */
@Composable
private fun ShelfCard(
    block: ProfileBlock.Shelf,
    onEdit: (() -> Unit)?,
) {
    if (block.objects.isEmpty()) {
        if (onEdit == null) return
        Column(
            modifier = Modifier.sourcesCard().padding(16.dp).testTag("profileSources.shelf.empty"),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            block.title?.let { SourcesOverline(it) }
            Text("Put up to five things on your shelf, each a picture and a few words.", style = SourcesType.body)
            GhostButton(
                title = "Add to your shelf",
                onClick = onEdit,
                modifier = Modifier.fillMaxWidth().testTag("profileSources.shelf.addFirst"),
            )
        }
        return
    }
    Column(
        modifier = Modifier.sourcesCard().padding(start = 12.dp, end = 12.dp, top = if (onEdit != null) 4.dp else 16.dp, bottom = 14.dp),
    ) {
        if (block.title != null || onEdit != null) {
            Row(Modifier.fillMaxWidth().padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                block.title?.let { SourcesOverline(it, modifier = Modifier.weight(1f)) } ?: Spacer(Modifier.weight(1f))
                if (onEdit != null) {
                    Box(
                        modifier =
                            Modifier
                                .heightIn(min = 48.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button, onClickLabel = null, onClick = onEdit)
                                .semantics { contentDescription = "Change your shelf" }
                                .padding(horizontal = 8.dp)
                                .testTag("profileSources.shelf.change"),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("Change", style = SourcesType.link)
                    }
                }
            }
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            // The captions stand 6 dp in from each side of the plank.
            val size = shelfCaptionSize(block.objects, maxWidth - 12.dp)
            if (size == null) ShelfRows(block.objects) else ShelfPlank(block.objects, size)
        }
        ShelfInk(block.objects)
    }
}

/** One object a row, its caption beside it. */
@Composable
private fun ShelfRows(objects: List<ShelfObject>) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        objects.forEach { obj ->
            Row(
                modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(
                    Modifier.size(64.dp).clip(RoundedCornerShape(10.dp)).background(PantopusColors.appSurfaceSunken),
                    contentAlignment = Alignment.Center,
                ) {
                    obj.pictureUrl?.let { url ->
                        SubcomposeAsyncImage(
                            model = url,
                            contentDescription = null,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                }
                Text(
                    text = obj.caption,
                    style = shelfCaption(obj.ink),
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

/** The objects standing on the plank, their captions under it. */
@Composable
private fun ShelfPlank(
    objects: List<ShelfObject>,
    captionSize: TextUnit,
) {
    Column(Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 6.dp, end = 6.dp, top = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            objects.forEach { obj ->
                Box(
                    Modifier.weight(1f).height(96.dp).semantics { contentDescription = obj.caption },
                    contentAlignment = Alignment.BottomCenter,
                ) {
                    obj.pictureUrl?.let { url ->
                        SubcomposeAsyncImage(
                            model = url,
                            contentDescription = null,
                            contentScale = ContentScale.Fit,
                            alignment = Alignment.BottomCenter,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                }
            }
        }
        Box(
            Modifier
                .fillMaxWidth()
                .height(9.dp)
                .clip(RoundedCornerShape(3.dp))
                .background(PantopusColors.profileShelfPlank)
                .clearAndSetSemantics { },
        ) {
            Box(Modifier.fillMaxWidth().height(3.dp).background(PantopusColors.profileShelfEdge))
        }
        ShelfCaptions(objects, captionSize)
    }
}

/**
 * One size for the whole shelf, small enough that its longest word stays in one piece, from 12 down to 10 on the screen.
 * Null when that isn't small enough, in a narrow place or larger text: then each object has a row of its own.
 */
@Composable
private fun shelfCaptionSize(
    objects: List<ShelfObject>,
    width: Dp,
): TextUnit? {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    return remember(objects, width, density) {
        val longest =
            objects.maxOf { obj ->
                obj.caption.split(' ').maxOf { measurer.measure(it, shelfCaption(obj.ink), softWrap = false).size.width }
            }
        val place = with(density) { ((width - 4.dp * (objects.size - 1)) / objects.size).toPx() } - 1f
        val size = (12f * place / longest.coerceAtLeast(1)).coerceAtMost(12f)
        if (density.fontScale >= 1.3f || size * density.fontScale.coerceAtLeast(1f) < 10f) null else size.sp
    }
}

/** The captions under the plank, each in its object's place. */
@Composable
private fun ShelfCaptions(
    objects: List<ShelfObject>,
    size: TextUnit,
) {
    val oneInk = objects.map { it.ink }.distinct().size == 1
    Row(
        Modifier.fillMaxWidth().padding(start = 6.dp, end = 6.dp, top = 10.dp).clearAndSetSemantics { },
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        objects.forEach { obj ->
            // The person's caption in their ink's type; the ink's word is written once below when every caption
            // has the same ink, else under each caption (never told by style alone, rules 4.1, 16).
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(text = obj.caption, style = shelfCaption(obj.ink).copy(fontSize = size), textAlign = TextAlign.Center)
                if (!oneInk) Text(obj.ink.word, style = SourcesType.caption.copy(fontSize = 11.sp, lineHeight = 16.sp))
            }
        }
    }
}

/** A shelf caption: 12 sp, in the person's serif when it is Said. */
private fun shelfCaption(ink: ProfileInk) =
    (if (ink == ProfileInk.Said) SourcesType.said else SourcesType.body).copy(
        fontSize = 12.sp,
        lineHeight = 15.sp,
        color = PantopusColors.appTextStrong,
        hyphens = Hyphens.Auto,
    )

/** "Said", written once under the shelf when every caption has the same ink (as on the web). */
@Composable
private fun ShelfInk(objects: List<ShelfObject>) {
    val ink = objects.map { it.ink }.distinct().singleOrNull() ?: return
    Row(
        modifier = Modifier.padding(start = 8.dp, top = 10.dp).semantics(mergeDescendants = true) { },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        InkGlyph(ink)
        Text(ink.word, style = SourcesType.caption)
    }
}

/** Get to know (board 1): each question (the app's catalog words) and the answer in the person's serif. */
@Composable
private fun PromptsCard(block: ProfileBlock.Prompts) {
    val hows = block.prompts.map { inkHow(it.line.ink, it.line.how) }
    val oneHow = hows.distinct().singleOrNull()
    CardColumn {
        block.title?.let { SourcesOverline(it) }
        block.prompts.forEachIndexed { index, prompt ->
            val question = ProfilePrompt.of(prompt.key)?.text?.removeSuffix("…") ?: return@forEachIndexed
            Column(Modifier.semantics(mergeDescendants = true) { }) {
                Text(text = question, style = SourcesType.caption)
                Text(text = prompt.answer, style = SourcesType.said)
                if (oneHow == null) Text(text = hows[index], style = SourcesType.caption, modifier = Modifier.padding(top = 2.dp))
            }
        }
        oneHow?.let { Text(text = it, style = SourcesType.caption) }
    }
}

/** Plain rows that open the person's Moments and posts (board 1). */
@Composable
private fun RowsCard(
    block: ProfileBlock.Rows,
    open: (ProfilePageLink?) -> (() -> Unit)?,
) {
    Column(Modifier.sourcesCard()) {
        block.title?.let { SourcesOverline(it, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 2.dp)) }
        block.rows.forEachIndexed { index, row ->
            if (index > 0) SourcesDivider()
            val onOpen = open(row.link)
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier)
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                        .testTag("profileSources.row.${row.key}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(text = row.title, style = SourcesType.rowTitle)
                    row.detail?.let { Text(text = it, style = SourcesType.caption) }
                }
                if (onOpen != null) {
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronRight,
                        contentDescription = null,
                        size = 18.dp,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
        }
    }
}

/** "Maria shows more to her connections" (board 2): inside the app only, with Ask to connect. */
@Composable
private fun MoreCloserCard(
    block: ProfileBlock.MoreCloser,
    actions: SourcesBlockActions,
) {
    Row(
        modifier = Modifier.sourcesCard().padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SourcesTile(PantopusIcon.Users, PantopusColors.appSurfaceSunken, PantopusColors.appTextStrong)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            block.title?.let { Text(text = it, style = SourcesType.rowTitle, modifier = Modifier.semantics { heading() }) }
            Text(text = block.text, style = SourcesType.secondary)
            val connect = actions.onConnect?.takeIf { block.connect && actions.interactive }
            if (connect != null) {
                Box(
                    modifier =
                        Modifier
                            .padding(top = 8.dp)
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(PantopusColors.appSurfaceSunken)
                            .clickable(role = Role.Button, onClick = connect)
                            .padding(horizontal = 16.dp)
                            .testTag("profileSources.askToConnect"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "Ask to connect",
                        style = SourcesType.secondary.copy(fontWeight = FontWeight.SemiBold, color = PantopusColors.appText),
                    )
                }
            }
        }
    }
}

/** The Record chart (board 12): the full rings, the key in words, and the server's note. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RecordChartCard(
    block: ProfileBlock.RecordChart,
    firstName: String,
    actions: SourcesBlockActions,
    month: RecordMonth?,
) {
    val lanes = ProfileLane.entries.filter { it in block.lanes }
    val laneWords = lanes.joinToString(", ") { it.label.lowercase() }
    val description =
        "$firstName's rings in full. Each ring is a year, from ${block.rings.from} at the centre to ${block.rings.now.year} outside, " +
            "January at the top. Lines for $laneWords. Thick lines are seen, thin lines are signed, dotted lines are said."
    val onOpenMonth = actions.onOpenMonth?.takeIf { actions.interactive }
    Column(
        modifier =
            Modifier.sourcesCard().padding(
                start = 12.dp,
                end = 12.dp,
                top = 16.dp,
                bottom = 16.dp,
            ),
    ) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(block.title.orEmpty(), style = SourcesType.title, modifier = Modifier.weight(1f).semantics { heading() })
            block.subtitle?.let { Text(it, style = SourcesType.caption) }
        }
        ProfileRecordChart(
            rings = block.rings,
            lanes = block.lanes,
            contentDescription = description,
            modifier = Modifier.padding(top = 6.dp),
            selected = month,
            onOpenMonth =
                onOpenMonth?.let { openMonth ->
                    { picked: RecordMonth -> if (block.rings.hasShownMonth(picked, block.lanes)) openMonth(picked) }
                },
            latestMonth =
                RecordMonth(block.rings.now.year, block.rings.now.monthValue - 1).let { now ->
                    now.takeIf { block.rings.hasShownMonth(it, block.lanes) } ?: block.rings.adjacentShownMonth(now, block.lanes, -1)
                },
        )
        Column(Modifier.padding(start = 4.dp, end = 4.dp, top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                ProfileInk.entries.forEach { ink -> InkKey(ink) }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                lanes.forEach { lane ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(lane.color))
                        Text(lane.label, style = SourcesType.caption)
                    }
                }
            }
            block.note?.let { Text(it, style = SourcesType.caption) }
        }
    }
}

/** Whether [month] has anything in a lane this viewer may see (only then does a tap open it; contract §3.7). */
internal fun ProfileRings.hasShownMonth(
    month: RecordMonth,
    lanes: Set<ProfileLane>,
): Boolean {
    val index = years.indexOf(month.year)
    if (index < 0) return false
    return lanes.any { lane -> lane(lane)[index].getOrNull(month.month) != null }
}

/** One ink's stroke sample and its word, for the chart's key. */
@Composable
private fun InkKey(ink: ProfileInk) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Canvas(Modifier.width(18.dp).height(8.dp).clearAndSetSemantics { }) {
            val y = size.height / 2
            when (ink) {
                ProfileInk.Seen -> drawLine(PantopusColors.appText, Offset(0f, y), Offset(size.width, y), strokeWidth = 5.dp.toPx())
                ProfileInk.Signed -> drawLine(PantopusColors.appText, Offset(0f, y), Offset(size.width, y), strokeWidth = 1.5.dp.toPx())
                ProfileInk.Said ->
                    drawLine(
                        PantopusColors.appTextMuted,
                        Offset(0f, y),
                        Offset(size.width, y),
                        strokeWidth = 2.dp.toPx(),
                        pathEffect = PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 3.dp.toPx())),
                    )
            }
        }
        Text(ink.word, style = SourcesType.caption)
    }
}

/** Can do (board 7): each skill with its count of pieces and a meter of their inks; a skill with none is a Said line. */
@Composable
private fun CanDoCard(block: ProfileBlock.CanDo) {
    val most = block.skills.maxOfOrNull { it.pieces }?.coerceAtLeast(1) ?: 1
    Column(Modifier.sourcesCard().padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 6.dp)) {
        BlockTitle(title = block.title, trailing = block.subtitle)
        Spacer(Modifier.height(6.dp))
        block.skills.forEachIndexed { index, skill ->
            if (index > 0) SourcesDivider()
            Column(
                modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp).semantics(mergeDescendants = true) { },
                verticalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                if (skill.pieces > 0) {
                    // The count beside the name, and the mix written out under the meter ("1 Seen · 1 Said"), as on the
                    // web: a meter part solid, part dotted never tells its mix by line style alone.
                    SkillNameAndInk(
                        name = skill.name,
                        how = skill.line.how ?: if (skill.pieces == 1) "1 piece" else "${skill.pieces} pieces",
                        style = SourcesType.title,
                    )
                    Box(Modifier.fillMaxWidth(skill.pieces.toFloat() / most)) {
                        InkMeter(ProfileSummary(years = 0, seenMonths = skill.seen, signedMonths = skill.signed, saidMonths = skill.said))
                    }
                    Text(inkCounts(skill), style = SourcesType.caption)
                } else {
                    SkillNameAndInk(
                        name = skill.name,
                        how = inkHow(skill.line.ink, skill.line.how),
                        style = if (skill.line.ink == ProfileInk.Said) SourcesType.said else SourcesType.title,
                    )
                }
            }
        }
    }
}

/** "4 Seen · 3 Signed · 2 Said": a meter's inks in words, every ink that counts (the web's words). */
private fun inkCounts(skill: CanDoSkill): String =
    listOf(skill.seen to ProfileInk.Seen, skill.signed to ProfileInk.Signed, skill.said to ProfileInk.Said)
        .filter { (n, _) -> n > 0 }
        .joinToString(" · ") { (n, ink) -> "$n ${ink.word}" }

/**
 * A skill's name and its ink note at the two ends of the line ("1 piece" on the right, the web's justify-between); the
 * note goes under the name when both don't fit, and always at the largest text.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SkillNameAndInk(
    name: String,
    how: String,
    style: androidx.compose.ui.text.TextStyle,
) {
    if (profileLargeText()) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(name, style = style)
            Text(how, style = SourcesType.caption)
        }
    } else {
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            // The name keeps 12 dp from the note (the web's gap-x-3): SpaceBetween alone has no least gap.
            Text(name, style = style, modifier = Modifier.alignByBaseline().padding(end = 12.dp))
            Text(how, style = SourcesType.caption, modifier = Modifier.alignByBaseline())
        }
    }
}

internal fun pieceKindWord(kind: String?): String? =
    when (kind) {
        "did" -> "Did"
        "built" -> "Built"
        "owns" -> "Owns"
        else -> null
    }

internal fun pieceMedia(piece: WorkPiece): String? =
    listOfNotNull(
        piece.photos.takeIf { it > 0 }?.let { if (it == 1) "1 photo" else "$it photos" },
        piece.videos.takeIf { it > 0 }?.let { if (it == 1) "1 video" else "$it videos" },
        piece.documents.takeIf { it > 0 }?.let { if (it == 1) "1 document" else "$it documents" },
        piece.links.takeIf { it > 0 }?.let { if (it == 1) "1 link" else "$it links" },
    ).takeIf { it.isNotEmpty() }?.joinToString(" · ")

/** A piece's picture with its kind and year in a tag, and what it holds on the right (board 7). */
@Composable
private fun PieceCover(
    piece: WorkPiece,
    height: androidx.compose.ui.unit.Dp,
    withMedia: Boolean,
    onCoverFailed: (() -> Unit)? = null,
) {
    Box(
        modifier = Modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(16.dp)).background(PantopusColors.businessBg),
    ) {
        PieceImage(piece.coverUrl, iconSize = 32.dp, onFailed = onCoverFailed)
        pieceTag(piece).takeIf { it.isNotEmpty() }?.let { tag ->
            PictureTag(tag, Modifier.align(Alignment.BottomStart))
        }
        if (withMedia) pieceMedia(piece)?.let { PictureTag(it, Modifier.align(Alignment.BottomEnd)) }
    }
}

/**
 * Board 7: a piece's tag, on its picture or, with none, over its title: the owner's Draft and Hidden first, then the
 * kind and the year ("Draft · Built · 2026"), as the web's `PieceCard`.
 */
private fun pieceTag(piece: WorkPiece): String =
    (pieceFlags(piece) + listOfNotNull(pieceKindWord(piece.kind), piece.year?.toString() ?: piece.whenText)).joinToString(" · ")

/** The owner's own flags on a piece only they see (P2.1, the web's `ownerFlags`): the server sends them to the owner only. */
internal fun pieceFlags(piece: WorkPiece): List<String> = listOfNotNull("Draft".takeIf { piece.draft }, "Hidden".takeIf { piece.hidden })

/** "With Maria Kovács" for a piece signed on someone else's work, unless how Pantopus knows already names them. */
internal fun withWords(piece: WorkPiece): String? {
    val name = piece.withName?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    return if (piece.line.how.orEmpty().contains(name)) null else "With $name"
}

/** A piece's picture; with none (or one that doesn't load), the work tile's hammer on its violet tint. */
@Composable
internal fun PieceImage(
    url: String?,
    iconSize: androidx.compose.ui.unit.Dp,
    /** The picture didn't load (the pinned card then drops its picture box, as the web does). */
    onFailed: (() -> Unit)? = null,
) {
    val placeholder: @Composable () -> Unit = {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            PantopusIconImage(icon = PantopusIcon.Hammer, contentDescription = null, size = iconSize, tint = PantopusColors.business)
        }
    }
    if (url == null) {
        placeholder()
    } else {
        SubcomposeAsyncImage(
            model = url,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
            loading = { placeholder() },
            error = { placeholder() },
            onError = onFailed?.let { failed -> { failed() } },
        )
    }
}

@Composable
internal fun PictureTag(
    text: String,
    modifier: Modifier,
) {
    Box(
        modifier =
            modifier
                .padding(8.dp)
                .clip(RoundedCornerShape(50))
                .background(PantopusColors.appText)
                .padding(horizontal = 8.dp, vertical = 4.dp),
    ) {
        Text(
            text,
            style = SourcesType.caption.copy(fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextInverse),
        )
    }
}

/** "With … · Seen · how" under a pinned piece, with its glyph (the web's `PieceCard`). */
@Composable
private fun PieceInk(piece: WorkPiece) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        InkGlyph(piece.line.ink)
        Text(listOfNotNull(withWords(piece), inkHow(piece.line.ink, piece.line.how)).joinToString(" · "), style = SourcesType.caption)
    }
}

/** Pinned pieces (board 7): the first large, the next two side by side. */
@Composable
private fun PinnedPieces(
    block: ProfileBlock.Pieces,
    open: (ProfilePageLink?) -> (() -> Unit)?,
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.padding(horizontal = 4.dp)) { BlockTitle(title = block.title, trailing = block.subtitle) }
        val first = block.pieces.first()
        PieceTile(first, 238.dp, large = true, open = open)
        block.pieces.drop(1).chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                pair.forEach { piece -> Box(Modifier.weight(1f)) { PieceTile(piece, 130.dp, large = false, open = open) } }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

/**
 * A pinned piece (board 7): its picture with the kind and year on it, the title and the ink. With no picture, or one
 * that doesn't load, there is no picture box: the kind and year ("Built · 2025") sit over the title, as the web's
 * PieceCard draws it.
 */
@Composable
private fun PieceTile(
    piece: WorkPiece,
    height: androidx.compose.ui.unit.Dp,
    large: Boolean,
    open: (ProfilePageLink?) -> (() -> Unit)?,
) {
    val onOpen = open(piece.line.link ?: ProfilePageLink.Piece(piece.id))
    var coverFailed by remember(piece.coverUrl) { mutableStateOf(false) }
    val hasCover = piece.coverUrl != null && !coverFailed
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier)
                .semantics(mergeDescendants = true) { }
                .testTag("profileSources.piece.${piece.id}"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (hasCover) PieceCover(piece, height, withMedia = large, onCoverFailed = { coverFailed = true })
        Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (!hasCover) {
                pieceTag(piece).takeIf { it.isNotEmpty() }?.let { tag ->
                    Text(tag, style = SourcesType.caption.copy(fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary))
                }
            }
            Text(piece.title, style = if (large) SourcesType.title.copy(fontSize = 17.sp, lineHeight = 23.sp) else SourcesType.rowTitle)
            PieceInk(piece)
        }
    }
}

/** All pieces (board 7): rows with a small picture, the title, kind and when, and the ink. */
@Composable
private fun PieceList(
    block: ProfileBlock.Pieces,
    open: (ProfilePageLink?) -> (() -> Unit)?,
) {
    Column(
        Modifier.sourcesCard().padding(start = 12.dp, end = 12.dp, top = 16.dp, bottom = 6.dp),
    ) {
        Box(Modifier.padding(horizontal = 4.dp)) { BlockTitle(title = block.title, trailing = block.subtitle) }
        block.pieces.forEachIndexed { index, piece ->
            if (index > 0) SourcesDivider()
            PieceRow(piece, whenWord = piece.whenText, open = open)
        }
        block.more?.let { more ->
            val onMore = open(more.link)
            Box(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .then(if (onMore != null) Modifier.clickable(role = Role.Button, onClick = onMore) else Modifier),
                contentAlignment = Alignment.Center,
            ) { Text(more.text, style = SourcesType.link) }
        }
    }
}

/** Owns (board 7): a business, credentials and tools, each with its badge and ink. */
@Composable
private fun OwnsCard(
    block: ProfileBlock.Owns,
    open: (ProfilePageLink?) -> (() -> Unit)?,
) {
    Column(Modifier.sourcesCard()) {
        block.title?.let { SourcesOverline(it, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 2.dp)) }
        block.lines.forEachIndexed { index, owned ->
            if (index > 0) SourcesDivider()
            val onOpen = open(owned.line.link)
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier)
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                        .semantics(mergeDescendants = true) { },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(
                    modifier =
                        Modifier.size(
                            36.dp,
                        ).clip(RoundedCornerShape(9.dp)).background(PantopusColors.businessBg).clearAndSetSemantics { },
                    contentAlignment = Alignment.Center,
                ) {
                    when {
                        owned.pictureUrl != null ->
                            SubcomposeAsyncImage(
                                model = owned.pictureUrl,
                                contentDescription = null,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize(),
                            )
                        owned.initials != null ->
                            Text(
                                owned.initials,
                                style =
                                    SourcesType.caption.copy(
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = PantopusColors.magic,
                                    ),
                            )
                        else ->
                            PantopusIconImage(
                                icon = PantopusIcon.BadgeCheck,
                                contentDescription = null,
                                size = 18.dp,
                                tint = PantopusColors.magic,
                            )
                    }
                }
                Column(Modifier.weight(1f)) {
                    Text(owned.line.text, style = if (owned.line.ink == ProfileInk.Said) SourcesType.said else SourcesType.rowTitle)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        InkGlyph(owned.line.ink)
                        Text(inkHow(owned.line.ink, owned.line.how), style = SourcesType.caption)
                    }
                }
                if (onOpen != null) {
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronRight,
                        contentDescription = null,
                        size = 18.dp,
                        tint = PantopusColors.appTextMuted,
                    )
                }
            }
        }
    }
}
