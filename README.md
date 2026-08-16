# URL Dashboard

A personal bookmark dashboard: your frequently-visited sites, grouped into
categories, on one page. Plain HTML/CSS/JS — no backend, no database, no
build step. Deployed as a static site (GitHub Pages) and synced across
devices via git.

## How it works

All links live in [`links.json`](links.json). The page loads that file,
renders it, and lets you add/edit/delete/pin/reorder links and categories
through the UI. Every in-browser edit is cached immediately to
`localStorage` so you never lose work on refresh — but that cache is only a
**working copy**. The real source of truth is `links.json` on disk, and
that only changes when you explicitly export.

If your `localStorage` state and the loaded `links.json` ever disagree
(i.e. you have edits you haven't exported yet), a banner appears at the top
of the page telling you so.

## Adding a link

**Option A — via the UI (recommended for most edits):**

1. Click "+ Add link" on a category (or "+ Add category" for a new one).
2. Make your edits — they autosave to `localStorage` as you go.
3. Click **Export** (top right, or in Settings) to download an updated
   `links.json`.
4. Replace the `links.json` file in this repo with the downloaded one, then:

   ```bash
   git add links.json
   git commit -m "Update links"
   git push
   ```

**Option B — by hand:** open `links.json` directly and add an entry to a
category's `links` array:

```json
{ "name": "Example", "url": "https://example.com", "note": "", "pinned": false }
```

The file format is intentionally git-merge-friendly: one link object per
line, stable key order, and links within each category sorted
alphabetically by name. This keeps diffs small and conflicts easy to
resolve if you edit on two devices before syncing. (Exporting from the UI
always re-sorts links alphabetically within their category for this
reason — so drag-to-reorder within a category is a display convenience in
your browser, not something that survives an export/reimport. Pin order in
the "Quick Access" row also lives only in `localStorage`, since the file
schema has no field for it — it resets to category order the first time
you load a freshly-exported `links.json` on a new device.)

## The bookmarklet

Open **Settings** (gear icon, top right) and drag the "+ Add to Dashboard"
button to your browser's bookmarks bar. Click it from any site and it opens
your dashboard in a new tab with that page's URL and title pre-filled in
the add-link form — just pick a category and save.

## Deploying to GitHub Pages

1. Create a new GitHub repository and push this project to it:

   ```bash
   git remote add origin <your-repo-url>
   git branch -M main
   git push -u origin main
   ```

2. In the repo on GitHub, go to **Settings → Pages**.
3. Under "Build and deployment", set **Source** to "Deploy from a branch",
   branch `main`, folder `/ (root)`.
4. Save. GitHub will give you a URL (usually
   `https://<username>.github.io/<repo>/`) within a minute or two.

To use it on another laptop, just clone the repo and open the deployed URL
— or open `index.html` locally (note: some browsers restrict `fetch()` on
`file://` URLs, so a local static server, e.g. `npx serve` or Python's
`http.server`, is more reliable than double-clicking the file).

## Notes

- No accounts, no cloud sync, no backend — git is the sync mechanism.
- No visit-count tracking or "most visited" sorting, by design.
- No browser-bookmark import (yet).
- Installable as a PWA — the app shell (HTML/CSS/JS) is cached for instant,
  offline-capable loads, but `links.json` itself is always fetched fresh
  over the network (not cached), so you'll need a connection once per
  session to see your latest links.
