@file:Suppress("MagicNumber", "LongMethod", "LongParameterList", "PackageNaming")
@file:OptIn(com.google.maps.android.compose.MapsComposeExperimentalApi::class)

package app.pantopus.android.ui.screens.homes.property_details

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.perf.ReportContentShown
import app.pantopus.android.data.api.models.homes.HouseholdGroupDto
import app.pantopus.android.ui.components.DataRow
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.RefreshFailedLine
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.SectionHeader
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.SourcePill
import app.pantopus.android.ui.screens.homes.HomeCopyLifecycle
import app.pantopus.android.ui.screens.homes.HomeOfflineContent
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailShell
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusElevations
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import app.pantopus.android.ui.theme.pantopusShadow
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapProperties
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.MarkerComposable
import com.google.maps.android.compose.MarkerState
import com.google.maps.android.compose.rememberCameraPositionState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

/** A.4 / A13.5 — read-mostly property facts with mismatch correction CTA. */
@Composable
fun PropertyDetailsScreen(
    onBack: () -> Unit,
    onRequestCorrection: () -> Unit = {},
    viewModel: PropertyDetailsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    ReportContentShown("home_property_details", state is PropertyDetailsUiState.Clean || state is PropertyDetailsUiState.Mismatch)
    val refreshNotice by viewModel.refreshNotice.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val savingFacts by viewModel.savingFacts.collectAsStateWithLifecycle()
    val refusedFact by viewModel.refusedFact.collectAsStateWithLifecycle()
    var editing by remember { mutableStateOf<HouseholdGroupDto?>(null) }
    var reporting by remember { mutableStateOf<PropertyRecordSection?>(null) }
    val documents by viewModel.documents.collectAsStateWithLifecycle()
    val foundDocument by viewModel.foundDocument.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // "Add from a document": a PDF from the system picker, read by the server and dropped.
    val pickDocument =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
            if (uri != null) scope.launch { viewModel.readDocument(withContext(Dispatchers.IO) { context.pdfBytes(uri) }) }
        }

    HomeCopyLifecycle(viewModel::load, viewModel::suspendContent, observeStoreChanges = true)

    HomeOfflineContent {
        PropertyDetailsScreenContent(
            state = state,
            onBack = onBack,
            onRetry = viewModel::refresh,
            onRequestCorrection = onRequestCorrection,
            refreshNotice = refreshNotice,
            refreshing = refreshing,
            householdActions =
                HouseholdActions(
                    saving = savingFacts,
                    save = { viewModel.saveFacts(it) },
                    edit = { editing = it },
                    report = { reporting = it },
                    answerLayout = viewModel::answerFloorPlan,
                    homeId = viewModel.homeId,
                    addDocument = { pickDocument.launch(arrayOf("application/pdf")) },
                    documents = documents,
                ),
        )
    }
    foundDocument?.let { answer ->
        DocumentFactsSheet(
            answer = answer,
            saving = savingFacts,
            onSave = { facts, onDone -> viewModel.saveDocumentFacts(facts, onDone) },
            onDismiss = viewModel::closeDocument,
        )
    }
    editing?.let { group ->
        val countyCheck =
            (state as? PropertyDetailsUiState.Clean)?.content?.household?.countyCheck
                ?: (state as? PropertyDetailsUiState.Mismatch)?.content?.household?.countyCheck
        HouseholdFactEditorSheet(
            group = group,
            saving = savingFacts,
            onSave = { changes, onDone -> viewModel.saveFacts(changes, onDone) },
            onDismiss = { editing = null },
            refused = refusedFact,
            checkGroup = countyCheck?.group?.takeIf { it == group.id },
        )
    }
    reporting?.let { section ->
        HouseholdReportSheet(
            section = section,
            onSend = { field, note, onDone -> viewModel.reportProblem(section.id, field, note, onDone) },
            onDismiss = { reporting = null },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PropertyDetailsScreenContent(
    state: PropertyDetailsUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onRequestCorrection: () -> Unit,
    renderGoogleMap: Boolean = true,
    refreshNotice: RefreshNotice? = null,
    refreshing: Boolean = false,
    householdActions: HouseholdActions = HouseholdActions(),
) {
    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = onRetry,
        modifier = Modifier.fillMaxSize().testTag("propertyDetails"),
    ) {
        when (state) {
            PropertyDetailsUiState.Loading -> LoadingBody(onBack = onBack)
            is PropertyDetailsUiState.Clean ->
                LoadedBody(
                    content = state.content,
                    isMismatch = false,
                    onBack = onBack,
                    onRequestCorrection = onRequestCorrection,
                    renderGoogleMap = renderGoogleMap,
                    refreshNotice = refreshNotice,
                    householdActions = householdActions,
                )
            is PropertyDetailsUiState.Mismatch ->
                LoadedBody(
                    content = state.content,
                    isMismatch = true,
                    onBack = onBack,
                    onRequestCorrection = onRequestCorrection,
                    renderGoogleMap = renderGoogleMap,
                    refreshNotice = refreshNotice,
                    householdActions = householdActions,
                )
            is PropertyDetailsUiState.Error ->
                ErrorBody(message = state.message, onBack = onBack, onRetry = onRetry)
        }
    }
}

@Composable
private fun LoadedBody(
    content: PropertyDetailsContent,
    isMismatch: Boolean,
    onBack: () -> Unit,
    onRequestCorrection: () -> Unit,
    renderGoogleMap: Boolean,
    refreshNotice: RefreshNotice?,
    householdActions: HouseholdActions,
) {
    ContentDetailShell(
        title = "Property details",
        onBack = onBack,
        cta = {
            if (isMismatch) {
                StickyCorrectionButton(onRequestCorrection = onRequestCorrection)
            }
        },
        header = {
            PropertyHero(
                address = content.address,
                renderGoogleMap = renderGoogleMap,
                modifier = Modifier.padding(horizontal = Spacing.s4),
            )
        },
        body = {
            Column(
                modifier = Modifier.padding(horizontal = Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s5),
            ) {
                // Instant Screens contract §3: the copy stays; only one quiet line says a refresh failed.
                refreshNotice?.let { RefreshFailedLine(it) }
                if (isMismatch && content.banner != null) {
                    MismatchBanner(data = content.banner)
                }
                PropertySection(title = "Property", rows = content.propertyFacts)
                content.household?.takeIf { it.questions.isNotEmpty() }?.let { household ->
                    HouseholdQuestionsCard(household = household, actions = householdActions)
                }
                content.household?.let { HouseholdCountyCheckCard(household = it, actions = householdActions) }
                // The county record comes for verified owners only,
                // so everyone else sees just the Property card.
                content.recordSections.forEach { section ->
                    PropertySection(
                        title = section.title,
                        rows = section.rows,
                        note = section.note,
                        footer = recordSectionFooter(section, content.household, householdActions),
                    )
                }
                content.recordFooter?.let { footer ->
                    Text(
                        text = footer,
                        style = PantopusTextStyle.caption,
                        color = PantopusColors.appTextSecondary,
                        modifier = Modifier.testTag("propertyDetails_recordFooter"),
                    )
                }
                content.household?.let { household ->
                    household.sections.forEach { section ->
                        PropertySection(title = section.title, rows = section.rows, note = section.note)
                    }
                    household.countyLink?.takeIf { household.questions.isEmpty() }?.let { HouseholdCountyPageLink(it) }
                    household.addDetails.forEach { group ->
                        HouseholdAddDetailsCard(group = group, actions = householdActions)
                    }
                    household.documents?.let { offer ->
                        HouseholdDocumentsCard(
                            offer = offer,
                            state = householdActions.documents,
                            saving = householdActions.saving,
                            onPick = householdActions.addDocument,
                        )
                    }
                }
                // Verification sources have no clean backend mapping today,
                // so they're hidden when the projection leaves them empty.
                if (content.verification.isNotEmpty()) {
                    VerificationSection(sources = content.verification)
                }
                if (isMismatch) {
                    Spacer(Modifier.height(Spacing.s12))
                }
            }
        },
    )
}

/** The foot of a record card: "Is this your layout?" above the household's controls, or none. */
private fun recordSectionFooter(
    section: PropertyRecordSection,
    household: PropertyHouseholdContent?,
    actions: HouseholdActions,
): (@Composable () -> Unit)? {
    val group = household?.groupForSection(section.id)
    val layout = household?.layoutForSection(section.id)
    if (group == null && layout == null) return null
    return {
        layout?.let { FloorPlanLayoutFooter(layout = it, actions = actions) }
        group?.let { HouseholdGroupFooter(group = it, section = section, actions = actions) }
    }
}

@Composable
private fun PropertyHero(
    address: PropertyAddress,
    renderGoogleMap: Boolean,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .pantopusShadow(PantopusElevations.sm, RoundedCornerShape(Radii.lg))
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .semantics {
                    contentDescription = "${address.line1}, ${address.line2}. Household" +
                        if (address.hasMapLocation) "" else ". Map unavailable"
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            Text(
                text = address.line1,
                style = PantopusTextStyle.h3,
                color = PantopusColors.appText,
            )
            Text(
                text = address.line2,
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
            HouseholdPill(modifier = Modifier.padding(top = Spacing.s1))
        }
        PropertyMapPreview(
            address = address,
            renderGoogleMap = renderGoogleMap,
            modifier =
                Modifier
                    .size(72.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg)),
        )
    }
}

@Composable
private fun PropertyMapPreview(
    address: PropertyAddress,
    renderGoogleMap: Boolean,
    modifier: Modifier = Modifier,
) {
    val latitude = address.latitude
    val longitude = address.longitude
    if (!address.hasMapLocation || latitude == null || longitude == null) {
        Column(
            modifier = modifier.background(PantopusColors.appSurfaceSunken).testTag("propertyDetails_mapUnavailable"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.MapPin,
                contentDescription = null,
                tint = PantopusColors.appTextMuted,
                modifier = Modifier.size(18.dp),
            )
            Text(
                text = "Map unavailable",
                style = PantopusTextStyle.caption,
                // A caption inside a fixed-size thumbnail: scaled up it could only be clipped ("Map unavail"), so it
                // keeps its base size; TalkBack reads it whole either way.
                fontSize = with(LocalDensity.current) { (MAP_PLACEHOLDER_TEXT_SP / fontScale).sp },
                color = PantopusColors.appTextSecondary,
                textAlign = TextAlign.Center,
            )
        }
        return
    }
    if (!renderGoogleMap) {
        StaticMapPreview(modifier = modifier.testTag("propertyDetails_staticMap"))
        return
    }

    val coordinate = remember(latitude, longitude) { LatLng(latitude, longitude) }
    val cameraState =
        rememberCameraPositionState {
            position = CameraPosition.fromLatLngZoom(coordinate, 16f)
        }
    val mapProperties = remember { MapProperties(isMyLocationEnabled = false) }
    val uiSettings =
        remember {
            MapUiSettings(
                compassEnabled = false,
                mapToolbarEnabled = false,
                myLocationButtonEnabled = false,
                rotationGesturesEnabled = false,
                scrollGesturesEnabled = false,
                tiltGesturesEnabled = false,
                zoomControlsEnabled = false,
                zoomGesturesEnabled = false,
            )
        }

    GoogleMap(
        modifier = modifier.testTag("propertyDetails_googleMap"),
        cameraPositionState = cameraState,
        properties = mapProperties,
        uiSettings = uiSettings,
    ) {
        val markerState = remember(coordinate) { MarkerState(position = coordinate) }
        MarkerComposable(
            keys = arrayOf<Any>("home"),
            state = markerState,
            anchor = androidx.compose.ui.geometry.Offset(0.5f, 0.5f),
        ) {
            HomePinDot()
        }
    }
}

@Composable
private fun StaticMapPreview(modifier: Modifier = Modifier) {
    Box(
        modifier =
            modifier
                .background(PantopusColors.primary25),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s6),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            repeat(3) {
                Box(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .height(6.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(PantopusColors.appSurface),
                )
            }
        }
        HomePinDot()
    }
}

@Composable
private fun HomePinDot() {
    Box(
        modifier =
            Modifier
                .size(26.dp)
                .pantopusShadow(PantopusElevations.sm, CircleShape)
                .clip(CircleShape)
                .background(PantopusColors.primary600)
                .border(2.dp, PantopusColors.appSurface, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Home,
            contentDescription = null,
            size = 13.dp,
            tint = PantopusColors.appTextInverse,
        )
    }
}

@Composable
private fun HouseholdPill(modifier: Modifier = Modifier) {
    Row(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.homeBg)
                .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                .semantics { contentDescription = "Household" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = PantopusIcon.Home, contentDescription = null, size = Radii.lg, tint = PantopusColors.home)
        Text(text = "Household", style = PantopusTextStyle.overline, color = PantopusColors.home)
    }
}

@Composable
private fun PropertySection(
    title: String,
    rows: List<PropertyFactRow>,
    note: String? = null,
    footer: (@Composable () -> Unit)? = null,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        SectionHeader(title)
        PropertyCard {
            rows.forEachIndexed { index, row ->
                DataRow(
                    label = row.label,
                    value = row.value,
                    sub = row.sub,
                    mono = row.mono,
                    mismatch = row.mismatch,
                    testTag = "propertyDetails_row_${row.id}",
                )
                if (index < rows.lastIndex) RowDivider()
            }
            footer?.invoke()
        }
        note?.let {
            Text(text = it, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
        }
    }
}

@Composable
private fun VerificationSection(sources: List<VerificationSource>) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        SectionHeader("Verification")
        PropertyCard {
            sources.forEachIndexed { index, source ->
                VerificationRow(source = source)
                if (index < sources.lastIndex) RowDivider()
            }
        }
    }
}

@Composable
private fun VerificationRow(source: VerificationSource) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s3, vertical = Spacing.s3)
                .semantics(mergeDescendants = true) {
                    contentDescription = "${source.title}, ${source.pill.label}. ${source.detail}"
                }
                .testTag("propertyDetails_source_${source.id}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                text = source.title,
                style = PantopusTextStyle.small,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
            SourcePill(text = source.pill.label, tone = source.pill.tone, icon = source.pill.icon)
        }
        Text(
            text = source.detail,
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
        )
    }
}

@Composable
private fun PropertyCard(content: @Composable () -> Unit) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .pantopusShadow(PantopusElevations.sm, RoundedCornerShape(Radii.lg))
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg)),
    ) {
        content()
    }
}

@Composable
private fun RowDivider() {
    HorizontalDivider(color = PantopusColors.appBorderSubtle, thickness = 1.dp)
}

@Composable
private fun MismatchBanner(data: MismatchBannerData) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.lg))
                .clickable { expanded = !expanded }
                .padding(Spacing.s3)
                .semantics {
                    role = Role.Button
                    contentDescription = "${data.summary} ${data.detail}"
                }
                .testTag("propertyDetails_mismatchBanner"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.Top,
    ) {
        Box(
            modifier =
                Modifier
                    .size(26.dp)
                    .clip(RoundedCornerShape(Radii.sm))
                    .background(PantopusColors.warningLight),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.AlertTriangle,
                contentDescription = null,
                size = 15.dp,
                tint = PantopusColors.warning,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(
                text = data.summary,
                style = PantopusTextStyle.small,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
            if (expanded) {
                Text(
                    text = data.detail,
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = Radii.xl,
            tint = PantopusColors.warning,
            modifier = Modifier.rotate(if (expanded) 90f else 0f),
        )
    }
}

@Composable
private fun StickyCorrectionButton(onRequestCorrection: () -> Unit) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 50.dp)
                .pantopusShadow(PantopusElevations.primary, RoundedCornerShape(Radii.lg))
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary600)
                .clickable(onClick = onRequestCorrection)
                .padding(horizontal = Spacing.s4)
                .semantics {
                    role = Role.Button
                    contentDescription = "Request correction"
                }
                .testTag("propertyDetails_requestCorrectionCTA"),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "Request correction",
            style = PantopusTextStyle.body,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextInverse,
        )
        Spacer(Modifier.size(Spacing.s2))
        PantopusIconImage(
            icon = PantopusIcon.ArrowRight,
            contentDescription = null,
            size = Radii.xl,
            tint = PantopusColors.appTextInverse,
        )
    }
}

@Composable
private fun LoadingBody(onBack: () -> Unit) {
    ContentDetailShell(
        title = "Property details",
        onBack = onBack,
        header = {
            Shimmer(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = Spacing.s4)
                        .height(220.dp)
                        .clip(RoundedCornerShape(Radii.lg)),
            )
        },
        body = {
            Column(
                modifier = Modifier.padding(horizontal = Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s5),
            ) {
                repeat(3) {
                    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                        Shimmer(modifier = Modifier.fillMaxWidth(0.38f).height(12.dp))
                        Shimmer(modifier = Modifier.fillMaxWidth().height(168.dp).clip(RoundedCornerShape(Radii.lg)))
                    }
                }
            }
        },
    )
}

@Composable
private fun ErrorBody(
    message: String,
    onBack: () -> Unit,
    onRetry: () -> Unit,
) {
    ContentDetailShell(
        title = "Property details",
        onBack = onBack,
        header = {},
        body = {
            Box(modifier = Modifier.fillMaxWidth().height(400.dp)) {
                EmptyState(
                    icon = PantopusIcon.AlertCircle,
                    headline = "Couldn't load property details",
                    subcopy = message,
                    ctaTitle = "Try again",
                    onCta = onRetry,
                )
            }
        },
    )
}

private const val MAP_PLACEHOLDER_TEXT_SP = 10f

/** The picked PDF's bytes, or null when it can't be opened, isn't a PDF or is over the server's 15 MB. */
private fun Context.pdfBytes(uri: Uri): ByteArray? =
    runCatching {
        contentResolver.openInputStream(uri)?.use { input ->
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
            var count = input.read(buffer)
            while (count >= 0 && out.size() <= MAX_DOCUMENT_BYTES) {
                out.write(buffer, 0, count)
                count = input.read(buffer)
            }
            out.toByteArray().takeIf {
                it.size in (PDF_MAGIC.size + 1)..MAX_DOCUMENT_BYTES && it.copyOfRange(0, PDF_MAGIC.size).contentEquals(PDF_MAGIC)
            }
        }
    }.getOrNull()

private const val MAX_DOCUMENT_BYTES = 15 * 1024 * 1024
private val PDF_MAGIC = "%PDF-".toByteArray(Charsets.US_ASCII)
