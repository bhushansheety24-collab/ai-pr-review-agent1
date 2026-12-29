import { readFileSync } from "node:fs";
import express from "express";
import { App } from "octokit";
import { handlePullRequest } from "./handler.js";

const github = new App({
  appId: process.env.GITHUB_APP_ID,
  privateKey: readFileSync(process.env.GITHUB_PRIVATE_KEY_PATH, "utf8"),
  webhooks: { secret: process.env.GITHUB_WEBHOOK_SECRET },
});

github.webhooks.on(
  ["pull_request.opened", "pull_request.synchronize", "pull_request.ready_for_review"],
  (event) => handlePullRequest(event),
);

const app = express();
app.get("/health", (_req, res) => res.send("ok"));

// The signature covers the raw body, so read it as text, not JSON.
app.post("/webhook", express.text({ type: "*/*", limit: "25mb" }), async (req, res) => {
  const signature = req.get("x-hub-signature-256") ?? "";
  if (!signature || !(await github.webhooks.verify(req.body, signature))) {
    console.log("Rejected webhook: bad signature");
    return res.status(401).send("bad signature");
  }
  res.status(202).send("accepted"); // answer now: GitHub gives up after 10 seconds
  const event = req.get("x-github-event");
  console.log("Received:", event);
  github.webhooks
    .receive({ id: req.get("x-github-delivery"), name: req.get("x-github-event"), payload: JSON.parse(req.body) })
    .then(() => console.log("Finished:", event))
    .catch((err) => console.error("Review failed:", err));
});

const port = process.env.PORT ?? 3000;
app.listen(port, () => console.log(`Listening on ${port}`));
