// Most recently used space ids, newest first. Pure, so node can test it.

// The last `n` lines worth reading of a terminal's text. An agent TUI ends in an
// input box between two rules plus a footer, so cut at the second rule from the end.
export function tailOf(text, n) {
  const lines = text.split("\n").map((l) => l.trimEnd()).filter(Boolean);
  const rules = lines.flatMap((l, i) => (/^─{10,}/.test(l) ? [i] : []));
  const end = rules.length > 1 ? rules.at(-2) : lines.length;
  return lines.slice(0, end).filter((l) => !/^\s*[∷✻]/.test(l)).slice(-n);
}

export const visit = (mru, id, live) => [id, ...mru.filter((x) => x !== id && live.includes(x))];

// Up to `n` live spaces: visited ones first, then the never visited in their own order.
export const recent = (mru, live, n = 10) =>
  [...mru.filter((id) => live.includes(id)), ...live.filter((id) => !mru.includes(id))].slice(0, n);

// The space to go back to: the newest visited live one that is not shown now.
export const previous = (mru, live, current) => mru.find((id) => id !== current && live.includes(id)) ?? null;
