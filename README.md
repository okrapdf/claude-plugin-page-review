# Page Review Playground — Claude Code Plugin

A [Claude Code](https://docs.anthropic.com/en/docs/claude-code) plugin that generates interactive HTML playgrounds for visually reviewing [OkraPDF](https://okrapdf.com) document extractions.

Review extracted entities page-by-page, approve or flag them, then copy a ready-made prompt back into Claude Code to execute `okra verify` commands.

## Install

```bash
claude plugin add okrapdf/claude-plugin-page-review
```

## Prerequisites

- **OkraPDF API key** — get one at [okrapdf.com](https://okrapdf.com)
- **Node.js 18+**

Set your API key:

```bash
# Option A: environment variable (recommended)
export OKRA_API_KEY=okra_your_key_here

# Option B: config file
mkdir -p ~/.okra
echo '{"apiKey":"okra_your_key_here"}' > ~/.okra/config.json
```

## Usage

In Claude Code, trigger the skill by asking to review a document:

> "Review extractions on doc-abc123"
> "Check page accuracy for doc-xyz"
> "Let me see what was extracted from doc-456"

Claude will run the generator script, which:

1. Fetches verify data from the OkraPDF API
2. Generates a self-contained HTML file
3. Opens it in your browser via a local HTTP server

### Direct CLI usage

```bash
# All pages
node scripts/generate-review-playground.mjs <docId>

# Specific page
node scripts/generate-review-playground.mjs <docId> --page 4

# Sort by table density
node scripts/generate-review-playground.mjs <docId> --sort tables

# Custom output
node scripts/generate-review-playground.mjs <docId> --out /tmp/review.html
```

### Sort strategies

| Flag | Description |
|------|-------------|
| `tables` | Pages with most table/row/cell entities first |
| `confidence` | Lowest confidence pages first |
| `failed` | Most failed entities first |
| `needs_review` | Most entities needing review first |
| `entities` | Most total entities first |

## Keyboard Shortcuts (in the playground)

| Key | Action |
|-----|--------|
| `←` / `→` | Navigate pages |
| `a` | Approve all entities on current page |
| `p` | Toggle review prompt panel |

## Configuration

| Env var | Default | Description |
|---------|---------|-------------|
| `OKRA_API_KEY` | reads `~/.okra/config.json` | OkraPDF API key |
| `OKRA_API_URL` | `https://api.okrapdf.com` | API base URL |

## License

Apache-2.0
