'use strict';

/**
 * Games for the watch-party composer (board H2): the Seahawks, Trail Blazers,
 * Timbers, Huskies, Ducks and Cougars, kept by hand from each team's official
 * schedule. A game is listed only once its start time is set on the official
 * schedule (TBD/TBA games stay out). `ends_at` is an estimate for a watch party:
 * NFL 3 h 15 min, NBA 2 h 30 min, MLS 2 h, college football 3 h 30 min.
 *
 * Checked 2026-12-17 against:
 *   Seahawks       https://www.seahawks.com/schedule/
 *                  (and https://www.nfl.com/schedules/2026/by-team/seattle-seahawks)
 *   Trail Blazers  https://www.nba.com/blazers/schedule
 *                  (and the NBA's league schedule, https://www.nba.com/schedule)
 *   Timbers        https://www.timbers.com/schedule/
 *                  (and the MLS match data behind it, https://stats-api.mlssoccer.com)
 *   Huskies        https://gohuskies.com/sports/football/schedule
 *   Ducks          https://goducks.com/sports/football/schedule
 *   Cougars        https://wsucougars.com/sports/football/schedule
 *   College times also match each opponent's official schedule page (bowls:
 *   https://thesundevils.com/sports/football/schedule, https://uhcougars.com/sports/football/schedule).
 * The list covers games through Feb 28, 2027; check again before Feb 14, 2027 so the 14-day
 * window stays full, and weekly until then to catch flexed NFL times and changed NBA times.
 * Bowls are neutral-site games (`home: false`). Not listed for lack of a set time (at the
 * last check): Seahawks at Rams (week 18, set after week 17), any Seahawks playoff games,
 * and any College Football Playoff games (the Huskies and Ducks are in bowls; the Cougars
 * have no bowl game on their page). The Timbers' 2026 season ended on Nov 28; their 2027
 * games through Feb 28 are listed.
 *
 * To add games: append rows with the official page as `source`, times in UTC (Pacific is
 * UTC-7 until Nov 1, 2026, then UTC-8 until Mar 14, 2027). GET /api/plans/games serves the
 * ones that start within 14 days and have at least 30 minutes left, and only to people
 * whose home, saved place or location is near the team's home venue (TEAMS below, see
 * services/plans/planGames.js); everyone else gets the plain invitation. A new team needs
 * a TEAMS entry too.
 */

const CHECKED_AT = '2026-12-17';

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
  { id: 'blazers-2026-12-17-ind', team: 'trail_blazers', label: 'Blazers', opponent: 'Pacers', home: false,
    starts_at: '2026-12-18T00:00:00Z', ends_at: '2026-12-18T02:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'seahawks-2026-12-19-phi', team: 'seahawks', label: 'Seahawks', opponent: 'Eagles', home: false,
    starts_at: '2026-12-19T22:00:00Z', ends_at: '2026-12-20T01:15:00Z', source: 'https://www.seahawks.com/schedule/' },
  { id: 'blazers-2026-12-19-cha', team: 'trail_blazers', label: 'Blazers', opponent: 'Hornets', home: false,
    starts_at: '2026-12-19T23:00:00Z', ends_at: '2026-12-20T01:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2026-12-21-bkn', team: 'trail_blazers', label: 'Blazers', opponent: 'Nets', home: false,
    starts_at: '2026-12-22T00:30:00Z', ends_at: '2026-12-22T03:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'huskies-2026-12-22-asu', team: 'huskies', label: 'Huskies', opponent: 'Arizona State', home: false,
    starts_at: '2026-12-23T01:30:00Z', ends_at: '2026-12-23T05:00:00Z', source: 'https://gohuskies.com/sports/football/schedule' },
  { id: 'blazers-2026-12-23-bos', team: 'trail_blazers', label: 'Blazers', opponent: 'Celtics', home: false,
    starts_at: '2026-12-24T00:30:00Z', ends_at: '2026-12-24T03:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'seahawks-2026-12-25-lar', team: 'seahawks', label: 'Seahawks', opponent: 'Rams', home: true,
    starts_at: '2026-12-26T01:15:00Z', ends_at: '2026-12-26T04:30:00Z', source: 'https://www.seahawks.com/schedule/' },
  { id: 'blazers-2026-12-26-was', team: 'trail_blazers', label: 'Blazers', opponent: 'Wizards', home: false,
    starts_at: '2026-12-26T18:00:00Z', ends_at: '2026-12-26T20:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2026-12-27-det', team: 'trail_blazers', label: 'Blazers', opponent: 'Pistons', home: false,
    starts_at: '2026-12-28T00:00:00Z', ends_at: '2026-12-28T02:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'ducks-2026-12-29-hou', team: 'ducks', label: 'Ducks', opponent: 'Houston', home: false,
    starts_at: '2026-12-30T02:00:00Z', ends_at: '2026-12-30T05:30:00Z', source: 'https://goducks.com/sports/football/schedule' },
  { id: 'blazers-2026-12-29-bkn', team: 'trail_blazers', label: 'Blazers', opponent: 'Nets', home: true,
    starts_at: '2026-12-30T03:00:00Z', ends_at: '2026-12-30T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-02-bos', team: 'trail_blazers', label: 'Blazers', opponent: 'Celtics', home: true,
    starts_at: '2027-01-03T03:00:00Z', ends_at: '2027-01-03T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'seahawks-2027-01-03-car', team: 'seahawks', label: 'Seahawks', opponent: 'Panthers', home: false,
    starts_at: '2027-01-03T18:00:00Z', ends_at: '2027-01-03T21:15:00Z', source: 'https://www.seahawks.com/schedule/' },
  { id: 'blazers-2027-01-04-nyk', team: 'trail_blazers', label: 'Blazers', opponent: 'Knicks', home: true,
    starts_at: '2027-01-05T03:00:00Z', ends_at: '2027-01-05T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-06-nop', team: 'trail_blazers', label: 'Blazers', opponent: 'Pelicans', home: false,
    starts_at: '2027-01-07T01:00:00Z', ends_at: '2027-01-07T03:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-07-dal', team: 'trail_blazers', label: 'Blazers', opponent: 'Mavericks', home: false,
    starts_at: '2027-01-08T01:00:00Z', ends_at: '2027-01-08T03:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-09-cha', team: 'trail_blazers', label: 'Blazers', opponent: 'Hornets', home: true,
    starts_at: '2027-01-10T03:00:00Z', ends_at: '2027-01-10T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-12-orl', team: 'trail_blazers', label: 'Blazers', opponent: 'Magic', home: true,
    starts_at: '2027-01-13T03:00:00Z', ends_at: '2027-01-13T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-13-lal', team: 'trail_blazers', label: 'Blazers', opponent: 'Lakers', home: true,
    starts_at: '2027-01-14T03:00:00Z', ends_at: '2027-01-14T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-15-sac', team: 'trail_blazers', label: 'Blazers', opponent: 'Kings', home: true,
    starts_at: '2027-01-16T03:00:00Z', ends_at: '2027-01-16T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-17-okc', team: 'trail_blazers', label: 'Blazers', opponent: 'Thunder', home: false,
    starts_at: '2027-01-17T20:30:00Z', ends_at: '2027-01-17T23:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-19-mia', team: 'trail_blazers', label: 'Blazers', opponent: 'Heat', home: false,
    starts_at: '2027-01-20T00:30:00Z', ends_at: '2027-01-20T03:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-20-atl', team: 'trail_blazers', label: 'Blazers', opponent: 'Hawks', home: false,
    starts_at: '2027-01-21T00:00:00Z', ends_at: '2027-01-21T02:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-22-orl', team: 'trail_blazers', label: 'Blazers', opponent: 'Magic', home: false,
    starts_at: '2027-01-23T00:00:00Z', ends_at: '2027-01-23T02:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-24-sas', team: 'trail_blazers', label: 'Blazers', opponent: 'Spurs', home: false,
    starts_at: '2027-01-24T20:30:00Z', ends_at: '2027-01-24T23:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-26-was', team: 'trail_blazers', label: 'Blazers', opponent: 'Wizards', home: true,
    starts_at: '2027-01-27T03:00:00Z', ends_at: '2027-01-27T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-27-gsw', team: 'trail_blazers', label: 'Blazers', opponent: 'Warriors', home: true,
    starts_at: '2027-01-28T03:00:00Z', ends_at: '2027-01-28T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-01-31-den', team: 'trail_blazers', label: 'Blazers', opponent: 'Nuggets', home: false,
    starts_at: '2027-02-01T01:00:00Z', ends_at: '2027-02-01T03:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-02-min', team: 'trail_blazers', label: 'Blazers', opponent: 'Timberwolves', home: true,
    starts_at: '2027-02-03T04:00:00Z', ends_at: '2027-02-03T06:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-04-cle', team: 'trail_blazers', label: 'Blazers', opponent: 'Cavaliers', home: true,
    starts_at: '2027-02-05T03:00:00Z', ends_at: '2027-02-05T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-06-mem', team: 'trail_blazers', label: 'Blazers', opponent: 'Grizzlies', home: false,
    starts_at: '2027-02-06T22:30:00Z', ends_at: '2027-02-07T01:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-08-mem', team: 'trail_blazers', label: 'Blazers', opponent: 'Grizzlies', home: false,
    starts_at: '2027-02-09T01:00:00Z', ends_at: '2027-02-09T03:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-09-okc', team: 'trail_blazers', label: 'Blazers', opponent: 'Thunder', home: false,
    starts_at: '2027-02-10T01:00:00Z', ends_at: '2027-02-10T03:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-11-dal', team: 'trail_blazers', label: 'Blazers', opponent: 'Mavericks', home: false,
    starts_at: '2027-02-12T01:00:00Z', ends_at: '2027-02-12T03:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-13-det', team: 'trail_blazers', label: 'Blazers', opponent: 'Pistons', home: true,
    starts_at: '2027-02-13T20:30:00Z', ends_at: '2027-02-13T23:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-14-chi', team: 'trail_blazers', label: 'Blazers', opponent: 'Bulls', home: true,
    starts_at: '2027-02-14T20:30:00Z', ends_at: '2027-02-14T23:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-16-nop', team: 'trail_blazers', label: 'Blazers', opponent: 'Pelicans', home: true,
    starts_at: '2027-02-17T03:00:00Z', ends_at: '2027-02-17T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'blazers-2027-02-18-ind', team: 'trail_blazers', label: 'Blazers', opponent: 'Pacers', home: true,
    starts_at: '2027-02-19T03:00:00Z', ends_at: '2027-02-19T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'timbers-2027-02-20-sj', team: 'timbers', label: 'Timbers', opponent: 'Earthquakes', home: true,
    starts_at: '2027-02-20T22:00:00Z', ends_at: '2027-02-21T00:00:00Z', source: 'https://www.timbers.com/schedule/' },
  { id: 'blazers-2027-02-26-dal', team: 'trail_blazers', label: 'Blazers', opponent: 'Mavericks', home: true,
    starts_at: '2027-02-27T03:00:00Z', ends_at: '2027-02-27T05:30:00Z', source: 'https://www.nba.com/blazers/schedule' },
  { id: 'timbers-2027-02-27-dal', team: 'timbers', label: 'Timbers', opponent: 'FC Dallas', home: false,
    starts_at: '2027-02-28T01:00:00Z', ends_at: '2027-02-28T03:00:00Z', source: 'https://www.timbers.com/schedule/' },
  { id: 'blazers-2027-02-28-lac', team: 'trail_blazers', label: 'Blazers', opponent: 'Clippers', home: false,
    starts_at: '2027-03-01T03:30:00Z', ends_at: '2027-03-01T06:00:00Z', source: 'https://www.nba.com/blazers/schedule' },
];

module.exports = { CHECKED_AT, GAMES, TEAMS };
