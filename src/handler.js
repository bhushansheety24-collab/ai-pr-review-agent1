import { annotatePatch } from "./diff.js";
import { reviewDiff } from "./reviewer.js";

const SKIP = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.min\.js|\.snap)$|(^|\/)(dist|build)\//;
const MAX_CHARS = 300_000;
const RULES_FILE = ".reviewrules.md";
const MAX_RULES_CHARS = 10_000;
const MAX_PREVIOUS_CHARS = 10_000;
const REVIEW_TITLE = "## AI review";

// Read from the base branch, so a pull request cannot change the rules it is judged by.
async function loadRules(octokit, { owner, repo }, ref) {
  try {
    const { data } = await octokit.rest.repos.getContent({
      owner, repo, path: RULES_FILE, ref, mediaType: { format: "raw" },
    });
    if (data.length <= MAX_RULES_CHARS) return { rules: data };
    return { rules: data.slice(0, MAX_RULES_CHARS), note: `${RULES_FILE} is too long; only the first ${MAX_RULES_CHARS} characters were used.` };
  } catch (err) {
    if (err.status === 404) return {}; // the repo has no rules file
    if (err.status === 403) return { note: `${RULES_FILE} was not read: the app needs the "Contents: read" permission.` };
    throw err;
  }
}

// Finds the commit this bot reviewed last, and the comments it has already made.
async function loadHistory(octokit, target) {
  const reviews = await octokit.paginate(octokit.rest.pulls.listReviews, { ...target, per_page: 100 });
  const mine = reviews.filter((r) => r.user?.type === "Bot" && r.body?.startsWith(REVIEW_TITLE));
  if (!mine.length) return { comments: [] };
  const ids = new Set(mine.map((r) => r.id));
  const all = await octokit.paginate(octokit.rest.pulls.listReviewComments, { ...target, per_page: 100 });
  return { lastSha: mine.at(-1).commit_id, comments: all.filter((c) => ids.has(c.pull_request_review_id)) };
}

// Files changed since the last review, or null if only a full review is safe.
async function changesSince(octokit, { owner, repo }, base, head) {
  try {
    const { data } = await octokit.rest.repos.compareCommitsWithBasehead({ owner, repo, basehead: `${base}...${head}` });
    // "diverged" means history was rewritten (force push); GitHub lists at most 300 files.
    if (data.status !== "ahead" || !data.files || data.files.length >= 300) return null;
    return data.files;
  } catch (err) {
    if (err.status === 404 || err.status === 403) return null;
    throw err;
  }
}

// Two quick pushes must not be reviewed at the same time, or comments repeat.
const queue = new Map();

export function handlePullRequest(event, review = reviewDiff) {
  const key = `${event.payload.repository.owner.login}/${event.payload.repository.name}#${event.payload.pull_request.number}`;
  const run = (queue.get(key) ?? Promise.resolve()).catch(() => {}).then(() => reviewPullRequest(event, review));
  queue.set(key, run);
  return run.finally(() => { if (queue.get(key) === run) queue.delete(key); });
}

async function reviewPullRequest({ octokit, payload }, review) {
  const pr = payload.pull_request;
  if (pr.draft) return;
  const target = {
    owner: payload.repository.owner.login,
    repo: payload.repository.name,
    pull_number: pr.number,
  };

  const { lastSha, comments } = await loadHistory(octokit, target);
  if (lastSha === pr.head.sha) return; // this commit is already reviewed

  const prFiles = await octokit.paginate(octokit.rest.pulls.listFiles, { ...target, per_page: 100 });
  const newFiles = lastSha ? await changesSince(octokit, target, lastSha, pr.head.sha) : null;
  const inPr = new Map(prFiles.map((f) => [f.filename, f]));
  // Leave out files that are not part of the pull request, e.g. after merging main into it.
  const files = newFiles ? newFiles.filter((f) => inPr.has(f.filename)) : prFiles;

  const commentable = new Map();
  const skipped = [];
  let diff = "";
  for (const f of files) {
    if (SKIP.test(f.filename)) continue;
    const { text } = f.patch ? annotatePatch(f.patch) : {};
    if (!text || diff.length + text.length > MAX_CHARS) { skipped.push(f.filename); continue; }
    // Comments must point at lines in the whole pull request diff, not just the new commits.
    const patch = inPr.get(f.filename).patch;
    commentable.set(f.filename, patch ? annotatePatch(patch).lines : new Set());
    diff += `\n=== ${f.filename} (${f.status}) ===\n${text}\n`;
  }
  if (!diff) return;

  const { rules, note } = await loadRules(octokit, target, pr.base.sha);
  const previous = comments.map((c) => `${c.path}:${c.line ?? "outdated"} ${c.body}`).join("\n").slice(-MAX_PREVIOUS_CHARS);
  const result = await review({ title: pr.title, body: pr.body, diff, rules, previous, incremental: Boolean(newFiles) });

  const seen = new Set(comments.filter((c) => c.line).map((c) => `${c.path}:${c.line}`));
  const findings = result.findings.filter((f) => !seen.has(`${f.path}:${f.line}`));
  if (lastSha && !findings.length) {
    console.log(`PR #${pr.number}: no new problems, nothing posted`);
    return;
  }

  // GitHub rejects the whole review if one comment points outside the diff.
  const inline = [], other = [];
  for (const f of findings) {
    (commentable.get(f.path)?.has(f.line) ? inline : other).push(f);
  }
  const body = [
    REVIEW_TITLE, newFiles ? `Changes since ${lastSha.slice(0, 7)}:` : "", result.summary, note,
    ...other.map((f) => `- **${f.severity}** \`${f.path}:${f.line}\` ${f.comment}`),
    skipped.length ? `Not reviewed (no text diff, or too large): ${skipped.join(", ")}` : "",
  ].filter(Boolean).join("\n\n");

  await octokit.rest.pulls.createReview({
    ...target,
    commit_id: pr.head.sha,
    event: "COMMENT",
    body,
    comments: inline.map((f) => ({
      path: f.path, line: f.line, side: "RIGHT", body: `**${f.severity}**: ${f.comment}`,
    })),
  });
}
