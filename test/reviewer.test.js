import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewDiff } from "../src/reviewer.js";

const input = { title: "t", body: null, diff: "the diff" };
const review = { summary: "S", findings: [{ path: "a.js", line: 1, severity: "major", comment: "c" }] };
const replying = (content) => async () => ({ message: { content } });

test("reads JSON from a list of content blocks, even inside a code fence", async () => {
  const chat = replying([{ type: "text", text: "```json\n" + JSON.stringify(review) + "\n```" }]);
  assert.deepEqual(await reviewDiff(input, chat), review);
});

test("rejects a reply that is not a review", async () => {
  await assert.rejects(reviewDiff(input, replying("sorry, no")));
  await assert.rejects(reviewDiff(input, replying('{"summary": "S"}')));
});

test("sends the rules, earlier comments and diff to the model", async () => {
  let messages;
  await reviewDiff({ ...input, rules: "- R1", previous: "a.js:2 old", incremental: true }, async (m) => {
    messages = m;
    return { message: { content: JSON.stringify(review) } };
  });
  assert.match(messages[0].content, /<team_rules>\n- R1\n/);
  assert.match(messages[1].content, /since your last review/);
  assert.match(messages[1].content, /a\.js:2 old[\s\S]*the diff/);
});
