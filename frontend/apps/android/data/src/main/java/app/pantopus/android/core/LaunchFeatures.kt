package app.pantopus.android.core

import androidx.annotation.VisibleForTesting
import app.pantopus.android.data.BuildConfig

/**
 * A feature cut from the first launch (founder direction, 2026-09-27). The
 * [key] is shared with the web app, the backend and iOS.
 */
enum class LaunchFeature(
    val key: String,
) {
    /** 1. Beacon and creator tools: publisher pages, following publishers, updates and media, audience management, creator inbox, membership tiers and restricted content. */
    BEACON("beacon"),

    /** 2. Personas and identity switching: public personas, Beacon identity and switching between profiles. */
    PERSONAS("personas"),

    /** 3. Marketplace: listings, search, offers, trades and buyer–seller chat. */
    MARKETPLACE("marketplace"),

    /** 4. Open Gigs marketplace: posting any task for bids, competitive bidding, unrestricted categories and broad provider search. */
    OPEN_GIGS("open_gigs"),

    /** 5. Public scheduling for general businesses: booking pages, appointment types, shared resources and team scheduling. */
    PUBLIC_SCHEDULING("public_scheduling"),

    /** 6. General business directory: browsing and searching all businesses. */
    BUSINESS_DIRECTORY("business_directory"),

    /** 7. Household extras: polls, package tracking, the separate pet section, the general family calendar and full bill management. */
    HOUSEHOLD_EXTRAS("household_extras"),

    /** 8. Mail extras: personal and ceremonial letters, e-signing, the community mail stream and event invitations by mail. */
    MAIL_EXTRAS("mail_extras"),

    /** 9. Support Train gift funds: no app can take a contribution yet. */
    GIFT_FUNDS("gift_funds"),

    /**
     * 10. Mailbox (founder decision, 2026-10-09): received mail, My Mail Day, the vault, vacation hold, mail search
     * and mail notifications. While it is off the Mail tab is Messages. Address verification by postcard stays.
     */
    MAILBOX("mailbox"),

    /**
     * 11. The Pulse redesign (founder decision, 2026-10-15, pausing the Pulse build): Pulse and Plans as tabs, the
     * quiet-state card and top menu on Pulse, the 12 topic chips and topic mutes, post status words and the asker's
     * Keep open / Close. While it is off the app is the October 13 app: four tabs (Place · Today · Nearby · Messages),
     * Pulse opens from Nearby, and the feed and post page are the October 13 ones. Crime and suspicion Heads-ups stay
     * refused and businesses get no feed compose button either way.
     */
    PULSE_REDESIGN("pulse_redesign"),

    /**
     * 12. Christmas cards (founder decision, 2026-10-30): "Send a Christmas card" at the top of Me in the Mailbox, the
     * five steps that send one card a day (the last, Look it over, shows it as the other person will see it), and
     * today's card. It needs [MAILBOX] on too. Cards that arrive draw as cards whenever the server sends them.
     */
    HOLIDAY_CARDS("holiday_cards"),

    /**
     * 13. The Christmas card on the table (founder decision, 2026-11-06): a card opens full screen on its own table, in
     * its own light, with the real envelope, wax seal and paper; sharing it; and sending one by link. It needs [MAILBOX]
     * and [HOLIDAY_CARDS] on too. With it off, cards look and work as they did.
     */
    CARD_TABLE("card_table"),

    /**
     * 14. A card's own photo and voice greeting (the founder's memories plan of 2026-11-02, built switched off on
     * 2026-11-10): "Add a photo" and "Record a greeting" on Write on the back, shown only when `GET /api/mailbox/cards`
     * also says `media.photo.usable` / `media.voice.usable`. It needs [MAILBOX] on too. Cards already delivered keep
     * their photo and greeting for their reader with it off.
     */
    HOLIDAY_CARD_MEMORIES("holiday_card_memories"),

    /**
     * 15. The profile with sources (founder decision, 2026-11-23; SPEC phase 1): a person's profile drawn from the
     * server's blocks (`GET /api/profile-page`), the Record tab with the full rings, the outer ring on avatars and the
     * share sheet with parts. ON BY DEFAULT (the founder, 2026-11-25: "if they are built and merged they should be
     * available"; SPEC rule 4.12): only a build that lists `-profile_sources` turns it off. While the server answers
     * 404 (its emergency off) the app keeps today's profile.
     */
    PROFILE_SOURCES("profile_sources"),
}

/** Built, merged and on for everyone; a build turns one off only by listing `-<key>`. Above [LaunchFeatures], so it exists before the build's set is read. */
private val ON_BY_DEFAULT = setOf(LaunchFeature.PROFILE_SOURCES)

/**
 * Read-only switches for the features cut from the first launch. They are
 * hidden, not deleted: a feature is OFF unless its key is listed in the
 * `PANTOPUS_LAUNCH_FEATURES` build value (comma-separated, or "all"), read
 * from `.env` or the environment at build time like the other BuildConfig
 * values. A feature in [ON_BY_DEFAULT] is ON unless the value lists it with a
 * leading minus (`-profile_sources`).
 */
object LaunchFeatures {
    private val enabledFeatures: Set<LaunchFeature> = parse(BuildConfig.PANTOPUS_LAUNCH_FEATURES)

    /** Unit tests only: replaces the build's set while non-null. */
    @VisibleForTesting
    @Volatile
    var overrideForTesting: Set<LaunchFeature>? = null

    fun isEnabled(feature: LaunchFeature): Boolean = (overrideForTesting ?: enabledFeatures).contains(feature)

    val beacon: Boolean get() = isEnabled(LaunchFeature.BEACON)
    val personas: Boolean get() = isEnabled(LaunchFeature.PERSONAS)
    val marketplace: Boolean get() = isEnabled(LaunchFeature.MARKETPLACE)
    val openGigs: Boolean get() = isEnabled(LaunchFeature.OPEN_GIGS)
    val publicScheduling: Boolean get() = isEnabled(LaunchFeature.PUBLIC_SCHEDULING)
    val businessDirectory: Boolean get() = isEnabled(LaunchFeature.BUSINESS_DIRECTORY)
    val householdExtras: Boolean get() = isEnabled(LaunchFeature.HOUSEHOLD_EXTRAS)
    val mailExtras: Boolean get() = isEnabled(LaunchFeature.MAIL_EXTRAS)
    val giftFunds: Boolean get() = isEnabled(LaunchFeature.GIFT_FUNDS)
    val mailbox: Boolean get() = isEnabled(LaunchFeature.MAILBOX)
    val pulseRedesign: Boolean get() = isEnabled(LaunchFeature.PULSE_REDESIGN)
    val holidayCards: Boolean get() = isEnabled(LaunchFeature.HOLIDAY_CARDS)
    val cardTable: Boolean get() = isEnabled(LaunchFeature.CARD_TABLE) && mailbox && holidayCards
    val holidayCardMemories: Boolean get() = isEnabled(LaunchFeature.HOLIDAY_CARD_MEMORIES) && mailbox
    val profileSources: Boolean get() = isEnabled(LaunchFeature.PROFILE_SOURCES)

    /** Parses a comma-separated key list ("all" enables every feature; "-key" turns an on-by-default one off). */
    fun parse(raw: String?): Set<LaunchFeature> {
        val listed =
            raw
                .orEmpty()
                .split(',')
                .map { it.trim().lowercase() }
                .filter { it.isNotEmpty() }
        if ("all" in listed) return LaunchFeature.entries.toSet()
        val off = listed.filter { it.startsWith("-") }.map { it.drop(1) }.toSet()
        return LaunchFeature.entries.filter { (it.key in listed || it in ON_BY_DEFAULT) && it.key !in off }.toSet()
    }
}
