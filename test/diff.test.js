import { test } from "node:test";
import assert from "node:assert/strict";
import { annotatePatch } from "../src/diff.js";

test("numbers added and unchanged lines, but not removed ones", () => {
  const { text, lines } = annotatePatch("@@ -1,3 +1,3 @@\n a\n-b\n+B\n c");
  assert.deepEqual([...lines], [1, 2, 3]);
  assert.match(text, /^ {4}2 \+B$/m);
  assert.match(text, /^ {6}-b$/m);
});

test("restarts numbering at each hunk and ignores the no-newline marker", () => {
  const patch = "@@ -1 +1 @@\n+a\n@@ -20 +21,2 @@ fn\n x\n+y\n\\ No newline at end of file";
  assert.deepEqual([...annotatePatch(patch).lines], [1, 21, 22]);
});
