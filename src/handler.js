import { annotatePatch } from "./diff.js";
import { reviewDiff } from "./reviewer.js";

const SKIP = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.min\.js|\.snap)$|(^|\/)(dist|build)\//;
const MAX_CHARS = 300_000;
const RULES_FILE = ".reviewrules.md";
const MAX_RULES_CHARS = 10_000;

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

export async function handlePullRequest({ octokit, payload }, review = reviewDiff) {
  const pr = payload.pull_request;
  if (pr.draft) return;
  const target = {
    owner: payload.repository.owner.login,
    repo: payload.repository.name,
    pull_number: pr.number,
  };

  const files = await octokit.paginate(octokit.rest.pulls.listFiles, { ...target, per_page: 100 });
  const commentable = new Map();
  const skipped = [];
  let diff = "";
  for (const f of files) {
    if (SKIP.test(f.filename)) continue;
    const { text, lines } = f.patch ? annotatePatch(f.patch) : {};
    if (!text || diff.length + text.length > MAX_CHARS) { skipped.push(f.filename); continue; }
    commentable.set(f.filename, lines);
    diff += `\n=== ${f.filename} (${f.status}) ===\n${text}\n`;
  }
  if (!diff) return;

  const { rules, note } = await loadRules(octokit, target, pr.base.sha);
  const result = await review({ title: pr.title, body: pr.body, diff, rules });

  // GitHub rejects the whole review if one comment points outside the diff.
  const inline = [], other = [];
  for (const f of result.findings) {
    (commentable.get(f.path)?.has(f.line) ? inline : other).push(f);
  }
  const body = [
    "## AI review", result.summary, note,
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
