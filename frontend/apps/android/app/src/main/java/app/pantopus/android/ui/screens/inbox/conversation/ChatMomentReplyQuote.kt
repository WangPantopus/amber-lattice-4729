@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.moments.MomentOpenHolder
import app.pantopus.android.ui.screens.moments.components.MomentCardBackground
import app.pantopus.android.ui.screens.moments.components.MomentImages
import app.pantopus.android.ui.screens.moments.components.momentCardGradient
import app.pantopus.android.ui.screens.moments.components.rememberMomentImage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/**
 * The Moment a message replies to (Pantopus Moments contract "Chat"): the line ("Replied to your Moment") and a small
 * picture of it above the bubble, on the bubble's side, or "Moment ended" with no picture once it has. While Moments
 * is on, a tap opens that Moment in the viewer; one that turns out to have ended says so here instead.
 */
@Composable
internal fun MomentReplyQuote(
    quote: ChatMomentQuote,
    outgoing: Boolean,
) {
    var gone by remember(quote.momentId) { mutableStateOf(false) }
    val ended = quote.ended || gone
    val open = MomentOpenHolder.current?.takeIf { !ended }
    Column(
        modifier =
            Modifier
                .padding(bottom = Spacing.s1)
                .then(
                    if (open != null) {
                        Modifier.clickable(onClickLabel = "Open the Moment", role = Role.Button) { open(quote.momentId) { gone = true } }
                    } else {
                        Modifier
                    },
                ).testTag("chat.momentQuote")
                .semantics(mergeDescendants = true) {},
        horizontalAlignment = if (outgoing) Alignment.End else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(
            text = if (gone) "Moment ended" else quote.label,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
        )
        val excerpt = quote.excerpt
        if (!ended && quote.kind == "text" && excerpt != null) {
            // A live text card: its own color with its first words, two lines at most, as wide as its words (v3.2).
            Text(
                text = excerpt,
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                lineHeight = 17.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier =
                    Modifier
                        .widthIn(max = 200.dp)
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .momentCardGradient(MomentCardBackground.fromWire(quote.background))
                        .padding(horizontal = 10.dp, vertical = Spacing.s2),
            )
        } else if (!ended) {
            Box(
                modifier =
                    Modifier
                        .size(width = 60.dp, height = 80.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(MomentCardBackground.fromWire(quote.background).top),
                contentAlignment = Alignment.Center,
            ) {
                // A text card has no picture: its mark on the card's color (teal from a server that doesn't say).
                PantopusIconImage(icon = PantopusIcon.CircleDashed, contentDescription = null, size = 22.dp, tint = Color.White)
                // The picture's link is signed and short-lived: memory only, never the image cache on disk.
                rememberMomentImage(quote.thumbUrl, MomentImages.thumbKey(quote.momentId))?.let { picture ->
                    AsyncImage(
                        model = picture,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.matchParentSize(),
                    )
                }
            }
        }
    }
}
