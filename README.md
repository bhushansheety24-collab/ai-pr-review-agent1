# AI PR Review Agent

![Tests](https://github.com/bhushansheety24-collab/ai-pr-review-agent1/actions/workflows/test.yml/badge.svg)

A GitHub App that reviews pull requests with Claude and comments on the exact lines that have problems. Teams can add their own rules in plain English.

![A review comment flagging SQL injection on the affected line](review.png)

## Features

- Reviews pull requests automatically when they are opened, updated or marked ready
- Comments on the affected line, rated critical, major or minor
- Enforces team rules from a `.reviewrules.md` file, read from the base branch so a pull request cannot change them
- On later pushes, reviews only the new commits and avoids repeating comments
- Verifies webhook signatures

## How it works

```
Pull request -> GitHub webhook -> Express server -> fetch diff and rules -> Claude -> review on GitHub
```

| File | Purpose |
|---|---|
| `src/server.js` | Receives and verifies webhooks |
| `src/handler.js` | Collects the diff, rules and history, then posts the review |
| `src/reviewer.js` | Sends the diff to Claude (through Puter.js) and validates the reply |
| `src/diff.js` | Adds line numbers to the diff |

## Setup

You need Node.js 20.6 or newer, a GitHub account and a [Puter](https://puter.com) account.

1. **Install**

   ```bash
   npm install
   ```

2. **Create a webhook tunnel** for local development: open https://smee.io and start a new channel.

3. **Create a GitHub App** (Settings > Developer settings > GitHub Apps):
   - Webhook URL: your smee channel URL
   - Webhook secret: a long random string
   - Repository permissions: **Pull requests** read and write, **Contents** read-only
   - Subscribe to events: **Pull request**

   Then generate a private key and install the app on a test repository.

4. **Configure**: copy `.env.example` to `.env` and fill it in. Run `npm run login` to add your Puter token.

5. **Run** the server and the tunnel in two terminals:

   ```bash
   npm start
   ```

   ```bash
   npx smee-client -u https://smee.io/YOUR_CHANNEL -t http://localhost:3001/webhook
   ```

## Tests

```bash
npm test
```

The tests use fake GitHub and model responses, so they need no keys.

## Team rules

Add `.reviewrules.md` to the default branch of the repository being reviewed:

```
- Every database query must be parameterized.
- Never log emails or phone numbers.
```

## Privacy

Pull request titles, descriptions, diffs and team rules are sent to Puter and Anthropic. Do not use this on code you are not allowed to share with them.

## Limitations

- Reads only the diff, not the rest of the codebase
- Very large diffs are partly skipped, and the review says which files
- No job queue: a restart loses reviews in progress
- Uses one Puter token, so it is meant for personal use
