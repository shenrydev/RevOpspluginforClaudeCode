// The stdio transport: one JSON message per line in, one per line out.
// Standard output carries protocol messages and nothing else. Anything a
// person might want to read goes to standard error, and it never includes
// the contents of a file.
"use strict";

const { serialize, INVALID_REQUEST } = require("./protocol.js");

const MAX_LINE_BYTES = 1024 * 1024;
const NEWLINE = 10;

// Splits a stream of bytes into lines without ever holding more than the
// limit of one line. A line over the limit is dropped as it arrives, and
// onLine is told once that it was too long.
// onLine(text, tooLong): text is null when tooLong is true.
function lineSplitter(onLine, maxBytes) {
  const limit = maxBytes || MAX_LINE_BYTES;
  let parts = [];
  let size = 0;
  let dropping = false;

  function take(piece) {
    if (dropping) return;
    if (size + piece.length > limit) {
      parts = [];
      size = 0;
      dropping = true;
      return;
    }
    parts.push(piece);
    size += piece.length;
  }

  function end() {
    if (dropping) onLine(null, true);
    else if (size > 0) onLine(Buffer.concat(parts, size).toString("utf8").replace(/\r$/, ""), false);
    parts = [];
    size = 0;
    dropping = false;
  }

  return {
    push(chunk) {
      let start = 0;
      for (;;) {
        const at = chunk.indexOf(NEWLINE, start);
        if (at === -1) break;
        take(chunk.subarray(start, at));
        end();
        start = at + 1;
      }
      if (start < chunk.length) take(chunk.subarray(start));
    },
    // The input closed. A last line with no line break still counts.
    finish: end,
  };
}

// Connects a handler to an input stream and an output stream.
// streams: { input, output, onClose() }.
function serve(handler, streams) {
  const send = (reply) => {
    if (reply !== null) streams.output.write(serialize(reply) + "\n");
  };
  const splitter = lineSplitter((text, tooLong) => {
    if (tooLong) send(handler.failure(null, INVALID_REQUEST, "The message is over the 1 MB limit for one line. It was not read."));
    else send(handler.handleLine(text));
  });
  streams.input.on("data", (chunk) => splitter.push(chunk));
  streams.input.on("end", () => {
    splitter.finish();
    streams.onClose();
  });
  streams.input.on("error", () => streams.onClose());
}

module.exports = { serve, lineSplitter, MAX_LINE_BYTES };
