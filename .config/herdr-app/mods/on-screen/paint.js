// hc read supplies the visible text. The observer supplies only its foreground boundaries.
// Match entire rows so a repaint, a cursor motion or hidden screen cannot supply command text.
export function paintedRows(paint) {
  const rows = new Map();
  // Remove control strings (including titles and links) before examining printable bytes.
  const clean = paint.replace(/\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|[P_^X][\s\S]*?\x1b\\)/g, "");
  const clear = clean.lastIndexOf("\x1b[2J");
  const screen = clear < 0 ? clean : clean.slice(clear + 4);
  let color = "";
  for (const raw of screen.split(/\r?\n/)) {
    let line = "", from = 0;
    const runs = [];
    function append(text) {
      if (text && color) {
        const last = runs[runs.length - 1];
        if (last && last.color === color && last.end === line.length) last.end += text.length;
        else runs.push({ start: line.length, end: line.length + text.length, color });
      }
      line += text;
    }
    for (const match of raw.matchAll(/\x1b(?:\[([0-?]*)[ -/]*([@-~])|[()][\x20-\x7e]|[@-Z\\-_])/g)) {
      append(raw.slice(from, match.index));
      from = match.index + match[0].length;
      if (match[2] !== "m") continue;
      const codes = match[1].split(";").map(Number);
      for (let i = 0; i < codes.length; i++) {
        const code = codes[i];
        if (code === 0 || code === 39) color = "";
        else if (code >= 30 && code <= 37 || code >= 90 && code <= 97) color = String(code);
        else if ([38, 48, 58].includes(code)) {
          const end = i + (codes[i + 1] === 2 ? 4 : 2);
          if (code === 38) color = codes.slice(i, end + 1).join(";");
          i = end;
        }
      }
    }
    append(raw.slice(from));
    rows.set(line.trimEnd(), runs);
  }
  return rows;
}

// Rebuild the same logical line as the plain reader, joining equal colors across a word wrap.
export function highlightedLine(group, painted) {
  let line = "";
  const spans = [];
  for (const [i, row] of group.entries()) {
    const text = i ? row.trimStart() : row;
    const offset = line.length + (i ? 1 : 0), indent = row.length - text.length;
    line += (i ? " " : "") + text;
    for (const run of painted.get(row) ?? []) {
      const start = offset + Math.max(run.start - indent, 0);
      const end = offset + Math.min(run.end - indent, text.length);
      if (start >= end) continue;
      const last = spans[spans.length - 1];
      if (i && start === offset && last?.end === offset - 1 && last.color === run.color) last.end = end;
      else spans.push({ start, end, color: run.color });
    }
  }
  return { line, spans };
}
