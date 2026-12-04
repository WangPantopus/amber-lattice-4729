'use strict';
// The lines of a stream, split on "\n" only. Node's readline also breaks lines at U+2028 and U+2029, which are valid
// inside a JSON string, and some business names hold them.

async function* lines(stream) {
  let rest = '';
  stream.setEncoding('utf8');
  for await (const chunk of stream) {
    const text = rest + chunk;
    let start = 0;
    let end = text.indexOf('\n', start);
    while (end !== -1) {
      yield text.charCodeAt(end - 1) === 13 ? text.slice(start, end - 1) : text.slice(start, end);
      start = end + 1;
      end = text.indexOf('\n', start);
    }
    rest = text.slice(start);
  }
  if (rest) yield rest;
}

module.exports = { lines };
