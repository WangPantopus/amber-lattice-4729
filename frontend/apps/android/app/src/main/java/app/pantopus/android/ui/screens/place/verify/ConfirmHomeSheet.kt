package app.pantopus.android.ui.screens.place.verify

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.homes.HomeVerifyOptions
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.place.components.PlaceChevron
import app.pantopus.android.ui.screens.place.components.PlaceTileTone
import app.pantopus.android.ui.screens.place.components.placeCard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/*
 * Confirming a home without documents (VERIFY2, `~/pantopus-home-verify/SPEC-2.md`): the verify sheet with one main
 * button, the ways left after a check that didn't match, and the page for someone who keeps their address private. All
 * of it is drawn only for an answer with `version: 2` ([HomeVerifyOptions.confirmsWithoutDocuments]).
 */

/** One way to confirm, with the words of SPEC-2 section 4 (the landlord and mail rows keep today's). */
private data class ConfirmWay(
    val method: PlaceVerifyMethod,
    val icon: PantopusIcon,
    val label: String,
    val sub: String,
    val tone: PlaceTileTone = PlaceTileTone.SKY,
)

private val CONFIRM_WAYS =
    listOf(
        ConfirmWay(
            PlaceVerifyMethod.PHONE,
            PantopusIcon.Smartphone,
            "Use my phone",
            "We text a code, then check that your name, number and address belong together.",
        ),
        ConfirmWay(
            PlaceVerifyMethod.ID,
            PantopusIcon.IdCard,
            "Use my ID",
            "A photo of your ID and a selfie. Your ID needs to show this address.",
        ),
        ConfirmWay(
            PlaceVerifyMethod.LOCATION,
            PantopusIcon.MapPin,
            "I'm at home now",
            "We check your phone's location once, and once more on another night.",
        ),
        ConfirmWay(PlaceVerifyMethod.DOCUMENT, PantopusIcon.Camera, "Use a bill or lease", "It needs your name and this address."),
        ConfirmWay(
            PlaceVerifyMethod.LANDLORD,
            PlaceVerifyMethod.LANDLORD.icon,
            PlaceVerifyMethod.LANDLORD.label,
            PlaceVerifyMethod.LANDLORD.sub,
            PlaceTileTone.MUTED,
        ),
        ConfirmWay(
            PlaceVerifyMethod.MAIL,
            PantopusIcon.Mail,
            "Mail me a code",
            "A postcard to this home. It arrives in about a week.",
            PlaceTileTone.MUTED,
        ),
    )

/** The ways open now that this build knows, in the server's order; ids it doesn't know are left out. */
private fun confirmWays(
    options: HomeVerifyOptions?,
    except: PlaceVerifyMethod? = null,
): List<ConfirmWay> =
    options
        ?.options
        .orEmpty()
        .filter { it.available }
        .mapNotNull { option -> PlaceVerifyMethod.fromOption(option.id) }
        .distinct()
        .filter { it != except }
        .mapNotNull { method -> CONFIRM_WAYS.firstOrNull { it.method == method } }

/** "Confirm you live here": one main button for the first way open, the other ways under it, and the private address link. */
@Composable
@Suppress("LongParameterList")
internal fun ConfirmHomeSheetContent(
    address: String,
    options: HomeVerifyOptions,
    documentInReview: Boolean,
    onStart: (PlaceVerifyMethod) -> Unit,
    onDismiss: () -> Unit,
    onOpenDocumentStatus: (() -> Unit)?,
) {
    val inReview = documentInReview || options.option("document")?.reason == "IN_REVIEW"
    val primary =
        options.primary
            ?.let(PlaceVerifyMethod::fromOption)
            ?.takeIf { options.available(it.slug) != null && !(it == PlaceVerifyMethod.DOCUMENT && inReview) }
    val ways = confirmWays(options, except = primary).filter { it.method != PlaceVerifyMethod.DOCUMENT || !inReview }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 4.dp)
                .testTag("place.verifySheet.confirm"),
    ) {
        VerifySheetHeader("Confirm you live here", address, onDismiss)
        Text(
            "It takes about a minute. We check your name and this address against records, only when you ask.",
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.padding(bottom = 18.dp),
        )
        if (primary != null) {
            PrimaryButton(
                title = "Confirm I live here",
                onClick = { onStart(primary) },
                modifier = Modifier.fillMaxWidth().testTag("place.verifySheet.main"),
            )
            Spacer(modifier = Modifier.height(22.dp))
        }
        if (ways.isNotEmpty() || inReview) {
            VerifyOverline("Other ways to confirm")
            Column(modifier = Modifier.fillMaxWidth().placeCard()) {
                if (inReview) {
                    DocumentReviewRow(onOpenDocumentStatus)
                    if (ways.isNotEmpty()) VerifyDivider()
                }
                ConfirmWayRows(ways, "place.verifySheet", onStart)
            }
            Spacer(modifier = Modifier.height(8.dp))
        }
        Text(
            PlaceVerifyMethod.PRIVATE_ADDRESS.label,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
            textAlign = TextAlign.Center,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button) { onStart(PlaceVerifyMethod.PRIVATE_ADDRESS) }
                    .padding(vertical = 14.dp)
                    .testTag("place.verifySheet.privateAddress"),
        )
        Spacer(modifier = Modifier.height(16.dp))
    }
}

@Composable
private fun ConfirmWayRows(
    ways: List<ConfirmWay>,
    tag: String,
    onOpen: (PlaceVerifyMethod) -> Unit,
) {
    ways.forEachIndexed { i, way ->
        Box(modifier = Modifier.clickable(role = Role.Button) { onOpen(way.method) }.testTag("$tag.${way.method.slug}")) {
            VerifyRow(way.icon, way.label, way.sub, way.tone, trailing = { PlaceChevron() }, subLineHeight = 17.sp)
        }
        if (i < ways.lastIndex) VerifyDivider()
    }
}

/** The other ways as one card, on a check's own page; nothing when none is open. */
@Composable
internal fun ConfirmWaysCard(
    options: HomeVerifyOptions?,
    except: PlaceVerifyMethod,
    onOpen: (PlaceVerifyMethod) -> Unit,
) {
    val ways = confirmWays(options, except)
    if (ways.isEmpty()) return
    VerifyOverline("Other ways to confirm")
    Column(modifier = Modifier.fillMaxWidth().placeCard()) { ConfirmWayRows(ways, "fastCheck.other", onOpen) }
}

/**
 * A check that didn't match, the same page and words for every check: never "failed", and never which part missed. The
 * ways left are under it; [retry] is the check's own "Try again" where another reading can help.
 */
@Composable
@Suppress("LongParameterList")
internal fun NotConfirmedPage(
    title: String,
    options: HomeVerifyOptions?,
    except: PlaceVerifyMethod,
    onDone: () -> Unit,
    onOpenMethod: (PlaceVerifyMethod) -> Unit,
    modifier: Modifier = Modifier,
    retry: (@Composable ColumnScope.() -> Unit)? = null,
) {
    FastCheckPage(
        title = title,
        onBack = onDone,
        modifier = modifier,
        footer = {
            retry?.invoke(this)
            FastCheckTextButton("Not now", "fastCheck.notNow", onDone)
        },
    ) {
        FastCheckHeadline("We couldn't confirm this automatically")
        FastCheckBody(
            "That's common after a move, on a family phone plan, or when your ID shows an older address. Nothing changed. " +
                "Pick another way.",
        )
        ConfirmWaysCard(options, except, onOpenMethod)
    }
}

/** "I need to keep my address private": words only. Nothing is recorded and nothing is asked of the server. */
@Composable
fun PrivateAddressScreen(onBack: () -> Unit) {
    FastCheckPage(title = "", onBack = onBack, footer = null, modifier = Modifier.testTag("privateAddress")) {
        FastCheckHeadline("Keeping your address private")
        FastCheckBody(
            "Some people need their address kept out of records checks, for example in an address confidentiality program. " +
                "Don't use the phone, ID or location checks.",
        )
        FastCheckBody("A lease or bill reviewed by a person works, with account numbers covered.")
        FastCheckBody("You can also write to help@pantopus.com. You don't have to tell us why.")
    }
}
