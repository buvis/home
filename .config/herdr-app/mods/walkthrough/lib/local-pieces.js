// local (not from upstream; GALLERY.md): a large patch is parsed in pieces.
//
// Herdr stops one piece of script work after about 0.5 s and gives no error: no
// throw, no catch, no finally (measured 2026-12-27: twelve pieces of 250 ms with
// a wait between them all ran; one long piece was stopped between 500 and
// 600 ms). Its engine parses and hashes 1 MB of diff in about 75 ms, so a 7.4 MB
// pull request (540 ms in one piece) ended the read of the diff and the view
// waited for good. In pieces, the longest was 133 ms: one file of 1.7 MB.
// A file is not cut: one of about 6 MB would still end the read, and the view
// then says that the read got stuck (local-start.js).
// Rules: tests/walkthrough-start-local.test.mjs.

import { parseDiff } from "./hunks.js";

/** Characters of patch parsed in one piece: about 40 ms of work in Herdr, with room for a loaded machine. */
export const PIECE_CHARS = 500_000;

const FILE_START = "\ndiff --git ";

/**
 * A patch cut where files begin, into pieces of at most `size` characters. A
 * larger file is a piece of its own. The newline before each cut is left out,
 * as `split("\n")` would take it, so the pieces parse to the same files as the whole.
 */
export function patchPieces(patch, size = PIECE_CHARS) {
  const text = String(patch ?? "");
  const pieces = [];
  let start = 0, last = -1; // last: the newline before the newest file start seen
  const cut = (newline) => { pieces.push(text.slice(start, newline)); start = newline + 1; };
  for (let at = text.indexOf(FILE_START); at !== -1; at = text.indexOf(FILE_START, at + 1)) {
    if (at - start > size && last >= start) cut(last);
    last = at;
  }
  if (text.length - start > size && last >= start) cut(last);
  pieces.push(text.slice(start));
  return pieces;
}

/**
 * The sections with their files parsed: `{ scope, files }` for lib/digest.js.
 * `pause` ends the piece of work: a call that Herdr answers later (a command).
 * A patch below `size` is parsed at once, with no pause.
 */
export async function parsedInPieces(sections, pause, size = PIECE_CHARS) {
  const out = [];
  let since = 0, paused = false;
  for (const section of sections) {
    const files = [];
    for (const piece of patchPieces(section.patch, size)) {
      if (since > 0 && since + piece.length > size) { await pause(); since = 0; paused = true; }
      for (const file of parseDiff(piece, section.scope)) files.push(file);
      since += piece.length;
    }
    out.push({ scope: section.scope, files });
  }
  // What comes next (the digest's text) starts a piece of its own.
  if (paused) await pause();
  return out;
}
