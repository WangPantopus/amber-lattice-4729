package app.pantopus.android.ui.screens.feed.reinvented.after

import android.Manifest
import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.exifinterface.media.ExifInterface
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.CreateMomentBody
import app.pantopus.android.data.api.models.moments.MomentLocationBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.moments.MomentMedia
import app.pantopus.android.data.moments.MomentMediaFile
import app.pantopus.android.data.moments.MomentsPosting
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.pulse.TogetherRepository
import app.pantopus.android.sharein.ShareInDestination
import app.pantopus.android.sharein.ShareInInbox
import app.pantopus.android.sharein.ShareInRequest
import app.pantopus.android.sharein.shareInFolder
import app.pantopus.android.ui.screens.compose.placepicker.MediaLocationExtractor
import app.pantopus.android.ui.screens.compose.pulse.MediaLocationAccess
import app.pantopus.android.ui.screens.compose.pulse.MediaLocationAskDialog
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.Dash
import com.google.android.gms.maps.model.Gap
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.LatLngBounds
import com.google.maps.android.compose.CameraPositionState
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.MarkerComposable
import com.google.maps.android.compose.MarkerState
import com.google.maps.android.compose.Polyline
import com.squareup.moshi.Moshi
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import java.util.UUID
import javax.inject.Inject

/*
 * "Your day" at 8 pm ("Pulse, reinvented" phase 3, PHASE-3 piece 10; board B12; CONTRACT 8k; iPhone's
 * `MomentYourDay.swift`): the photos the person took that day, laid along their path, for one tap to approve, change or
 * skip. On Android the app never looks through the photo library (it holds no photo permission): the card asks the
 * person to pick today's photos with the system's picker (LEAD-6, 02:07). Each picked photo's place and time are read
 * from the file, as a library pick is today; a photo with no place in it, or not from today, can't go on the path and is
 * never guessed: the card shows it apart with the reason, as a notice and never an error, and a tap opens it in the
 * composer as an ordinary Moment (founder, 2026-11-30). Android 17 hides a picked photo's place from the app until
 * `ACCESS_MEDIA_LOCATION` is allowed: the card asks once, as the composers do (`MediaLocationAccess`), and reads those
 * photos again; until then such a photo is apart as hidden by Android, never as having no location. Everything
 * before Share stays on the phone: the path is drawn for the person alone and never sent.
 * Share posts each chosen photo, oldest first, as an ordinary Moment with today's posting and `your_day: { date, id }`;
 * the server keeps them as posts that stay. From 8 pm to midnight by the phone's clock, on Around me, while the switch
 * is on. "Not today" puts it away until tomorrow evening, per account, on the phone.
 */

/** A picked photo the card could open: on the day's path ([YourDayPhoto]) or apart from it ([YourDayAside]). */
sealed interface YourDayPicked

/** One picked photo: its copy in the app's folder, and where and when the file says it was taken. */
data class YourDayPhoto(
    val file: File,
    val latitude: Double,
    val longitude: Double,
    val at: Instant,
    val chosen: Boolean = true,
    /** Taken at the person's own home (today's place preview): it goes out as its area only, as today's composer does. */
    val atHome: Boolean = false,
) : YourDayPicked

/** A picked photo that can't go on the day's path: the card shows it apart, with why, and a tap posts it another way. */
data class YourDayAside(
    val file: File,
    /** Its file names no place. False: it was taken another day, or its file says no time. */
    val noPlace: Boolean,
    /**
     * Android is hiding where it was taken, and would show it once `ACCESS_MEDIA_LOCATION` is allowed: what the
     * person picked, to read again then. Null: the file itself names no place.
     */
    val hiddenSource: Uri? = null,
) : YourDayPicked

data class YourDayUi(
    val photos: List<YourDayPhoto> = emptyList(),
    /** The picked photos that can't go on the path (no place in them, or not from today). Not an error. */
    val aside: List<YourDayAside> = emptyList(),
    /** How many of the last pick couldn't be opened at all. */
    val unopened: Int = 0,
    val reading: Boolean = false,
    /** A picked photo hides where it was taken: ask once for `ACCESS_MEDIA_LOCATION`, as the composers do. */
    val askMediaLocation: Boolean = false,
    val editing: Boolean = false,
    /** `connections` (Friends) or `nearby` (People nearby). */
    val audience: String = "connections",
    val sharing: String? = null,
    val done: String? = null,
    val problem: String? = null,
    val away: Boolean = false,
)

@HiltViewModel
class MomentYourDayViewModel
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val repository: TogetherRepository,
        private val moments: MomentsRepository,
        private val posting: MomentsPosting,
        private val moshi: Moshi,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(YourDayUi())
        val ui: StateFlow<YourDayUi> = _ui.asStateFlow()

        /** The day's id: the same for every photo shared from this card today. */
        private val dayId = UUID.randomUUID().toString()

        private val prefs get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        /** Whether [account] put today's card away ("Not today"). */
        fun readAway(account: String) {
            _ui.update { it.copy(away = prefs.getString("$AWAY_KEY$account", null) == LocalDate.now().toString()) }
        }

        fun notToday(account: String) {
            prefs.edit().putString("$AWAY_KEY$account", LocalDate.now().toString()).apply()
            _ui.value = YourDayUi(away = true)
        }

        /** Reads each picked photo's place and time from the file (on the phone only). */
        fun picked(uris: List<Uri>) {
            if (uris.isEmpty()) return
            _ui.update { it.copy(reading = true, problem = null, done = null) }
            viewModelScope.launch {
                val read = uris.take(MOST).map { read(it) }
                val hidden = read.any { it is YourDayAside && it.hiddenSource != null }
                _ui.update {
                    it.with(read.filterNotNull()).copy(
                        unopened = read.count { one -> one == null },
                        reading = false,
                        askMediaLocation = hidden && MediaLocationAccess.mayAsk(context),
                    )
                }
                // Allowed since an earlier pick (in a composer, or in Android's settings): those read now too.
                if (MediaLocationAccess.isHeld(context)) rereadHidden()
            }
        }

        /** The answer to "Lay these photos where they were taken?" (asked once on a phone). */
        fun mediaLocationAnswered() {
            MediaLocationAccess.markAsked(context)
            _ui.update { it.copy(askMediaLocation = false) }
        }

        /**
         * `ACCESS_MEDIA_LOCATION` was allowed: the photos whose place Android hid are read again from what the person
         * picked, and take their place on the path. One that can't be opened again stays apart as it was.
         */
        fun rereadHidden() {
            val hidden = _ui.value.aside.filter { it.hiddenSource != null }
            if (hidden.isEmpty()) return
            _ui.update { it.copy(reading = true) }
            viewModelScope.launch {
                val read = hidden.associateWith { old -> old.hiddenSource?.let { read(it) } }.filterValues { it != null }
                // The copies without their place are of no more use.
                withContext(Dispatchers.IO) { read.keys.forEach { runCatching { it.file.delete() } } }
                _ui.update { it.copy(aside = it.aside - read.keys).with(read.values.filterNotNull()).copy(reading = false) }
            }
        }

        /** One picked photo, for the path or apart from it; null when it can't be opened. */
        private suspend fun read(uri: Uri): YourDayPicked? {
            val copy = MomentMedia.copyIn(context, uri, "jpg") ?: return null
            val bytes = withContext(Dispatchers.IO) { runCatching { copy.readBytes() }.getOrNull() }
            val found = bytes?.let(MediaLocationExtractor::fromImageBytes)
            val at = found?.capturedAt
            return when {
                found == null -> hiddenOrNoPlace(copy, uri, bytes)
                at == null || !isToday(at) -> YourDayAside(copy, noPlace = false)
                // Today's place preview (as today's composer asks for a library pick): one taken at home goes out as its
                // area. A failed read is taken as at home, so a home is never shown by mistake.
                else -> YourDayPhoto(copy, found.latitude, found.longitude, at).let { it.copy(atHome = atHome(it)) }
            }
        }

        /**
         * A photo that reads no place. Android zeroes the place of one it hides and leaves its time, so a hidden photo
         * from another day is "not from today", which allowing wouldn't change. The photo picker's items never give
         * the place up, and with the permission held nothing is hidden: those read as they are.
         */
        private fun hiddenOrNoPlace(
            copy: File,
            uri: Uri,
            bytes: ByteArray?,
        ): YourDayAside {
            val hides =
                bytes != null &&
                    !MediaLocationAccess.isHeld(context) &&
                    !MediaLocationAccess.fromPhotoPicker(uri) &&
                    MediaLocationExtractor.hasHiddenLocation(bytes)
            if (bytes == null || !hides) return YourDayAside(copy, noPlace = true)
            val at = runCatching { MediaLocationExtractor.cameraTime(ExifInterface(ByteArrayInputStream(bytes))) }.getOrNull()
            val otherDay = at != null && !isToday(at)
            return if (otherDay) YourDayAside(copy, noPlace = false) else YourDayAside(copy, noPlace = true, hiddenSource = uri)
        }

        private fun isToday(at: Instant): Boolean = at.atZone(ZoneId.systemDefault()).toLocalDate() == LocalDate.now()

        /** The card with what was just [read] put where it goes: on the path in time order, or apart. */
        private fun YourDayUi.with(read: List<YourDayPicked>): YourDayUi =
            copy(
                photos =
                    (photos + read.filterIsInstance<YourDayPhoto>())
                        .distinctBy { p -> p.at to (p.latitude to p.longitude) }
                        .sortedBy { p -> p.at },
                // Picked again: it is on the card already. The newest, as many as the card holds.
                aside =
                    (aside + read.filterIsInstance<YourDayAside>())
                        .distinctBy { a -> Triple(a.file.length(), a.noPlace, a.hiddenSource != null) }
                        .takeLast(MOST),
            )

        private suspend fun atHome(photo: YourDayPhoto): Boolean =
            (moments.placePreview(photo.latitude, photo.longitude) as? NetworkResult.Success)?.data?.atHome ?: true

        /**
         * A tap on a photo that is apart: the Moment composer opens with it as it does with a photo another app shared
         * in (pinned where its file says, or where the person is when the file names no place), and it leaves the card.
         * Posted there it is an ordinary Moment, never part of the day.
         */
        fun postAsMoment(
            index: Int,
            account: String,
        ) {
            val photo = _ui.value.aside.getOrNull(index) ?: return
            viewModelScope.launch {
                // The composer reads a shared photo from the share folder, by name.
                val name = "${ShareInRequest.FILE_PREFIX}${UUID.randomUUID()}.jpg"
                val copied =
                    withContext(Dispatchers.IO) {
                        runCatching { photo.file.copyTo(File(shareInFolder(context), name), overwrite = true) }.isSuccess
                    }
                if (!copied) return@launch
                _ui.update { it.copy(aside = it.aside - photo) }
                ShareInInbox.leave(ShareInRequest(ShareInDestination.Moments, account, listOf(name), ""))
            }
        }

        fun toggle(index: Int) =
            _ui.update { ui -> ui.copy(photos = ui.photos.mapIndexed { i, p -> if (i == index) p.copy(chosen = !p.chosen) else p }) }

        fun edit(on: Boolean) = _ui.update { it.copy(editing = on) }

        fun audience(audience: String) = _ui.update { it.copy(audience = audience) }

        /** Posts each chosen photo, oldest first; a refused one stays on the card, left out, with the server's words. */
        fun share() {
            val start = _ui.value
            val chosen = start.photos.filter { it.chosen }
            if (chosen.isEmpty() || start.sharing != null) return
            viewModelScope.launch {
                val refused = mutableListOf<YourDayPhoto>()
                var why: String? = null
                for ((at, photo) in chosen.withIndex()) {
                    _ui.update { it.copy(sharing = "Sharing ${at + 1} of ${chosen.size}…", problem = null) }
                    val failed = post(photo, start.audience)
                    if (failed == SWITCHED_OFF) {
                        // The switch went off for this person: nothing more is sent (the screens go back to today's).
                        refused += chosen.drop(at)
                        why = why ?: FAILED
                        break
                    }
                    if (failed != null) {
                        refused += photo
                        why = why ?: failed
                    }
                }
                val shared = chosen.size - refused.size
                val to = if (start.audience == "nearby") "people nearby" else "Friends"
                _ui.update { ui ->
                    if (refused.isEmpty()) {
                        YourDayUi(done = "Shared ${photoCount(shared)} with $to. They stay in your Atlas.", aside = ui.aside)
                    } else {
                        val rest = if (shared > 0) " The other ${if (shared == 1) "one was" else "$shared were"} shared." else ""
                        ui.copy(
                            photos = refused.map { it.copy(chosen = false) },
                            sharing = null,
                            problem = "${photoCount(refused.size)} couldn’t be shared: $why$rest",
                        )
                    }
                }
            }
        }

        /** One ordinary Moment, made as today's composer makes a library pick, then today's upload; null when it posted. */
        private suspend fun post(
            photo: YourDayPhoto,
            audience: String,
        ): String? {
            val ready = runCatching { MomentMedia.preparePhoto(context, photo.file) }.getOrNull() ?: return "Couldn’t read that photo."
            val body =
                CreateMomentBody(
                    kind = "photo",
                    hours = HOURS,
                    audience = audience,
                    // At home: today's own "Show the area instead", so others read the town, never the home.
                    showArea = photo.atHome,
                    location =
                        MomentLocationBody(
                            source = "capture",
                            latitude = photo.latitude,
                            longitude = photo.longitude,
                            takenAt = photo.at.toString(),
                        ),
                    clientRequestId = UUID.randomUUID().toString(),
                )

            @Suppress("UNCHECKED_CAST")
            val base = moshi.adapter(CreateMomentBody::class.java).toJsonValue(body) as? Map<String, Any?> ?: return FAILED
            // The path never goes: only the day and its id (CONTRACT 8k).
            val day = mapOf("date" to photo.at.atZone(ZoneId.systemDefault()).toLocalDate().toString(), "id" to dayId)
            return when (val made = repository.createMoment(base.filterValues { it != null } + ("your_day" to day))) {
                is NetworkResult.Success -> {
                    posting.start(made.data, MomentMediaFile.Photo(ready), photo.latitude, photo.longitude)
                    null
                }
                is NetworkResult.Failure ->
                    if (made.error.serverCode == OFF_CODE) SWITCHED_OFF else made.error.displayMessage(FAILED)
            }
        }

        private companion object {
            const val PREFS = "pulse_your_day"
            const val AWAY_KEY = "away."
            const val MOST = 12
            const val HOURS = 24
            const val FAILED = "Couldn’t share it. Try again."
            private const val OFF_CODE = "PULSE_REINVENTED_OFF"
            private const val SWITCHED_OFF = "switched off"
        }
    }

private fun photoCount(n: Int): String = "$n ${if (n == 1) "photo" else "photos"}"

/** From 8 pm to midnight by the phone's own clock. */
internal fun yourDayEvening(now: LocalTime = LocalTime.now()): Boolean = now.hour >= EVENING_HOUR

/** At the top of Around me in the evening: "Your Friday · Only you see this", the picked photos along their path. */
@Composable
fun MomentYourDayCard(
    account: String?,
    viewModel: MomentYourDayViewModel = hiltViewModel(),
) {
    if (account == null || !yourDayEvening()) return
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LaunchedEffect(account) { viewModel.readAway(account) }
    if (ui.away) return
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { viewModel.picked(it) }
    val mediaLocation =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) viewModel.rereadHidden()
        }
    if (ui.askMediaLocation) {
        val one = ui.aside.count { it.hiddenSource != null } == 1
        MediaLocationAskDialog(
            title = if (one) "Lay this photo where it was taken?" else "Lay these photos where they were taken?",
            onAnswer = { allow ->
                viewModel.mediaLocationAnswered()
                if (allow) mediaLocation.launch(Manifest.permission.ACCESS_MEDIA_LOCATION)
            },
        )
    }
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s4)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s3)
                .testTag("reinventedPulse.yourDay"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        val weekday = LocalDate.now().dayOfWeek.getDisplayName(TextStyle.FULL, Locale.US)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                "Your $weekday",
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            Text("Only you see this", fontSize = 12.5.sp, color = PantopusColors.appTextSecondary)
        }
        val busy = ui.sharing != null || ui.reading
        val aside: @Composable () -> Unit = { DayAside(ui, enabled = !busy) { viewModel.postAsMoment(it, account) } }
        ui.done?.let {
            DayNote(it, "reinventedPulse.yourDay.done")
            aside()
            return@Column
        }
        val photos = ui.photos
        DayNote(
            if (photos.isEmpty()) {
                "Pick photos you took today, with their location saved, to lay them along your path. Pantopus sees only the " +
                    "ones you pick, and nothing is shared until you say so."
            } else {
                "${photoCount(photos.size)} you picked, along your path. Tap one to leave it out. Nothing is shared until you say so."
            },
            "reinventedPulse.yourDay.line",
        )
        if (photos.isNotEmpty()) {
            DayMap(photos)
            DayPhotos(photos, editing = ui.sharing == null && !ui.reading, onToggle = viewModel::toggle)
        }
        // Nothing on the path yet: why comes before the buttons. With a path, after them, under the day itself.
        if (photos.isEmpty()) aside()
        ui.problem?.let {
            Text(it, fontSize = 13.5.sp, color = PantopusColors.error, modifier = Modifier.testTag("reinventedPulse.yourDay.problem"))
        }
        // Who sees them is always in sight, never behind Edit (founder, 2026-11-29).
        if (photos.isNotEmpty()) AudienceRow(ui.audience, viewModel::audience)
        DayActions(ui, onPick = { pick.launch(arrayOf("image/*")) }, viewModel = viewModel, account = account)
        if (photos.isNotEmpty()) aside()
    }
}

/**
 * "1 photo isn’t on your path": the picked photos that can't go on the path, as a notice in the card's own colours
 * (never the error's red: nothing went wrong), with why, the photos themselves and what a tap on one does.
 */
@Composable
private fun DayAside(
    ui: YourDayUi,
    enabled: Boolean,
    onPost: (Int) -> Unit,
) {
    val apart = ui.aside
    if (apart.isEmpty() && ui.unopened == 0) return
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .padding(Spacing.s3)
                .testTag("reinventedPulse.yourDay.aside"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        if (apart.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                PantopusIconImage(PantopusIcon.Info, contentDescription = null, size = 15.dp, tint = PantopusColors.appTextSecondary)
                Text(
                    if (apart.size == 1) "1 photo isn’t on your path" else "${apart.size} photos aren’t on your path",
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
            }
            DayNote(asideWhy(apart), "reinventedPulse.yourDay.aside.why")
            DayAsidePhotos(apart, enabled, onPost)
        }
        if (ui.unopened > 0) {
            DayNote(
                if (ui.unopened == 1) {
                    "1 photo couldn’t be opened. Try picking it again."
                } else {
                    "${ui.unopened} photos couldn’t be opened. Try picking them again."
                },
                "reinventedPulse.yourDay.aside.unopened",
            )
        }
    }
}

/** Why, in the reason's own words when they all share one, and the other way to post. */
private fun asideWhy(apart: List<YourDayAside>): String {
    val one = apart.size == 1
    val why =
        when {
            apart.none { it.noPlace } ->
                "${if (one) "It wasn’t" else "They weren’t"} taken today, and your day lays out only today’s photos."
            // Never "no location saved" for these: the photo may well have one, and Pantopus can't tell.
            apart.all { it.hiddenSource != null } ->
                "Android is hiding where ${if (one) "it was" else "they were"} taken from Pantopus, " +
                    "so there is nowhere on your path to put ${if (one) "it" else "them"}."
            apart.all { it.noPlace && it.hiddenSource == null } ->
                "${if (one) "It has no location saved in it" else "They have no location saved in them"}, " +
                    "so there is nowhere on your path to put ${if (one) "it" else "them"}."
            apart.any { it.hiddenSource != null } -> "Your day lays out only photos taken today whose location Pantopus can read."
            else -> "Your day lays out only photos taken today that have their location saved."
        }
    return "$why You can still post ${if (one) "it" else "each one"} as a Moment: tap ${if (one) "it" else "one"}."
}

/** A photo's own reason, short enough for under its picture. */
private fun asideReason(photo: YourDayAside): String =
    when {
        photo.hiddenSource != null -> "Location hidden"
        photo.noPlace -> "No location saved"
        else -> "Not from today"
    }

/** The photos that are apart, each with its reason; a tap opens the composer with it. */
@Composable
private fun DayAsidePhotos(
    apart: List<YourDayAside>,
    enabled: Boolean,
    onPost: (Int) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        apart.forEachIndexed { i, p ->
            val reason = asideReason(p)
            val spoken = if (p.hiddenSource != null) "location hidden by Android" else reason.lowercase(Locale.US)
            Column(
                modifier =
                    Modifier
                        .width(ASIDE_THUMB.dp)
                        .clickable(enabled = enabled, role = Role.Button, onClickLabel = "Post as a Moment") { onPost(i) }
                        .testTag("reinventedPulse.yourDay.aside.photo.$i")
                        .semantics(mergeDescendants = true) { contentDescription = "Photo, $spoken" },
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                AsyncImage(
                    model = p.file,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.width(ASIDE_THUMB.dp).height(THUMB.dp).clip(RoundedCornerShape(Radii.md)),
                )
                Text(reason, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText, maxLines = 1)
                Text(
                    "Post as a Moment",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.primary600,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun DayActions(
    ui: YourDayUi,
    onPick: () -> Unit,
    viewModel: MomentYourDayViewModel,
    account: String,
) {
    val busy = ui.sharing != null || ui.reading
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when {
            ui.sharing != null -> DayNote(ui.sharing, "reinventedPulse.yourDay.sharing")
            ui.photos.isEmpty() -> {
                val title = if (ui.reading) "Reading…" else "Pick today’s photos"
                DayButton(title, primary = true, enabled = !busy, tag = "pick", onClick = onPick)
            }
            else -> {
                // The button says what one tap shares: "Share 3 photos with Friends" (founder, 2026-11-29).
                val to = if (ui.audience == "nearby") "people nearby" else "Friends"
                val chosen = ui.photos.count { it.chosen }
                val words = if (chosen == 0) "Pick a photo to share" else "Share ${photoCount(chosen)} with $to"
                DayButton(words, primary = true, enabled = chosen > 0 && !busy, tag = "share", onClick = viewModel::share)
                DayButton("Add photos", primary = false, enabled = !busy, tag = "add", onClick = onPick)
            }
        }
        DayButton("Not today", primary = false, enabled = !busy, tag = "notToday") { viewModel.notToday(account) }
    }
}

/** The day's places on a small map, numbered in time order, with a dotted line between them: drawn on the phone only. */
@Composable
private fun DayMap(photos: List<YourDayPhoto>) {
    val points = photos.map { LatLng(it.latitude, it.longitude) }
    val camera = remember(points) { CameraPositionState(CameraPosition.fromLatLngZoom(points.first(), DEFAULT_ZOOM)) }
    Box(Modifier.fillMaxWidth().height(MAP_HEIGHT.dp).clip(RoundedCornerShape(Radii.md)).testTag("reinventedPulse.yourDay.map")) {
        GoogleMap(
            modifier = Modifier.fillMaxSize(),
            cameraPositionState = camera,
            uiSettings = DAY_MAP_SETTINGS,
            onMapLoaded = {
                if (points.size > 1) {
                    val bounds = LatLngBounds.builder().apply { points.forEach(::include) }.build()
                    camera.move(com.google.android.gms.maps.CameraUpdateFactory.newLatLngBounds(bounds, MAP_PADDING))
                }
            },
        ) {
            val shown = photos.mapIndexedNotNull { i, p -> if (p.chosen) i to LatLng(p.latitude, p.longitude) else null }
            if (shown.size > 1) {
                Polyline(points = shown.map { it.second }, color = PantopusColors.primary600, width = LINE_WIDTH, pattern = DOTTED)
            }
            photos.forEachIndexed { i, p ->
                MarkerComposable(
                    keys = arrayOf<Any>(i, p.chosen),
                    state = remember(p) { MarkerState(position = LatLng(p.latitude, p.longitude)) },
                    anchor = PIN_CENTER,
                ) {
                    Box(
                        Modifier.size(PIN.dp).clip(CircleShape).background(if (p.chosen) PantopusColors.primary600 else Color.Gray),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("${i + 1}", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

/** The photos with their times; a tap leaves one out or takes it back ([editing]: not while they are read or shared). */
@Composable
private fun DayPhotos(
    photos: List<YourDayPhoto>,
    editing: Boolean,
    onToggle: (Int) -> Unit,
) {
    val clock = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).testTag("reinventedPulse.yourDay.photos"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        photos.forEachIndexed { i, p ->
            val label = "${i + 1} · ${p.at.atZone(ZoneId.systemDefault()).format(clock)}"
            Column(
                modifier =
                    Modifier
                        .width(THUMB.dp)
                        .clickable(enabled = editing, role = Role.Checkbox) { onToggle(i) }
                        .testTag("reinventedPulse.yourDay.photo.$i")
                        .semantics(mergeDescendants = true) {
                            contentDescription = if (p.chosen) label else "$label, left out"
                            selected = p.chosen
                        },
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                AsyncImage(
                    model = p.file,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(THUMB.dp).clip(RoundedCornerShape(Radii.md)).alpha(if (p.chosen) 1f else LEFT_OUT_ALPHA),
                )
                Text(
                    if (p.chosen) label else "Left out",
                    fontSize = 12.sp,
                    color = PantopusColors.appTextSecondary,
                )
                if (p.atHome && p.chosen) {
                    Text(
                        "At home: shown as your area",
                        fontSize = 12.sp,
                        color = PantopusColors.appTextSecondary,
                        modifier = Modifier.testTag("reinventedPulse.yourDay.photo.$i.home"),
                    )
                }
            }
        }
    }
}

/** Friends | People nearby. */
@Composable
private fun AudienceRow(
    audience: String,
    onPick: (String) -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        listOf("connections" to "Friends", "nearby" to "People nearby").forEach { (key, title) ->
            DayButton(title, primary = audience == key, enabled = true, tag = "audience.$key") { onPick(key) }
        }
    }
}

@Composable
private fun DayButton(
    title: String,
    primary: Boolean,
    enabled: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(percent = 50)
    Box(
        modifier =
            Modifier
                .heightIn(min = 40.dp)
                .alpha(if (enabled) 1f else DISABLED_ALPHA)
                .clip(shape)
                .background(if (primary) PantopusColors.primary600 else Color.Transparent)
                .border(1.dp, if (primary) PantopusColors.primary600 else PantopusColors.appBorder, shape)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .padding(horizontal = 16.dp)
                .testTag("reinventedPulse.yourDay.$tag"),
        contentAlignment = Alignment.Center,
    ) {
        Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = if (primary) Color.White else PantopusColors.appText)
    }
}

@Composable
private fun DayNote(
    words: String,
    tag: String,
) {
    Text(words, fontSize = 13.5.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.testTag(tag))
}

/** The day's map only shows: it takes no gesture, so the list scrolls over it. */
private val DAY_MAP_SETTINGS =
    MapUiSettings(
        zoomControlsEnabled = false,
        scrollGesturesEnabled = false,
        zoomGesturesEnabled = false,
        rotationGesturesEnabled = false,
        tiltGesturesEnabled = false,
        mapToolbarEnabled = false,
    )
private val DOTTED = listOf(Dash(18f), Gap(12f))

/** A numbered pin sits centred on its place. */
private val PIN_CENTER = Offset(0.5f, 0.5f)
private const val LINE_WIDTH = 6f
private const val EVENING_HOUR = 20
private const val DEFAULT_ZOOM = 14f
private const val MAP_HEIGHT = 150
private const val MAP_PADDING = 48
private const val PIN = 24
private const val THUMB = 84
private const val ASIDE_THUMB = 104
private const val LEFT_OUT_ALPHA = 0.35f
private const val DISABLED_ALPHA = 0.5f
