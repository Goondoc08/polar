#!/usr/bin/env bash
# Records a published build as a GitHub release. Run by .github/workflows/deploy.yml after the
# site is live. Needs VERSION, GITHUB_SHA, GITHUB_REPOSITORY, GH_TOKEN and the full git history.
set -euo pipefail

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Not a version: $VERSION" >&2; exit 1; }
tag="v$VERSION"

# Running the workflow again for the same build must not make a second release.
if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  echo "$tag is already released."
  exit 0
fi

notes="$(mktemp)"
if previous="$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$GITHUB_SHA" 2>/dev/null)"; then
  git log --no-merges --reverse --format='- %s' "$previous..$GITHUB_SHA" > "$notes"
  [[ -s "$notes" ]] || echo '- Published again with no changes.' > "$notes"
  printf '\n[All changes since %s](https://github.com/%s/compare/%s...%s)\n' \
    "$previous" "$GITHUB_REPOSITORY" "$previous" "$tag" >> "$notes"
else
  git log -1 --no-merges --format='- %s' "$GITHUB_SHA" > "$notes"
  printf '\nThe first numbered release.\n' >> "$notes"
fi

title="Polar $VERSION, $(TZ=America/Chicago LC_ALL=C date '+%B %-d, %Y')"
gh release create "$tag" --repo "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --title "$title" --notes-file "$notes"
