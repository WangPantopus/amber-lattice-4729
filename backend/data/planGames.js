'use strict';

/**
 * Games for the watch-party composer (board H2): the Seahawks, Trail Blazers,
 * Timbers, Huskies, Ducks and Cougars, kept by hand from each team's official
 * schedule. A game is listed only once its start time is set on the official
 * schedule (TBD/TBA games stay out). `ends_at` is an estimate for a watch party:
 * NFL 3 h 15 min, NBA 2 h 30 min, MLS 2 h, college football 3 h 30 min.
 *
 * Checked 2026-11-30 against:
 *   Seahawks       https://www.seahawks.com/schedule/
 *                  (and https://www.nfl.com/schedules/2026/by-team/seattle-seahawks)
 *   Trail Blazers  https://www.nba.com/blazers/schedule
 *                  (and the NBA's league schedule, https://www.nba.com/schedule)
 *   Timbers        https://www.timbers.com/schedule/
 *                  (and the MLS match data behind it, https://stats-api.mlssoccer.com)
 *   Huskies        https://gohuskies.com/sports/football/schedule
 *   Ducks          https://goducks.com/sports/football/schedule
 *   Cougars        https://wsucougars.com/sports/football/schedule
 *   College times also match each opponent's official schedule page.
 * The list covers games through Dec 31; check again before Dec 17 so the 14-day window
 * stays full, and weekly until then to catch flexed NFL times and changed NBA times. Not
 * listed for lack of a set time (at the last check): the second of the two Blazers games
 * the NBA adds after NBA Cup group play (it follows the Dec 5 quarterfinal), and bowl and
 * College Football Playoff games (none on the three schools' pages yet). The Timbers'
 * season ended in Round One of the playoffs on Nov 28. Still to add in the next full
 * refresh: Seahawks at Panthers (Jan 3), Seahawks at Rams (week 18, time not set) and the
 * Blazers' games from January.
 *
 * To add games: append rows with the official page as `source`, times in UTC (Pacific is
 * UTC-7 until Nov 1, 2026, then UTC-8 until Mar 14, 2027). GET /api/plans/games serves the
 * ones that start within 14 days and have at least 30 minutes left, and only to people
 * whose home, saved place or location is near the team's home venue (TEAMS below, see
 * services/plans/planGames.js); everyone else gets the plain invitation. A new team needs
 * a TEAMS entry too.
 */

const CHECKED_AT = '2026-11-30';

// Each team's home venue (approximate coordinates), for the distance filter.
const TEAMS = {
  seahawks: { venue: 'Lumen Field, Seattle', latitude: 47.5952, longitude: -122.3316 },
  trail_blazers: { venue: 'Moda Center, Portland', latitude: 45.5316, longitude: -122.6668 },
  timbers: { venue: 'Providence Park, Portland', latitude: 45.5215, longitude: -122.6917 },
  huskies: { venue: 'Husky Stadium, Seattle', latitude: 47.6503, longitude: -122.3016 },
  ducks: { venue: 'Autzen Stadium, Eugene', latitude: 44.0583, longitude: -123.0685 },
  cougars: { venue: 'Martin Stadium, Pullman', latitude: 46.7319, longitude: -117.1601 },
};

const GAMES = [
  { id: 'blazers-2026-12-01-min', team: 'trail_blazers', label: 'Blazers', opponent: 'Timberwolves', home: true,
    starts_at: '2026-12-02T04:00:00Z', ends_at: '2026-12-02T06:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2026-12-03-uta', team: 'trail_blazers', label: 'Blazers', opponent: 'Jazz', home: true,
    starts_at: '2026-12-04T03:00:00Z', ends_at: '2026-12-04T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2026-12-05-mem', team: 'trail_blazers', label: 'Blazers', opponent: 'Grizzlies', home: true,
    starts_at: '2026-12-06T03:00:00Z', ends_at: '2026-12-06T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'seahawks-2026-12-07-dal', team: 'seahawks', label: 'Seahawks', opponent: 'Cowboys', home: true,
    starts_at: '2026-12-08T01:15:00Z', ends_at: '2026-12-08T04:30:00Z', source: 'https://www.seahawks.com/schedule/' },
  { id: 'blazers-2026-12-12-atl', team: 'trail_blazers', label: 'Blazers', opponent: 'Hawks', home: true,
    starts_at: '2026-12-13T03:00:00Z', ends_at: '2026-12-13T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'seahawks-2026-12-13-nyg', team: 'seahawks', label: 'Seahawks', opponent: 'Giants', home: true,
    starts_at: '2026-12-13T21:25:00Z', ends_at: '2026-12-14T00:40:00Z', source: 'https://www.seahawks.com/schedule/' },
  { id: 'blazers-2026-12-15-den', team: 'trail_blazers', label: 'Blazers', opponent: 'Nuggets', home: true,
    starts_at: '2026-12-16T04:00:00Z', ends_at: '2026-12-16T06:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2026-12-17-ind', team: 'trail_blazers', label: 'Blazers', opponent: 'Pacers', home: false,
    starts_at: '2026-12-18T00:00:00Z', ends_at: '2026-12-18T02:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'seahawks-2026-12-19-phi', team: 'seahawks', label: 'Seahawks', opponent: 'Eagles', home: false,
    starts_at: '2026-12-19T22:00:00Z', ends_at: '2026-12-20T01:15:00Z', source: 'https://www.seahawks.com/schedule/' },
  { id: 'blazers-2026-12-19-cha', team: 'trail_blazers', label: 'Blazers', opponent: 'Hornets', home: false,
    starts_at: '2026-12-19T23:00:00Z', ends_at: '2026-12-20T01:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2026-12-21-bkn', team: 'trail_blazers', label: 'Blazers', opponent: 'Nets', home: false,
    starts_at: '2026-12-22T00:30:00Z', ends_at: '2026-12-22T03:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2026-12-23-bos', team: 'trail_blazers', label: 'Blazers', opponent: 'Celtics', home: false,
    starts_at: '2026-12-24T00:30:00Z', ends_at: '2026-12-24T03:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'seahawks-2026-12-25-lar', team: 'seahawks', label: 'Seahawks', opponent: 'Rams', home: true,
    starts_at: '2026-12-26T01:15:00Z', ends_at: '2026-12-26T04:30:00Z', source: 'https://www.seahawks.com/schedule/' },
  { id: 'blazers-2026-12-26-was', team: 'trail_blazers', label: 'Blazers', opponent: 'Wizards', home: false,
    starts_at: '2026-12-26T18:00:00Z', ends_at: '2026-12-26T20:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2026-12-27-det', team: 'trail_blazers', label: 'Blazers', opponent: 'Pistons', home: false,
    starts_at: '2026-12-28T00:00:00Z', ends_at: '2026-12-28T02:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2026-12-29-bkn', team: 'trail_blazers', label: 'Blazers', opponent: 'Nets', home: true,
    starts_at: '2026-12-30T03:00:00Z', ends_at: '2026-12-30T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
];

module.exports = { CHECKED_AT, GAMES, TEAMS };
