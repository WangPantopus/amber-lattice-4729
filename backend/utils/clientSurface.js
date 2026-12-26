'use strict';

/**
 * Which app is asking, from the X-Client-Platform header every client sends ("ios-3.0.0", "android-3.0.0", "web-1a2b3c4d";
 * app.js): what a store allows in one app isn't allowed in another. Anything else is the web.
 * @returns {'web'|'ios'|'android'}
 */
function clientSurface(req) {
  const name = String(req.get('x-client-platform') || '').split('-')[0].toLowerCase();
  return name === 'ios' || name === 'android' ? name : 'web';
}

module.exports = { clientSurface };
