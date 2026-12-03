@file:Suppress("MagicNumber", "TooManyFunctions", "LongMethod")

package app.pantopus.android.ui.screens.place.today.magazine.reader

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.aroundyou.StoryActionItemDto
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.aroundyou.StorySourceDto
import app.pantopus.android.data.api.models.posts.PostReactionSummary
import app.pantopus.android.ui.screens.place.today.magazine.StoryPhase
import app.pantopus.android.ui.screens.place.today.magazine.StoryReaderStory
import app.pantopus.android.ui.screens.place.today.magazine.StoryReaderViewModel
import app.pantopus.android.ui.screens.place.today.magazine.StoryReply
import app.pantopus.android.ui.screens.place.today.magazine.StoryThread
import app.pantopus.android.ui.screens.place.today.magazine.TOPIC_CRIME
import app.pantopus.android.ui.screens.place.today.magazine.agoLabel
import app.pantopus.android.ui.screens.place.today.magazine.clockLabel
import app.pantopus.android.ui.screens.place.today.magazine.topicWords
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

/*
 * One story in the Story Reader (`CONTRACT.md` §4): its hero, topic and times, serif headline, dek and rights line,
 * then the brief (or the box while it is written, or the note when it couldn't be), its sources, Locals talking and the
 * way to the stories either side. One scrolling column, so a citation can scroll to its source's card.
 */

/** A story either side of this one: its id and, when known, its headline. */
internal data class ReaderLink(
    val id: String,
    val headline: String?,
)

/** The stories before and after a page's. */
internal data class ReaderSiblings(
    val prev: ReaderLink? = null,
    val next: ReaderLink? = null,
)

/** The server's Prev and Next for a story opened from a link (no list to follow). */
internal fun StoryReaderStory.linkedSiblings(): ReaderSiblings =
    ReaderSiblings(
        prev = detail?.prevStory?.let { ReaderLink(it.id, it.headline.ifBlank { null }) },
        next = detail?.nextStory?.let { ReaderLink(it.id, it.headline.ifBlank { null }) },
    )

/** The page's blocks, one LazyColumn item each (so a citation can scroll to its source). */
private sealed interface Block {
    val key: String

    /** Space above the block. */
    val gap: Dp

    data object Skeleton : Block {
        override val key = "skeleton"
        override val gap = 0.dp
    }

    data object Hero : Block {
        override val key = "hero"
        override val gap = 0.dp
    }

    data object Meta : Block {
        override val key = "meta"
        override val gap = 16.dp
    }

    data object Headline : Block {
        override val key = "headline"
        override val gap = 10.dp
    }

    data object Dek : Block {
        override val key = "dek"
        override val gap = 12.dp
    }

    data object Rights : Block {
        override val key = "rights"
        override val gap = 16.dp
    }

    data object Pending : Block {
        override val key = "pending"
        override val gap = 20.dp
    }

    data class Note(
        val phase: StoryPhase,
    ) : Block {
        override val key = "note_$phase"
        override val gap = 20.dp
    }

    data object InFifteen : Block {
        override val key = "in15"
        override val gap = 20.dp
    }

    data object KeyFacts : Block {
        override val key = "keyFacts"
        override val gap = 14.dp
    }

    data object Timeline : Block {
        override val key = "timeline"
        override val gap = 14.dp
    }

    data class Section(
        val index: Int,
    ) : Block {
        override val key = "section_$index"
        override val gap = 18.dp
    }

    data class Action(
        val item: StoryActionItemDto,
    ) : Block {
        override val key = "action"
        override val gap = 22.dp
    }

    data class SourcesHeading(
        val count: Int,
    ) : Block {
        override val key = "sourcesHeading"
        override val gap = 30.dp
    }

    data class Source(
        val source: StorySourceDto,
    ) : Block {
        override val key = "source_${source.id}"
        override val gap = 10.dp
    }

    data object LocalsHead : Block {
        override val key = "localsHead"
        override val gap = 32.dp
    }

    data object Thread : Block {
        override val key = "thread"
        override val gap = 14.dp
    }

    data object Composer : Block {
        override val key = "composer"
        override val gap = 14.dp
    }

    data object Footer : Block {
        override val key = "footer"
        override val gap = 32.dp
    }
}

@Suppress("CyclomaticComplexMethod")
private fun blocksFor(
    state: StoryReaderStory,
    postId: String?,
): List<Block> {
    val story = state.story
    if (story == null) {
        return when (state.phase) {
            StoryPhase.NotFound, StoryPhase.Error -> listOf(Block.Note(state.phase))
            else -> listOf(Block.Skeleton)
        }
    }
    val detail = state.detail
    val brief = detail?.brief
    val out = mutableListOf<Block>(Block.Hero, Block.Meta, Block.Headline)
    if (!story.dek.isNullOrBlank()) out += Block.Dek
    out += Block.Rights
    when (state.phase) {
        StoryPhase.Loading, StoryPhase.Pending -> out += Block.Pending
        StoryPhase.BriefFailed, StoryPhase.NotFound, StoryPhase.Error -> out += Block.Note(state.phase)
        StoryPhase.Ready -> {
            if (brief?.in15Seconds.orEmpty().any { it.isNotBlank() }) out += Block.InFifteen
            if (brief?.keyFacts.orEmpty().isNotEmpty()) out += Block.KeyFacts
        }
    }
    if (detail != null && detail.timeline.size >= 2) out += Block.Timeline
    if (state.phase == StoryPhase.Ready) {
        brief?.sections?.forEachIndexed { index, section ->
            if (section.paragraphs.any { it.isNotBlank() } || !section.heading.isNullOrBlank()) out += Block.Section(index)
        }
    }
    (brief?.actionItem ?: story.actionItem)?.takeIf { it.title.isNotBlank() }?.let { out += Block.Action(it) }
    val sources = detail?.sources.orEmpty().sortedBy { it.citationIndex }
    if (sources.isNotEmpty()) {
        out += Block.SourcesHeading(sources.size)
        sources.forEach { out += Block.Source(it) }
    }
    if (postId != null) {
        out += Block.LocalsHead
        out += Block.Thread
        out += Block.Composer
    }
    out += Block.Footer
    return out
}

/** What a page does when tapped: the hooks into the view model and the host. */
@Stable
internal class ReaderPageActions(
    val viewModel: StoryReaderViewModel,
    val onGo: (String) -> Unit,
    val onQuotePost: (String) -> Unit,
    val onBack: (() -> Unit)?,
)

/**
 * The story [storyKey] names, read through [viewModel]. [siblings] gives its Prev and Next (the list's, or the
 * server's for a story from a link); [onGo] moves to one.
 */
@Composable
internal fun StoryReaderPage(
    storyKey: String,
    viewModel: StoryReaderViewModel,
    siblings: (StoryReaderStory) -> ReaderSiblings,
    onGo: (String) -> Unit,
    onQuotePost: (String) -> Unit,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val state by remember(storyKey) { viewModel.story(storyKey) }.collectAsStateWithLifecycle()
    val story = state.story
    val postId = story?.postId ?: story?.post?.id
    val thread = postId?.let { id -> remember(id) { viewModel.thread(id) }.collectAsStateWithLifecycle().value }
    LaunchedEffect(postId) { postId?.let { viewModel.loadThread(it) } }
    val listState = rememberLazyListState()
    val blocks = remember(state, postId) { blocksFor(state, postId) }
    val actions = remember(viewModel, onGo, onQuotePost, onBack) { ReaderPageActions(viewModel, onGo, onQuotePost, onBack) }
    var flash by remember { mutableStateOf<SourceFlash?>(null) }
    var flashes by remember { mutableIntStateOf(0) }
    var reporting by remember { mutableStateOf<StoryReply?>(null) }
    var deleting by remember { mutableStateOf<StoryReply?>(null) }
    val scope = rememberCoroutineScope()
    val onCite: (Int) -> Unit = { citation ->
        val index = blocks.indexOfFirst { it is Block.Source && it.source.citationIndex == citation }
        if (index >= 0) {
            scope.launch {
                // The source's own gap above it keeps the card clear of the chrome.
                listState.animateScrollToItem(index)
                flashes += 1
                flash = SourceFlash(citation, flashes)
            }
        }
    }
    val colors = paper
    BoxWithConstraints(modifier = modifier.fillMaxSize().background(colors.bg)) {
        val wide = maxWidth >= 600.dp
        PageColumn(
            state = state,
            blocks = blocks,
            thread = thread,
            postId = postId,
            listState = listState,
            wide = wide,
            near = siblings(state),
            flash = flash,
            onCite = onCite,
            actions = actions,
            onReport = { reporting = it },
            onDelete = { deleting = it },
        )
    }
    if (postId != null) {
        reporting?.let { reply ->
            ReportReplyDialog(
                reply = reply,
                onReport = { reason ->
                    reporting = null
                    viewModel.reportReply(postId, reply, reason)
                },
                onDismiss = { reporting = null },
            )
        }
        deleting?.let { reply ->
            DeleteReplyDialog(
                onDelete = {
                    deleting = null
                    viewModel.deleteReply(postId, reply)
                },
                onDismiss = { deleting = null },
            )
        }
    }
}

@Composable
@Suppress("LongParameterList")
private fun PageColumn(
    state: StoryReaderStory,
    blocks: List<Block>,
    thread: StoryThread?,
    postId: String?,
    listState: LazyListState,
    wide: Boolean,
    near: ReaderSiblings,
    flash: SourceFlash?,
    onCite: (Int) -> Unit,
    actions: ReaderPageActions,
    onReport: (StoryReply) -> Unit,
    onDelete: (StoryReply) -> Unit,
) {
    val nowMs = rememberReaderMinute()
    val outlets = remember(state.detail) { state.detail?.sources.orEmpty().associate { it.citationIndex to it.outletName } }
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize().testTag("storyReader.page"),
        contentPadding = PaddingValues(top = Spacing.s4, bottom = Spacing.s12),
    ) {
        items(blocks, key = { it.key }, contentType = { it::class.simpleName }) { block ->
            ReaderColumn(modifier = Modifier.padding(top = block.gap)) {
                BlockView(
                    block = block,
                    state = state,
                    thread = thread,
                    postId = postId,
                    wide = wide,
                    nowMs = nowMs,
                    near = near,
                    flash = flash,
                    outlets = outlets,
                    onCite = onCite,
                    actions = actions,
                    onReport = onReport,
                    onDelete = onDelete,
                )
            }
        }
    }
}

@Composable
@Suppress("LongParameterList", "CyclomaticComplexMethod", "LongMethod")
private fun BlockView(
    block: Block,
    state: StoryReaderStory,
    thread: StoryThread?,
    postId: String?,
    wide: Boolean,
    nowMs: Long,
    near: ReaderSiblings,
    flash: SourceFlash?,
    outlets: Map<Int, String>,
    onCite: (Int) -> Unit,
    actions: ReaderPageActions,
    onReport: (StoryReply) -> Unit,
    onDelete: (StoryReply) -> Unit,
) {
    val viewModel = actions.viewModel
    val story = state.story
    val brief = state.detail?.brief
    when (block) {
        Block.Skeleton -> ReaderSkeleton()
        Block.Hero ->
            story?.let {
                StoryHero(story = it, hero = mergedHero(state.detail?.story?.hero, state.card?.hero), wide = wide)
            }
        Block.Meta -> story?.let { StoryMeta(it, brief?.readMinutes, nowMs) }
        Block.Headline -> story?.let { StoryHeadline(it) }
        Block.Dek -> story?.dek?.let { StoryDek(it) }
        Block.Rights -> story?.let { RightsLine(it, viewModel) }
        Block.Pending ->
            if (state.phase == StoryPhase.Loading) {
                ReaderLoadingLines(listOf(0.94f, 0.88f, 0.92f, 0.7f))
            } else {
                PendingBriefBox(
                    sourceCount = story?.sourceCount ?: 0,
                    slow = state.slow,
                    onRetry = { viewModel.load(state.key, force = true) },
                )
            }
        is Block.Note ->
            PhaseNote(
                phase = block.phase,
                hasStory = story != null,
                onRetry = { viewModel.load(state.key, force = true) },
                onBack = actions.onBack,
            )
        Block.InFifteen -> InFifteenSeconds(lines = brief?.in15Seconds.orEmpty(), outlets = outlets, onCite = onCite)
        Block.KeyFacts -> KeyFactsGrid(facts = brief?.keyFacts.orEmpty(), columns = if (wide) 4 else 2)
        Block.Timeline ->
            LivingTimeline(
                storyId = story?.id ?: state.key,
                entries = state.detail?.timeline.orEmpty(),
                nowMs = nowMs,
                outlets = outlets,
                onCite = onCite,
            )
        is Block.Section -> brief?.sections?.getOrNull(block.index)?.let { BriefSection(section = it, outlets = outlets, onCite = onCite) }
        is Block.Action -> ActionCard(item = block.item, onNoCalendar = { viewModel.say("No calendar app on this phone.") })
        is Block.SourcesHeading -> SourcesHeading(count = block.count)
        is Block.Source ->
            SourceCard(
                source = block.source,
                nowMs = nowMs,
                flash = flash,
                onFeedback = { reason -> viewModel.sourceFeedback(block.source, reason) },
            )
        Block.LocalsHead -> if (postId != null && story != null) LocalsHead(story, postId, thread, actions)
        Block.Thread ->
            if (postId != null && thread != null) {
                LocalsThread(
                    thread = thread,
                    nowMs = nowMs,
                    onReplyTo = { viewModel.replyTo(postId, it) },
                    onDelete = onDelete,
                    onReport = onReport,
                    onRetry = { viewModel.loadThread(postId, force = true) },
                )
            }
        Block.Composer ->
            if (postId != null && thread != null) {
                LocalsComposer(
                    thread = thread,
                    onDraft = { viewModel.setDraft(postId, it) },
                    onSend = { viewModel.sendReply(postId) },
                    onCancelReplyTo = { viewModel.replyTo(postId, null) },
                )
            }
        Block.Footer -> ReaderFooter(near = near, onGo = actions.onGo)
    }
}

/** The head of Locals talking, with the post's live counts from the card controller. */
@Composable
private fun LocalsHead(
    story: StoryCardDto,
    postId: String,
    thread: StoryThread?,
    actions: ReaderPageActions,
) {
    val viewModel = actions.viewModel
    val cards by viewModel.cards.cards.collectAsStateWithLifecycle()
    val card = cards.firstOrNull { it.id == postId }
    val summary = card?.reaction?.summary ?: story.post?.reactionSummary ?: PostReactionSummary()
    val replies = if (thread?.loaded == true) thread.replies.size else card?.commentCount ?: story.post?.commentCount ?: 0
    LocalsTalkingHead(
        count = replies,
        sensitive = story.isSensitive,
        reposted = card?.actions?.isReposted ?: story.post?.userHasReposted ?: false,
        reactions = reactionChoices(story.reactionPalette, summary, sensitive = story.isSensitive),
        onRepost = { viewModel.cards.toggleRepost(postId) },
        onQuote = {
            viewModel.cards.prepareQuote(postId)
            actions.onQuotePost(postId)
        },
        onReact = { emoji -> viewModel.cards.chooseReaction(postId, emoji) },
    )
}

/** Topic pill, read time, and "Published 8:15 AM · Updated 18m ago". */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StoryMeta(
    story: StoryCardDto,
    briefMinutes: Int?,
    nowMs: Long,
) {
    val colors = paper
    // Amber for a sensitive story and for Crime & safety, as the magazine's rows draw it (`topicColor`).
    val sensitiveTone = story.isSensitive || story.topic == TOPIC_CRIME
    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            Text(
                text = story.topicWords,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (sensitiveTone) colors.amber else colors.primary,
                modifier =
                    Modifier
                        .align(Alignment.CenterVertically)
                        .clip(RoundedCornerShape(Radii.sm))
                        .background(if (sensitiveTone) colors.amberTint else colors.primaryTint)
                        .padding(horizontal = Spacing.s2, vertical = 3.dp)
                        .testTag("storyReader.topic"),
            )
            (briefMinutes ?: story.readMinutes)?.takeIf { it > 0 }?.let { minutes ->
                Text(
                    text = "$minutes min brief",
                    fontSize = 13.sp,
                    color = colors.inkSecondary,
                    modifier = Modifier.align(Alignment.CenterVertically),
                )
            }
        }
        val published = clockLabel(story.publishedAt, nowMs)
        // "Updated yesterday", "Updated just now": the words read on after "Updated" in lower case.
        val updated =
            agoLabel(story.updatedAt, nowMs)
                ?.takeIf { story.updatedAt != story.publishedAt }
                ?.let { if (it == "Just now" || it == "Yesterday") it.lowercase() else it }
        if (published != null || updated != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                published?.let { Text(text = "Published $it", fontSize = 13.sp, color = colors.inkSecondary) }
                updated?.let {
                    Text(
                        text = if (published != null) "· Updated $it" else "Updated $it",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = colors.primary,
                    )
                }
            }
        }
    }
}

@Composable
private fun StoryHeadline(story: StoryCardDto) {
    val colors = paper
    val type = LocalReaderType.current
    Text(
        text = story.headline,
        style = type.headline,
        color = colors.ink,
        modifier = Modifier.fillMaxWidth().semantics { heading() }.testTag("storyHeadline"),
    )
}

@Composable
private fun StoryDek(dek: String) {
    val colors = paper
    val type = LocalReaderType.current
    Text(text = dek, style = type.dek, color = colors.inkSecondary, modifier = Modifier.fillMaxWidth())
}

/**
 * The rule, the rights line ("Pantopus Local Brief · 3 sources") and, on a sensitive story whose topic may be muted (the
 * server says which: Roads & weather never), "Mute <topic>".
 */
@Composable
private fun RightsLine(
    story: StoryCardDto,
    viewModel: StoryReaderViewModel,
) {
    val colors = paper
    val muted by viewModel.mutedTopics.collectAsStateWithLifecycle()
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        val badge =
            story.rightsBadge.ifBlank {
                if (story.sourceCount > 0) "Pantopus Local Brief · ${story.sourceCount} sources" else "Pantopus Local Brief"
            }
        Text(text = badge, fontSize = 13.sp, color = colors.inkMuted, modifier = Modifier.testTag("storyReader.rights"))
        if (story.isSensitive && story.topic.isNotBlank() && viewModel.canMute(story.topic)) {
            if (story.topic in muted) {
                Text(text = "${story.topicWords} muted", fontSize = 13.sp, color = colors.inkMuted)
            } else {
                Text(
                    text = "Mute ${story.topicWords}",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = colors.inkSecondary,
                    textDecoration = TextDecoration.Underline,
                    modifier =
                        Modifier
                            .heightIn(min = 40.dp)
                            .clickable(role = Role.Button, onClickLabel = "Mute ${story.topicWords} in Around you and briefings") {
                                viewModel.muteTopic(story.topic, story.topicWords)
                            }
                            .padding(vertical = Spacing.s2)
                            .testTag("storyMuteTopic"),
                )
            }
        }
    }
}

/** What shows in the brief's place when there is none to show. */
@Composable
private fun PhaseNote(
    phase: StoryPhase,
    hasStory: Boolean,
    onRetry: () -> Unit,
    onBack: (() -> Unit)?,
) {
    when (phase) {
        StoryPhase.NotFound ->
            ReaderNote(text = "This story is no longer available.") {
                onBack?.let { ReaderTextButton(text = "Back to the edition", testTag = "storyReader.backToEdition", onClick = it) }
            }
        StoryPhase.Error ->
            ReaderNote(text = if (hasStory) "Couldn’t load this brief." else "Couldn’t load this story.") {
                ReaderTextButton(text = "Try again", testTag = "storyBriefRetry", onClick = onRetry)
            }
        else -> ReaderNote(text = "This brief isn’t ready. The original reporting is below.", testTag = "storySourcesOnly")
    }
}

/** "← Prev" and "Next: <headline>…". */
@Composable
private fun ReaderFooter(
    near: ReaderSiblings,
    onGo: (String) -> Unit,
) {
    if (near.prev == null && near.next == null) return
    val colors = paper
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.CenterVertically) {
            near.prev?.let { prev ->
                FooterButton(
                    text = "Prev",
                    lead = true,
                    label = prev.headline?.let { "Previous story: $it" } ?: "Previous story",
                    testTag = "storyPrev",
                    modifier = Modifier,
                ) { onGo(prev.id) }
            }
            near.next?.let { next ->
                FooterButton(
                    text = next.headline?.let { "Next: $it" } ?: "Next story",
                    lead = false,
                    label = next.headline?.let { "Next story: $it" } ?: "Next story",
                    testTag = "storyNext",
                    modifier = Modifier.weight(1f),
                ) { onGo(next.id) }
            }
        }
    }
}

@Composable
private fun FooterButton(
    text: String,
    lead: Boolean,
    label: String,
    testTag: String,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val colors = paper
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .heightIn(min = 48.dp)
                .clip(shape)
                .background(colors.surface)
                .clickable(role = Role.Button, onClickLabel = label, onClick = onClick)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .testTag(testTag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (lead) PantopusIconImage(icon = PantopusIcon.ArrowLeft, contentDescription = null, size = 16.dp, tint = colors.inkStrong)
        Text(
            text = text,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (lead) colors.inkStrong else colors.primary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = if (lead) Modifier else Modifier.weight(1f, fill = false),
        )
        if (!lead) PantopusIconImage(icon = PantopusIcon.ArrowRight, contentDescription = null, size = 16.dp, tint = colors.primary)
    }
}
