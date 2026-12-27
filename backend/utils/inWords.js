/**
 * A stored key as people read it: 'home_services' → 'Home services'. An owner's own words stay as they wrote them, with
 * a capital first letter; nothing gives null.
 */
function inWords(key) {
  const words = String(key || '').replace(/[_-]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : null;
}

module.exports = { inWords };
