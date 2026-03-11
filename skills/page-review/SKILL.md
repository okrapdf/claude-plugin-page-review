---
description: This skill should be used when a user wants to visually review extracted entities on PDF pages, verify OCR output, or flag fields that need re-extraction. Generates an interactive HTML playground for page-by-page review.
---

# Page Review Playground

Generate a self-contained HTML review playground for visually verifying OkraPDF document extractions.

## When to Use

- User wants to "review", "verify", or "check" extractions on a document
- User mentions "page review", "entity review", or "visual verification"
- User wants to approve or flag specific extracted fields
- User says something like "let me see what was extracted" or "check page accuracy"

## How It Works

1. Agent runs the generator script with a document ID
2. Script fetches verify data from the OkraPDF API, generates self-contained HTML
3. HTML opens in browser — user reviews page images with entity list overlay
4. User approves/flags entities, copies generated prompt
5. User pastes prompt back to Claude Code
6. Agent runs `okra verify` commands based on the review decisions

## Prerequisites

- An OkraPDF API key — set `OKRA_API_KEY` env var or store in `~/.okra/config.json` as `{ "apiKey": "okra_..." }`
- Node.js 18+

## Usage

```bash
# All pages
node scripts/generate-review-playground.mjs <docId>

# Specific page
node scripts/generate-review-playground.mjs <docId> --page 4

# Custom output path
node scripts/generate-review-playground.mjs <docId> --out /tmp/my-review.html

# Custom API base URL
OKRA_API_URL=https://your-api.example.com node scripts/generate-review-playground.mjs <docId>
```

## Interactive Features (in the HTML)

- **Page navigation**: Arrow keys or prev/next buttons
- **Entity cards**: Click to select, shows type badge + label + value
- **Approve/Flag**: Per-entity or bulk approve all on page
- **Correction input**: When flagging, user can type the correct value
- **Filter pills**: Filter by entity type (header, text, table, cell, row)
- **Prompt output**: Auto-generated review prompt with `okra verify` CLI commands
- **Copy to clipboard**: One-click copy of the review prompt
- **Keyboard shortcuts**: `←`/`→` navigate, `a` approve all, `p` toggle prompt

## After User Pastes Review Prompt

Parse the prompt and run the appropriate CLI commands:

```bash
# Approve pages where all entities verified
okra verify doc-xxx --approve 1
okra verify doc-xxx --approve 4

# Flag pages with issues
okra verify doc-xxx --flag 7 --reason "Net Income value incorrect, should be $98M"

# Bulk approve high-confidence pages
okra verify doc-xxx --approve-all --above 0.9
```

## Visual Design

- Light theme, Inter font, slate palette
- Confidence colors: green-500 (high), yellow-500 (medium), red-500 (low)
- Mention-style type badges (header=yellow, table=teal, cell=blue, text=slate)

## Data Flow

```
OKRA_API_URL/document/:id/verify       → summary (all pages)
OKRA_API_URL/document/:id/verify?page=N → per-page nodes/issues
OKRA_API_URL/v1/documents/:id/pages/N/image → page images (CDN-cached)
```

## Prioritization

Before generating the playground, sort or filter the pages array based on user intent.

### Available data per page (from verify API):
- `page.confidence` — MIN of child node confidences (null if none)
- `page.node_count` — total extracted entities
- `page.needs_review` — count needing human review
- `page.failed` — count that failed verification
- `page.issues[].type` — node types: text, header, table, row, cell, figure

### Common sort strategies:
- "tables first": sort by count of type=table|row|cell DESC
- "low confidence": sort by confidence ASC (nulls first)
- "failed first": sort by failed DESC
- "most entities": sort by node_count DESC
- "needs review": filter to only pages with needs_review > 0

### Example: sort by table density before generating
```js
pageDetails.sort((a, b) => {
  const tables = (p) => (p.issues||[]).filter(n => ['table','row','cell'].includes(n.type)).length;
  return tables(b) - tables(a);
});
```

The generator script passes `pageDetails` in array order to the HTML.
Page navigation in the playground follows this order.

### Convenience flag
```bash
node scripts/generate-review-playground.mjs doc-xxx --sort tables
node scripts/generate-review-playground.mjs doc-xxx --sort confidence
node scripts/generate-review-playground.mjs doc-xxx --sort failed
node scripts/generate-review-playground.mjs doc-xxx --sort needs_review
node scripts/generate-review-playground.mjs doc-xxx --sort entities
```

## Limitations

- No bbox overlays yet (verify API doesn't expose bbox coordinates)
- Images require network access (loaded from the OkraPDF API)
- Corrections are prompt-based, not API-direct (human-in-the-loop by design)
