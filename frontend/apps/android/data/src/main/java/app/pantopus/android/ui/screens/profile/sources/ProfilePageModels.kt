package app.pantopus.android.ui.screens.profile.sources

import app.pantopus.android.data.api.models.profile.ProfileInCommonResponse

/*
 * The page as the app draws it (contract v1 §2–3), mapped from the server's answer by `ProfilePageMapper`. Everything
 * here is something this viewer may see: the server never sends what they may not (SPEC §4.2), so nothing here is
 * hidden by the app.
 */

/** Who the page was drawn for (contract §4). */
enum class ProfileView(
    val key: String,
) {
    Owner("owner"),
    Household("household"),
    Connection("connection"),
    Member("member"),
    Link("link"),
    ;

    companion object {
        /** An unknown view reads as the narrowest signed-in one. */
        fun fromApi(value: String?): ProfileView = entries.firstOrNull { it.key == value?.trim()?.lowercase() } ?: Member
    }
}

/** What a tap opens (contract §3.3); an unknown kind is null and the line draws without a tap. */
sealed interface ProfilePageLink {
    data class Tab(
        val key: String,
    ) : ProfilePageLink

    data object Record : ProfilePageLink

    /** The whole work circle (board 9; p2.6 `GET …/circle`). */
    data object Circle : ProfilePageLink

    /** Every Known-for line this viewer may read ("All 6 lines", P3.2 `GET …/known-for`). */
    data object KnownFor : ProfilePageLink

    /** The writer's sheet (P3.2 `GET …/known-for/write`). */
    data object KnownForWrite : ProfilePageLink

    data class Month(
        val month: String,
    ) : ProfilePageLink

    data class Piece(
        val id: String,
        /** Whose piece, when it isn't the page's own: a "With <owner>" piece a person signed (p2.5). */
        val userId: String? = null,
    ) : ProfilePageLink

    data class Business(
        val username: String,
    ) : ProfilePageLink

    data class Profile(
        val userId: String?,
        val username: String?,
    ) : ProfilePageLink

    data class Plan(
        val id: String,
    ) : ProfilePageLink

    data class Gig(
        val id: String,
    ) : ProfilePageLink

    data class SupportTrain(
        val id: String,
    ) : ProfilePageLink

    data class Posts(
        val userId: String,
    ) : ProfilePageLink

    data class Moments(
        val userId: String,
    ) : ProfilePageLink

    data class Url(
        val url: String,
        val site: String?,
    ) : ProfilePageLink

    /** A door (P3.3): today's conversation with the person, the door's sentence in the box, unsent. */
    data class Message(
        val userId: String,
        val text: String?,
    ) : ProfilePageLink

    /** Your own handshakes ("Met in person" on your page, P4.2 `GET /me/handshakes`). */
    data object Handshakes : ProfilePageLink

    /** "Send a card" (P3.3): today's card flow, to the person. */
    data class SendCard(
        val userId: String,
        val name: String?,
    ) : ProfilePageLink
}

/** "All 6 lines" and where it goes. */
data class ProfileMore(
    val text: String,
    val link: ProfilePageLink?,
)

/** The city, its clock and its sky (contract §2.1 `place`). */
data class ProfilePlace(
    val label: String,
    val time: String?,
    val zone: String?,
    /** "evening", or "evening_rain" when the city's weather is known (read by `profileSky`). */
    val sky: String?,
)

data class ProfilePageHeader(
    val userId: String,
    val username: String?,
    val name: String,
    val accountName: String?,
    val firstName: String,
    val headline: String?,
    val portraitUrl: String?,
    val seenAs: String?,
    val place: ProfilePlace?,
    val rings: ProfileRings,
    /** Their own picture for the top of the page, in the place of the sky; null draws the sky. */
    val cover: ProfileCover? = null,
)

/** The picture at the top of a profile: the whole of it ([url], its size) and the part chosen to show there. */
data class ProfileCover(
    val url: String,
    val width: Float,
    val height: Float,
    val frame: ProfileCoverPart,
)

/** A part of a picture, in shares of its width and height. */
data class ProfileCoverPart(
    val x: Float,
    val y: Float,
    val width: Float,
    val height: Float,
)

/** An action under the name (contract §2.4), in the server's order. */
sealed interface ProfilePageAction {
    data object Edit : ProfilePageAction

    data class PreviewAs(
        val views: List<ProfileView>,
        /** Phase 5: the server lists the distances too (`nearby` … `world`), so a preview at each can be chosen. */
        val distances: Boolean = false,
    ) : ProfilePageAction

    data class Share(
        val url: String?,
    ) : ProfilePageAction

    data class Connect(
        /** none · requested · incoming */
        val state: String,
    ) : ProfilePageAction

    data object Message : ProfilePageAction

    data class Call(
        val phone: String,
    ) : ProfilePageAction

    data class Email(
        val email: String,
    ) : ProfilePageAction

    data class LeaveCard(
        val note: String?,
    ) : ProfilePageAction

    /** "Shake hands" (P4.1): on your own page while you may, on someone's while you both may and haven't met. */
    data class Handshake(
        val text: String,
    ) : ProfilePageAction

    /** "Ask the record" (P5.3): a signed-in viewer other than the person, the person's switch on, no block. */
    data class Ask(
        val text: String,
    ) : ProfilePageAction
}

/** A line written about the person (contract §3.4). */
data class KnownForLine(
    val line: ProfileLine,
    val whoName: String?,
    val whoPortrait: String?,
    val whoDid: String?,
    val whoUserId: String?,
    val whenText: String?,
    /** P3.2: the line's id (the writer takes it back by it; the person shows, hides or puts it on top by it). */
    val id: String? = null,
    /** What it is tied to ("Tied to the piece Rebuilt a 1912 porch"); never a job's title. */
    val tiedTo: String? = null,
    /** The writer's own line (`mine.take_back`): they can take it back. Never says whether it is shown. */
    val mine: Boolean = false,
    /** The person's own view only: waiting | shown | hidden. */
    val status: String? = null,
    val onTop: Boolean = false,
)

/** "Write a line about Maria" (P3.2 Write): only for someone who shares a record with the person. */
data class KnownForWrite(
    val text: String,
    val leftThisYear: Int?,
    val of: Int?,
)

/** A door (contract §3.5). */
data class ProfileDoor(
    val key: String,
    val text: String,
    val note: String?,
    val link: ProfilePageLink?,
)

/** A card left for the person (P3.3): who left it (as their page shows them to the person), their words, the day. */
data class ProfileCard(
    val id: String,
    val fromName: String?,
    val fromUserId: String?,
    val fromUsername: String?,
    val fromPortraitUrl: String?,
    /** `GET /me/cards` only: the visitor's strongest line as their page shows it to the person. */
    val seenAs: String?,
    val text: String?,
    /** `YYYY-MM-DD` */
    val leftAt: String?,
    val writtenBack: Boolean,
) {
    val displayName: String get() = fromName ?: "Someone on Pantopus"
}

data class ShelfObject(
    val id: String,
    val pictureUrl: String?,
    val caption: String,
    /** The server's ink for the caption (`said`: the person's own words). */
    val ink: ProfileInk = ProfileInk.Said,
)

/** What hangs in a frame on the wall; a kind this app doesn't know isn't hung. */
enum class WallFrameKind(
    val key: String,
) {
    Picture("picture"),
    Letter("letter"),
    Certificate("certificate"),
    Rings("rings"),
}

/** One frame on "On Maria's wall": the app hangs it by its ink. */
data class WallFrame(
    val id: String,
    val kind: WallFrameKind,
    val ink: ProfileInk,
    val title: String,
    /** Under the ink's word on the label: "A paid job, signed by Dan Reyes". */
    val how: String?,
    /** The year, after the title. */
    val whenText: String?,
    val pictureUrl: String?,
    /** A letter's words, "Good through April 2028", "Since 2023". */
    val text: String?,
    /** A letter's writer. */
    val who: ProfileWho?,
    val link: ProfilePageLink?,
) {
    /** A picture or a letter without its own picture or words is an empty frame. */
    fun hasSomething(): Boolean =
        when (kind) {
            WallFrameKind.Picture -> pictureUrl != null
            WallFrameKind.Letter -> text != null
            WallFrameKind.Certificate, WallFrameKind.Rings -> true
        }

    /** "Tom Birch, hired Maria"; on a page opened by a link only what they did. */
    fun writer(): String = listOfNotNull(who?.name, who?.did).joinToString(", ")
}

/** A Get to know answer: the catalog key (the app owns the question) and the person's words. */
data class PromptLine(
    val key: String,
    val answer: String,
    val line: ProfileLine,
)

data class ProfileRow(
    val key: String,
    val title: String,
    val detail: String?,
    val link: ProfilePageLink?,
)

/** A skill on Work (contract §3.6). */
data class CanDoSkill(
    val name: String,
    val pieces: Int,
    val seen: Int,
    val signed: Int,
    val said: Int,
    val line: ProfileLine,
)

/** A piece of work (contract §3.6). */
data class WorkPiece(
    val id: String,
    val title: String,
    /** did | built | owns | null */
    val kind: String?,
    val whenText: String?,
    val coverUrl: String?,
    val photos: Int,
    val videos: Int,
    val documents: Int,
    val links: Int,
    val line: ProfileLine,
    /** Phase 2 (P2.1): the started and finished months (`YYYY-MM`), city and state, and pinned. */
    val fromMonth: String? = null,
    val toMonth: String? = null,
    val place: String? = null,
    val pinned: Boolean = false,
    /** The owner's view only (P2.1): a draft or a hidden piece reaches nobody else. */
    val draft: Boolean = false,
    val hidden: Boolean = false,
    /** The owner's view only: who sees it, anyone | members | connections. */
    val audience: String? = null,
    /** A piece this person signed on someone else's Work ("With Maria Kovács", p2.5): that owner's name. */
    val withName: String? = null,
    /** The signer's own view of such a piece: the tie, to take their name off (p2.5). */
    val tieId: String? = null,
) {
    /** The year the piece belongs to: its finished month, else its started month, else the year in its "when". */
    val year: Int?
        get() =
            (toMonth ?: fromMonth)?.take(YEAR_CHARS)?.toIntOrNull()
                ?: whenText?.let { Regex("""\b(\d{4})\b""").findAll(it).lastOrNull()?.value?.toIntOrNull() }

    /** The month in words without its year ("August"), for a list already split by year. */
    val monthWord: String?
        get() = whenText?.replace(Regex("""\s*\b\d{4}\b\s*"""), " ")?.trim()?.takeIf { it.isNotEmpty() }

    private companion object {
        const val YEAR_CHARS = 4
    }
}

/** A piece's dot on the work line (board 7). */
data class WorkDot(
    val pieceId: String,
    val year: Int,
    /** 0–11 */
    val month: Int,
    val ink: ProfileInk?,
)

/** One attachment on an opened piece (P2.2): a photo, a video or a document. */
data class PieceAttachment(
    val id: String,
    val kind: Kind,
    val url: String,
    val thumbnailUrl: String?,
    val title: String?,
    /** "Video · 48 seconds", "Document · PDF" */
    val detail: String?,
) {
    enum class Kind { Photo, Video, Document }
}

/** A link on a piece, read by the server into a card of words (P2.4, board 11): never a picture from the page. */
data class PieceLinkCard(
    /** The card's id on the piece (the owner proves a page by it); null on a card not saved yet. */
    val id: String? = null,
    val url: String,
    /** site | video | code | app | article | paper */
    val kind: String,
    val site: String?,
    val title: String?,
    val description: String?,
    val ink: ProfileInk,
    val how: String?,
    /** The owner's card only (p2.5): false for a page anyone can edit, which can never be proven. */
    val provable: Boolean? = null,
    /** The owner's card only, and only where the server can ask the link's site: signing in there proves the page. */
    val signIn: LinkSignIn? = null,
)

/** The other way to prove a page (board 11): signing in to the site it is on. */
data class LinkSignIn(
    /** "GitHub" */
    val name: String,
    /** "Sign in to GitHub" */
    val text: String,
    val note: String?,
    val termsText: String?,
    val termsUrl: String?,
)

/** One piece opened (board 8, contract §5 and P2.2). */
data class ProfilePieceDetail(
    val piece: WorkPiece,
    /** The person's own words, Said. */
    val description: ProfileLine?,
    /** Each source its own line: the job or plan (Seen), each signed credit (Signed), the person's words (Said). */
    val howWeKnow: List<ProfileLine>,
    val showsCan: List<String>,
    /** Photos and videos, in the person's order, for the pager. */
    val gallery: List<PieceAttachment>,
    /** Videos and documents, listed under "Attached". */
    val attached: List<PieceAttachment>,
    val links: List<PieceLinkCard>,
    /** What the person who hired them wrote (v1.2 review lines, with who and when). */
    val written: List<ProfileLine>,
    val keptOnce: String?,
    /** Every attachment in the person's order, photos included (the owner's editor keeps them by file id). */
    val attachments: List<PieceAttachment> = emptyList(),
    /** The owner's view only: their own part ("Lead carpenter") and "How this piece will show", as the server says. */
    val ownerRole: String? = null,
    val howItWillShow: List<String> = emptyList(),
    /** Who was on it (P2.5): signed credits and typed names for everyone; asks and "did not confirm" for the owner. */
    val credits: List<PieceCredit> = emptyList(),
    /** The owner only (p2.6): the person who hired them, when they can be asked now. */
    val suggested: List<SuggestedCredit> = emptyList(),
)

/** One person on a piece (P2.5): a person on Pantopus or a typed name, what they did, and where the credit stands. */
data class PieceCredit(
    val id: String,
    /** Null where this view may not name them: then [did] says what they did ("A painter"). */
    val name: String?,
    val did: String?,
    val userId: String?,
    val username: String?,
    val portraitUrl: String?,
    val typed: Boolean,
    val role: String?,
    /** with | led | learned_from | for */
    val relation: String,
    val ink: ProfileInk,
    val how: String?,
    /** signed | said | asked | did_not_confirm (the last two only the owner sees) */
    val status: String,
    /** The viewer's own signed credit (p2.7): their two choices; null on anyone else's. */
    val mine: TieChoices?,
)

/** A signer's two choices: the piece on their own Work, and their name on pages opened by a link. */
data class TieChoices(
    val showOnMyWork: Boolean,
    val showNameOnLinks: Boolean,
)

/** Someone the owner can ask right now (p2.6), with why ("who hired you"). */
data class SuggestedCredit(
    val userId: String,
    val name: String,
    val username: String?,
    val portraitUrl: String?,
    val relation: String,
    val role: String?,
    val why: String?,
)

/** Something another person asked this person to sign (P2.5 `GET /me/asks`). */
data class ProfileAsk(
    val id: String,
    /** credit | role */
    val kind: String,
    val fromName: String,
    val fromUserId: String?,
    val fromPortraitUrl: String?,
    val pieceId: String?,
    val pieceTitle: String?,
    val pieceWhen: String?,
    val pieceCoverUrl: String?,
    val role: String?,
    val relation: String?,
    /** A role at a business the person owns (p2.6): the business they confirm it for, and the years. */
    val businessName: String? = null,
    val whenText: String? = null,
)

/** A job done or a plan hosted that is not yet a piece (board 10's top): one tap starts a piece from it. */
data class PieceOffer(
    /** gig | plan */
    val kind: String,
    val id: String,
    /** For a job, the poster's words: shown only in the owner's banner, never put in the title field. */
    val title: String,
    val whenText: String?,
    val with: String?,
    val text: String,
)

/** `GET /me/pieces`: the owner's pieces (drafts and hidden ones included), the offers, and how many a link shows. */
data class OwnerPieces(
    val pieces: List<WorkPiece>,
    val offered: List<PieceOffer>,
    val shownOnLink: Int,
    val total: Int,
)

/** The line that proves a page is the person's (P2.4): put it in the page's title or description, then check. */
data class PieceProof(
    val line: String,
    val meta: String?,
    val how: String,
)

/** An owned thing: a business, a credential, a tool, with its badge. */
data class OwnsLine(
    val line: ProfileLine,
    val initials: String?,
    val pictureUrl: String?,
)

/** One block of a tab (contract §3.2), in the server's order. */
sealed interface ProfileBlock {
    val id: String
    val title: String?

    data class Lines(
        override val id: String,
        override val title: String?,
        val lines: List<ProfileLine>,
        val more: ProfileMore?,
    ) : ProfileBlock

    data class Says(
        override val id: String,
        override val title: String?,
        val line: ProfileLine,
    ) : ProfileBlock

    data class KnownFor(
        override val id: String,
        override val title: String?,
        val lines: List<KnownForLine>,
        val more: ProfileMore?,
        val write: KnownForWrite? = null,
    ) : ProfileBlock

    /** Known for with no shown line yet, for a viewer who may write one (`known_for_write`, p3.1). */
    data class KnownForWriteOnly(
        override val id: String,
        override val title: String?,
        val write: KnownForWrite,
    ) : ProfileBlock

    /**
     * The person's own page with every line about them hidden (`known_for_hidden`, #5955): the server's note where
     * Known for would be, and "Show or hide lines" back to the list. Only they see it.
     */
    data class KnownForHidden(
        override val id: String,
        override val title: String?,
        val text: String,
        val more: ProfileMore?,
    ) : ProfileBlock

    /** The person's own page: lines waiting for them to show or keep hidden (`lines_for_you`). */
    data class LinesForYou(
        override val id: String,
        override val title: String?,
        val lines: List<KnownForLine>,
    ) : ProfileBlock

    data class InCommon(
        override val id: String,
        override val title: String?,
        val body: ProfileInCommonResponse,
    ) : ProfileBlock

    data class Doors(
        override val id: String,
        override val title: String?,
        val doors: List<ProfileDoor>,
        val leaveCardText: String?,
        val leaveCardNote: String?,
        val signInNote: String?,
        /** The day (`YYYY-MM-DD`) this viewer left a card in the last 30 days, when they did. */
        val leaveCardLeftAt: String? = null,
    ) : ProfileBlock

    /** "Cards left for you" (P3.3): the person's own page only, while there are cards. */
    data class Cards(
        override val id: String,
        override val title: String?,
        val cards: List<ProfileCard>,
    ) : ProfileBlock

    data class Shelf(
        override val id: String,
        override val title: String?,
        val objects: List<ShelfObject>,
    ) : ProfileBlock

    /**
     * "On Maria's wall": what this viewer may see anyway, hung at the front of the first tab. Sent only to an app that
     * names `wall` in its parts, and empty only to the owner.
     */
    data class Wall(
        override val id: String,
        override val title: String?,
        /** dawn | day | evening | night: the time over the person's city, where this viewer sees the city; else day. */
        val light: String,
        val frames: List<WallFrame>,
        /** "All 9 pieces", opening Work. */
        val more: ProfileMore?,
        /** The owner alone: how the wall hangs, and the words in the empty place. */
        val note: String?,
        val add: String?,
    ) : ProfileBlock

    data class Prompts(
        override val id: String,
        override val title: String?,
        val prompts: List<PromptLine>,
    ) : ProfileBlock

    data class PinnedPosts(
        override val id: String,
        override val title: String?,
        val userId: String,
    ) : ProfileBlock

    data class Rows(
        override val id: String,
        override val title: String?,
        val rows: List<ProfileRow>,
    ) : ProfileBlock

    data class CanDo(
        override val id: String,
        override val title: String?,
        val subtitle: String?,
        val skills: List<CanDoSkill>,
    ) : ProfileBlock

    /** The work circle's card on Work (board 7; P2.6, p2.8): faces, the sentence, the three groups counted. */
    data class Circle(
        override val id: String,
        override val title: String?,
        val text: String?,
        val circle: ProfileCircle,
        /** Whether "Open the circle" opens the whole circle (`link.kind == circle`). */
        val opens: Boolean,
    ) : ProfileBlock

    /**
     * Something waiting for the owner in a part this app doesn't draw yet (an ask to sign, a line, a card): its words
     * and a link that opens it on pantopus.com (CONTRACT "On by default, and what a phone can't show yet").
     */
    data class Notice(
        override val id: String,
        override val title: String?,
        val text: String,
        val url: String,
        val site: String?,
    ) : ProfileBlock

    data class Pieces(
        override val id: String,
        override val title: String?,
        val pinned: Boolean,
        val subtitle: String?,
        val pieces: List<WorkPiece>,
        val more: ProfileMore?,
        /** The kinds a viewer can narrow the list to (board 7's All / Did / Built): `all`, `did`, `built`, `owns`. */
        val filters: List<String> = emptyList(),
    ) : ProfileBlock

    data class WorkRings(
        override val id: String,
        override val title: String?,
        val rings: ProfileRings,
        /** A dot a piece, at its year and month (0–11); its ink when the server sends it. */
        val dots: List<WorkDot>,
        val years: List<Pair<Int, Int>>,
    ) : ProfileBlock

    data class Owns(
        override val id: String,
        override val title: String?,
        val lines: List<OwnsLine>,
    ) : ProfileBlock

    data class RecordChart(
        override val id: String,
        override val title: String?,
        val subtitle: String?,
        val rings: ProfileRings,
        val lanes: Set<ProfileLane>,
        val note: String?,
    ) : ProfileBlock

    data class MoreCloser(
        override val id: String,
        override val title: String?,
        val text: String,
        val connect: Boolean,
    ) : ProfileBlock
}

data class ProfilePageTab(
    /** person | work | record */
    val key: String,
    val title: String,
    val blocks: List<ProfileBlock>,
)

/** The whole page for one viewer. */
data class ProfilePage(
    val view: ProfileView,
    val listed: Boolean,
    val header: ProfilePageHeader,
    val summary: ProfileSummary,
    val tabs: List<ProfilePageTab>,
    val actions: List<ProfilePageAction>,
    val footer: String?,
    val previewAs: ProfileView?,
    /** The owner's preview as the server named it (`link`, `member`, `connection`, or a distance such as `nearby`). */
    val previewKey: String? = null,
    /** When this copy was read: a read that brings the same page is still a new one, for pictures to try again. */
    val readAt: Long = 0,
) {
    val isOwner: Boolean get() = view == ProfileView.Owner && previewAs == null
}

/** One month of the rings, opened (board 13, contract §5). */
data class ProfileMonth(
    val month: String,
    val title: String,
    val subtitle: String?,
    val lines: List<ProfileLine>,
)

/** The work circle (P2.6, p2.8): three groups and who hired the person, counted. */
data class ProfileCircle(
    val groups: List<CircleGroup>,
    val hiredBy: ProfileLine?,
) {
    fun group(key: String): CircleGroup? = groups.firstOrNull { it.key == key && (it.people.isNotEmpty() || it.count > 0) }
}

/** One group: `taught_or_led`, `works_beside` or `learned_from`; [count] is all of them, [people] at most six. */
data class CircleGroup(
    val key: String,
    val title: String,
    val count: Int,
    val people: List<CirclePerson>,
)

/**
 * Someone in the circle: a person (a round face), a business on Pantopus (a square badge) or a typed school or place
 * (p2.8 `kind`). [name] is null where this view may not name them; [did] then says what they did.
 */
data class CirclePerson(
    val name: String?,
    val userId: String?,
    val username: String?,
    val portraitUrl: String?,
    val did: String?,
    val signed: Boolean,
    val sharedPieces: Int,
    /** person | business | place */
    val kind: String,
) {
    /** The ink in a word, written under every face: "Signed" for a tie both sides confirmed, else "Said". */
    val inkWord: String get() = if (signed) "Signed" else "Said"

    val shownName: String get() = name ?: did ?: "Someone"

    /** For TalkBack: name, what they did, the ink and how many pieces the two share. */
    val spoken: String
        get() {
            val together = if (sharedPieces == 1) "1 piece together" else "$sharedPieces pieces together"
            return listOfNotNull(shownName, did.takeIf { name != null }, inkWord, together.takeIf { sharedPieces > 0 }).joinToString(", ")
        }
}

/** A role or school's fields for `POST` / `PATCH /me/roles` (P2.6). */
data class RoleFields(
    val title: String,
    /** worked | learned */
    val relation: String,
    /** `YYYY-MM` */
    val from: String,
    /** `YYYY-MM`, or null for now */
    val to: String?,
    val businessUserId: String? = null,
    val placeName: String? = null,
)
