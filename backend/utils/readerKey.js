const { clientIpKey } = require('./clientIpKey');

/**
 * Who is asking, only to tell the same person's second tap or reload from someone else's first: the account, else the
 * network address and the browser. Held in this process's memory for a moment (hashed there), never stored.
 */
function readerKeyOf(req) {
  return req.user?.id ? `u:${req.user.id}` : `a:${clientIpKey(req)}:${req.get('user-agent') || ''}`;
}

module.exports = { readerKeyOf };
