/**
 * "On Maria's wall" (the founder asked on 2026-12-23 for profiles that show as much of a person as they can). One row
 * of frames at the top of the first tab, hung by itself from what this view already gets elsewhere on the page, so
 * nobody has to arrange anything and nobody sees anything new: a piece hangs only where it opens for this viewer, a
 * line where Known for shows it, a certificate and the rings where Record shows them. What the person hides comes down.
 *
 * The apps hang a frame by its ink: Said is a print pinned to the wall, Signed a brass frame, Seen a solid one. The word
 * is always on the label too. `light` is the time of day over the person's city, only where this view sees the city.
 *
 * A NEW block kind (`wall`): released apps skip it. Never sent empty to anyone but the owner, who gets the wall with
 * nothing on it as the place to start.
 */

// One place a kind, in the order they hang: a picture first, then a change of kind between pictures. The number of
// places is each kind's most: six pictures, two lines, two certificates, the rings once.
const PLACES = ['picture', 'letter', 'picture', 'rings', 'picture', 'certificate', 'picture', 'letter', 'picture', 'picture', 'certificate'];
const LIGHTS = new Set(['dawn', 'day', 'evening', 'night']);

/** The light of the header's sky word ("evening_rain"); plain day where this view doesn't see the city. */
function lightOf(sky) {
  const time = String(sky || '').split('_')[0];
  return LIGHTS.has(time) ? time : 'day';
}

/** How a piece's label says it: "A paid job, signed by Dan Reyes", "Aiko Tanaka", "In Maria's words". */
function howOf({ piece, by, source }, first) {
  if (piece.ink === 'seen') return `${source === 'gig' ? 'A paid job' : 'A plan that took place'}${by ? `, signed by ${by}` : ''}`;
  return piece.ink === 'signed' && by ? by : `In ${first}'s words`;
}

/**
 * The block, or null when there is nothing to hang for this view.
 *   pieces:       [{ piece, by, source }]  the person's own shown pieces, pinned ones first (compose.pieceOf's Piece)
 *   lines:        shown Known-for lines as this view reads them (compose.knownForLineOf), the person's own top ones first
 *   certificates: [{ id, name, ink, how, until }]
 *   rings:        { since, ink, how } or null when no lane reaches this view
 *   count:        every piece this view can open on Work, pictures or not
 */
function wallBlock({ first, owner = false, sky = null, pieces = [], lines = [], certificates = [], rings = null, count = 0 }) {
  const waiting = {
    picture: pieces.filter((p) => p.piece.cover_url).map((p) => ({
      id: `piece_${p.piece.id}`, kind: 'picture', ink: p.piece.ink, title: p.piece.title, how: howOf(p, first),
      when: String(p.piece.to || p.piece.from || '').slice(0, 4) || null, picture_url: p.piece.cover_url, text: null, who: null,
      link: p.piece.link,
    })),
    letter: lines.map((l) => ({
      id: `line_${l.id}`, kind: 'letter', ink: l.ink, title: `A line about ${first}`, how: l.when || 'Known for', when: null,
      picture_url: null, text: l.text, who: l.who, link: { kind: 'known_for' },
    })),
    certificate: certificates.map((c) => ({
      id: `certificate_${c.id}`, kind: 'certificate', ink: c.ink, title: c.name, how: c.how, when: null, picture_url: null,
      text: c.until, who: null, link: { kind: 'tab', tab: 'record' },
    })),
    rings: rings ? [{
      id: 'rings', kind: 'rings', ink: rings.ink, title: `On record since ${rings.since}`, how: rings.how, when: null,
      picture_url: null, text: `Since ${rings.since}`, who: null, link: { kind: 'record' },
    }] : [],
  };
  // The rings alone would only repeat the header.
  if (!owner && !waiting.picture.length && !waiting.letter.length && !waiting.certificate.length) return null;
  const frames = [];
  for (const kind of PLACES) if (waiting[kind].length) frames.push(waiting[kind].shift());
  return {
    kind: 'wall', id: 'wall', title: `On ${first}'s wall`, light: lightOf(sky), frames,
    more: count > 1 ? { text: `All ${count} pieces`, link: { kind: 'tab', tab: 'work' } } : null,
    // The owner alone: how the wall hangs, and the empty place where the next picture goes.
    note: owner ? 'Your pieces hang here by themselves, pinned ones first. When someone signs one, it gets its frame.' : null,
    add: owner ? { text: frames.some((f) => f.kind === 'picture') ? 'Hang another' : 'Hang your first picture' } : null,
  };
}

module.exports = { wallBlock, lightOf };
