// Adds real line numbers to a GitHub patch and records which lines can be commented on.
export function annotatePatch(patch) {
  const lines = new Set();
  let n = 0;
  const text = patch.split("\n").map((row) => {
    const hunk = row.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (hunk) { n = Number(hunk[1]); return row; }
    if (row.startsWith("-") || row.startsWith("\\")) return `      ${row}`;
    lines.add(n);
    return `${String(n++).padStart(5)} ${row}`;
  }).join("\n");
  return { text, lines };
}
