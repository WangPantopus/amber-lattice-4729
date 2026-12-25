@file:OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)

package app.pantopus.android.ui.screens.compose.pulse

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.feed.pulse.pulseKindName
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

/**
 * "Pulse, made simple", step 2 (docs/product/pulse-made-simple-2026-12-21): the new Pulse's Post opens on the words, as
 * an Update. The website (`PostComposer`, `short`) and iPhone (`PulseComposeViewModel+Short`) follow the same rules:
 * - the phone's place is used only where it is already allowed; nothing asks for it by itself;
 * - Post without a place asks "Where is this?";
 * - "More options", or a kind with fields of its own, opens the whole form in its place with everything kept.
 */
data class PulseShortPost(
    val isShort: Boolean,
    /** Null while no place is known. */
    val target: PulsePostingTarget? = null,
    /** Null for connections, which have no kinds. */
    val purpose: PulseComposePurpose? = PulseComposePurpose.LocalUpdate,
    /** The kind picked for people nearby, kept while the post goes to connections. */
    val nearbyPurpose: PulseComposePurpose = PulseComposePurpose.LocalUpdate,
    /** A kind with fields of its own opened the whole form, not "More options": another kind puts it away again. */
    val openedByKind: Boolean = false,
    /** Post was pressed with no place yet: "Where is this?" stands over the words. */
    val asksWhere: Boolean = false,
    /** Why the phone's place couldn't be used, under "Where is this?". */
    val placeError: String? = null,
) {
    companion object {
        const val PLACE_ERROR = "Couldn't get your location. Check it in Settings, or choose another way."
    }
}

/** What the short Post draws, with its ways on. */
internal class PulseShortPostUi(
    val post: PulseShortPost,
    /** "Who can see this" in the whole form had it go to connections, or that is where it was sent. */
    val toConnections: Boolean,
    val homes: List<PulseHomeTargetOption>,
    val isLocating: Boolean,
    /** The place picked for the post: where it goes, wherever it was written. */
    val pickedPlace: String?,
    /** The phone's place, asked for if it must be; with true, the Post that was pressed goes out with it. */
    val onHere: (posts: Boolean) -> Unit,
    val onSend: (target: PulsePostingTarget, posts: Boolean) -> Unit,
    val onPurpose: (PulseComposePurpose) -> Unit,
    val onMore: () -> Unit,
) {
    val audienceLabel: String
        get() {
            val label = post.target?.displayLabel.orEmpty()
            return when {
                toConnections -> "My connections"
                !pickedPlace.isNullOrBlank() -> "People near $pickedPlace"
                post.target is PulsePostingTarget.Home -> "People near my home"
                // A place whose name couldn't be read is a pair of numbers: nobody's name for it.
                label.isEmpty() || label.first().isDigit() || label.startsWith("-") -> "People nearby"
                else -> "People near $label"
            }
        }
}

private val placePermissions = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)

private fun mayUsePlace(context: Context): Boolean =
    placePermissions.any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }

/** The short Post's state and ways on; null for every other composer. */
@Composable
internal fun rememberPulseShortPost(
    viewModel: PulseComposeViewModel,
    visibility: PulseComposeVisibility,
    pickedPlace: String?,
): PulseShortPostUi? {
    // Its photo didn't go up: the post is made, and what is left is an edit of it, as from any other composer.
    if (!viewModel.opensOnWords || viewModel.isEditing) return null
    val places: PulsePostTargetPickerViewModel = hiltViewModel()
    val post by viewModel.shortPost.collectAsStateWithLifecycle()
    val homes by places.homes.collectAsStateWithLifecycle()
    val isLocating by places.isLocating.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    // Kept over Android's question about the location, which can stop the screen.
    var postsWithPlace by rememberSaveable { mutableStateOf(false) }

    fun useHere() {
        scope.launch {
            val here = places.selectCurrentLocation()
            if (here == null) viewModel.placeNotFound() else viewModel.sendTo(here, posts = postsWithPlace)
        }
    }
    val permission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.any { it }) useHere() else viewModel.placeNotFound()
        }
    // The person's homes are read for its choices, and the phone's place where it is already allowed.
    LaunchedEffect(viewModel) {
        if (viewModel.lookedForPlace) return@LaunchedEffect
        viewModel.lookedForPlace = true
        places.load()
        if (mayUsePlace(context)) places.selectCurrentLocation()?.let(viewModel::foundPlace)
    }
    return PulseShortPostUi(
        post = post,
        toConnections = visibility == PulseComposeVisibility.Connections,
        homes = homes,
        isLocating = isLocating,
        pickedPlace = pickedPlace,
        onHere = { posts ->
            postsWithPlace = posts
            if (mayUsePlace(context)) useHere() else permission.launch(placePermissions)
        },
        onSend = viewModel::sendTo,
        onPurpose = viewModel::selectPurpose,
        onMore = viewModel::showWholeForm,
    )
}

/** Who sees it and what kind of post it is, each a pill that opens its few options; [before] stands first in the row. */
@Composable
internal fun PulseShortPostChoices(
    short: PulseShortPostUi,
    modifier: Modifier = Modifier,
    before: @Composable () -> Unit = {},
) {
    FlowRow(modifier = modifier.keepsKeyboard(), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        before()
        val target = short.post.target
        val severalHomes = short.homes.size > 1
        PulseShortPostMenu(
            icon = if (short.toConnections) PantopusIcon.Link else PantopusIcon.Users,
            label = if (short.isLocating) "Finding your area…" else short.audienceLabel,
            title = "Who sees it",
            chosen = short.audienceLabel,
            tag = "shortPostAudience",
            options =
                buildList {
                    val isHere = !short.toConnections && target is PulsePostingTarget.CurrentLocation
                    add(ShortPostOption("People near me", isHere) { short.onHere(false) })
                    short.homes.forEach { home ->
                        val isOn = !short.toConnections && (target as? PulsePostingTarget.Home)?.homeId == home.id
                        val label = if (severalHomes) "People near my home in ${home.label}" else "People near my home"
                        add(ShortPostOption(label, isOn) { short.onSend(home.asTarget(), false) })
                    }
                    add(ShortPostOption("My connections", short.toConnections) { short.onSend(PulsePostingTarget.Connections, false) })
                },
        )
        short.post.purpose?.let { kind ->
            PulseShortPostMenu(
                icon = purposeIconFor(kind),
                label = pulseKindName(kind.postType),
                title = "Kind of post",
                chosen = pulseKindName(kind.postType),
                tag = "shortPostKind",
                options =
                    PulseComposePurpose.entries.map { purpose ->
                        ShortPostOption(pulseKindName(purpose.postType), purpose == kind) { short.onPurpose(purpose) }
                    },
            )
        }
    }
}

private fun PulseHomeTargetOption.asTarget() = PulsePostingTarget.Home(homeId = id, lat = latitude, lng = longitude, displayLabel = label)

private class ShortPostOption(
    val label: String,
    val isOn: Boolean,
    val choose: () -> Unit,
)

@Composable
private fun PulseShortPostMenu(
    icon: PantopusIcon,
    label: String,
    /** What it chooses, over its options and to a screen reader. */
    title: String,
    chosen: String,
    tag: String,
    options: List<ShortPostOption>,
) {
    var isOpen by remember { mutableStateOf(false) }
    Box {
        PulseShortPostPill(icon = icon, label = label, name = "$title: $chosen. Change", tag = tag, opens = true) { isOpen = true }
        DropdownMenu(expanded = isOpen, onDismissRequest = { isOpen = false }) {
            Text(
                text = title,
                style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.appTextSecondary,
                modifier =
                    Modifier
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                        .semantics { heading() },
            )
            options.forEach { option ->
                DropdownMenuItem(
                    text = { Text(option.label) },
                    onClick = {
                        isOpen = false
                        option.choose()
                    },
                    trailingIcon = {
                        if (option.isOn) {
                            PantopusIconImage(
                                icon = PantopusIcon.Check,
                                contentDescription = "Chosen",
                                size = 16.dp,
                                tint = PantopusColors.primary600,
                            )
                        }
                    },
                )
            }
        }
    }
}

/** One pill: an icon, a word or two, and an arrow when it opens options. 48 dp to the finger. */
@Composable
internal fun PulseShortPostPill(
    icon: PantopusIcon,
    label: String,
    name: String,
    tag: String,
    opens: Boolean = false,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .semantics { contentDescription = name }
                .testTag(tag),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            modifier =
                Modifier
                    .clip(CircleShape)
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, CircleShape)
                    .heightIn(min = 36.dp)
                    .padding(horizontal = Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 15.dp, tint = PantopusColors.appTextSecondary)
            Text(
                text = label,
                style = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            if (opens) {
                PantopusIconImage(
                    icon = PantopusIcon.ChevronDown,
                    contentDescription = null,
                    size = 14.dp,
                    tint = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

/** Post was pressed before a place was known. An answer sends it. */
@Composable
internal fun PulseShortPostWhere(
    short: PulseShortPostUi,
    modifier: Modifier = Modifier,
) {
    if (!short.post.asksWhere || short.post.target != null || short.toConnections) return
    // In view, whatever was scrolled to in a long post; and said to a screen reader.
    val inView = remember { BringIntoViewRequester() }
    LaunchedEffect(Unit) { inView.bringIntoView() }
    Column(
        modifier =
            modifier
                .bringIntoViewRequester(inView)
                .semantics { liveRegion = LiveRegionMode.Assertive }
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                .padding(Spacing.s3)
                .testTag("shortPostWhere"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(
            text = "Where is this?",
            style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            text = "People near there will see your post.",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
        short.post.placeError?.let { Text(text = it, style = PantopusTextStyle.caption, color = PantopusColors.error) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            ShortPostWay(if (short.isLocating) "Finding your area…" else "Use my location", "here", isMain = true) {
                if (!short.isLocating) short.onHere(true)
            }
            short.homes.forEach { home ->
                ShortPostWay(if (short.homes.size > 1) "Near my home in ${home.label}" else "Near my home", "home") {
                    short.onSend(home.asTarget(), true)
                }
            }
            ShortPostWay("Only my connections", "connections") { short.onSend(PulsePostingTarget.Connections, true) }
        }
    }
}

@Composable
private fun ShortPostWay(
    label: String,
    id: String,
    isMain: Boolean = false,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .testTag("shortPostWhere_$id"),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text = label,
            style = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold),
            color = if (isMain) PantopusColors.appTextInverse else PantopusColors.appText,
            modifier =
                Modifier
                    .clip(CircleShape)
                    .background(if (isMain) PantopusColors.primary600 else PantopusColors.appSurface)
                    .border(1.dp, if (isMain) PantopusColors.primary600 else PantopusColors.appBorder, CircleShape)
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        )
    }
}
