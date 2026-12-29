import { test } from "node:test";
import assert from "node:assert/strict";
import { handlePullRequest } from "../src/handler.js";

const patch = "@@ -0,0 +1,3 @@\n+a\n+b\n+c";
const earlier = { id: 1, user: { type: "Bot" }, body: "## AI review\n\nx", commit_id: "old1234567" };
const finding = (line) => ({ path: "a.js", line, severity: "major", comment: `problem ${line}` });
const httpError = (status) => Object.assign(new Error("HTTP " + status), { status });

// Runs the handler against a fake GitHub and a fake model.
async function run({
  files = [{ filename: "a.js", status: "added", patch }],
  reviews = [], comments = [], findings = [], rules, compare, draft = false, head = "new1234567",
} = {}) {
  const result = {};
  const data = { listFiles: files, listReviews: reviews, listReviewComments: comments };
  const octokit = {
    paginate: async (name) => data[name],
    rest: {
      pulls: {
        listFiles: "listFiles", listReviews: "listReviews", listReviewComments: "listReviewComments",
        createReview: async (review) => { result.posted = review; },
      },
      repos: {
        getContent: async ({ ref }) => {
          result.rulesRef = ref;
          if (rules instanceof Error) throw rules;
          if (rules === undefined) throw httpError(404);
          return { data: rules };
        },
        compareCommitsWithBasehead: async ({ basehead }) => {
          result.range = basehead;
          if (compare instanceof Error) throw compare;
          return { data: compare };
        },
      },
    },
  };
  const payload = {
    pull_request: { number: 1, title: "t", body: null, draft, head: { sha: head }, base: { sha: "base" } },
    repository: { name: "repo", owner: { login: "owner" } },
  };
  await handlePullRequest({ octokit, payload }, async (input) => {
    result.input = input;
    return { summary: "Summary", findings };
  });
  return result;
}

test("comments inline, and lists findings outside the diff in the review body", async () => {
  const { posted } = await run({ findings: [finding(2), finding(99)] });
  assert.deepEqual(posted.comments.map((c) => c.line), [2]);
  assert.match(posted.body, /a\.js:99/);
  assert.equal(posted.event, "COMMENT");
});

test("skips draft pull requests", async () => {
  const { input, posted } = await run({ draft: true });
  assert.equal(input, undefined);
  assert.equal(posted, undefined);
});

test("leaves out lock files and reports files with no text diff", async () => {
  const { input, posted } = await run({
    files: [{ filename: "a.js", patch }, { filename: "package-lock.json", patch }, { filename: "logo.png" }],
  });
  assert.doesNotMatch(input.diff, /package-lock/);
  assert.match(posted.body, /logo\.png/);
});

test("reads team rules from the base branch", async () => {
  const { input, rulesRef } = await run({ rules: "- No logging" });
  assert.equal(input.rules, "- No logging");
  assert.equal(rulesRef, "base");
});

test("says so when it has no permission to read the rules", async () => {
  const { posted } = await run({ rules: httpError(403) });
  assert.match(posted.body, /Contents: read/);
});

test("cuts off a rules file that is too long", async () => {
  const { input, posted } = await run({ rules: "a".repeat(20_000) });
  assert.equal(input.rules.length, 10_000);
  assert.match(posted.body, /too long/);
});

test("reviews only new commits and does not repeat a comment", async () => {
  const { input, posted, range } = await run({
    reviews: [earlier],
    comments: [{ pull_request_review_id: 1, path: "a.js", line: 2, body: "already said" }],
    compare: { status: "ahead", files: [{ filename: "a.js", patch: "@@ -3 +3 @@\n-x\n+c" }] },
    findings: [finding(2), finding(3)],
  });
  assert.equal(range, "old1234567...new1234567");
  assert.equal(input.incremental, true);
  assert.match(input.previous, /already said/);
  assert.deepEqual(posted.comments.map((c) => c.line), [3]);
});

test("stays quiet when new commits have no new problems", async () => {
  const { posted } = await run({
    reviews: [earlier],
    compare: { status: "ahead", files: [{ filename: "a.js", patch }] },
  });
  assert.equal(posted, undefined);
});

test("does not review the same commit twice", async () => {
  const { input } = await run({ reviews: [earlier], head: "old1234567" });
  assert.equal(input, undefined);
});

test("reviews everything again after a force push", async () => {
  const { input } = await run({ reviews: [earlier], compare: { status: "diverged", files: [] } });
  assert.equal(input.incremental, false);
});
