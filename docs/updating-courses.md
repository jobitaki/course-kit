# How a course follows the kit

A course depends on a **tag** of this repository, never on a branch:

```json
"@jobitaki/course-kit": "github:jobitaki/course-kit#v0.1.0"
```

npm keeps the exact commit in the course's lock file, so nothing changes in a course until someone changes that line. A new version
reaches a course in three steps:

1. **The kit gets a tag.** Raise `version` in `package.json`, commit, `git tag v0.2.0`, push the commit and the tag.
2. **Each course gets a pull request** that changes the line and the lock file, with the result of the course's own checks. One of the
   ways below opens it.
3. **Someone merges it, builds, and publishes the page.** Updating the claude.ai artifact is a separate step, done by hand (or by asking
   Claude to do it): nothing here publishes a page. Until then readers see the page as it was.

While the kit is at `0.x`, a minor version may break a course. `@jobitaki/course-kit/testing/app`, `/logic`, `/calculi` and `/samples` are
the kit's insides, open to a course's tests; a name in them may go with any minor version.

## A workflow in the course

This needs no account and no key beside the token that GitHub gives every workflow, because the kit is public. Save it in the course's
repository as `.github/workflows/update-course-kit.yml`:

```yaml
name: Follow the course kit

on:
  schedule:
    - cron: "23 5 * * 1" # Mondays, 05:23 UTC
  workflow_dispatch: # by hand, from the Actions tab
  repository_dispatch: # optional: told by the kit, see below
    types: [course-kit-release]

permissions:
  contents: write
  pull-requests: write

concurrency:
  group: update-course-kit

jobs:
  update:
    runs-on: ubuntu-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false # the kit's code runs below, and has no need of the token
      - uses: actions/setup-node@v6
        with:
          node-version: 22

      - name: Is there a newer version?
        id: kit
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          now=$(node -p "const p = require('./package.json'); ({ ...p.devDependencies, ...p.dependencies })['@jobitaki/course-kit'].split('#v')[1]")
          new=$(git ls-remote --tags --refs https://github.com/jobitaki/course-kit.git 'v*' | sed 's|.*refs/tags/v||' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1)
          newest=$(printf '%s\n%s\n' "$now" "$new" | sort -V | tail -n 1)
          open=$(gh pr list --repo "$GITHUB_REPOSITORY" --head "course-kit-v$new" --state all --json number --jq length)
          echo "here: $now, newest: $new, pull requests for it so far: $open"
          { echo "now=$now"; echo "new=$new"; } >> "$GITHUB_OUTPUT"
          if [ "$newest" != "$now" ] && [ "$open" = 0 ]; then echo "update=true" >> "$GITHUB_OUTPUT"; fi

      - name: Install it
        if: steps.kit.outputs.update == 'true'
        run: |
          npm ci
          npm install "github:jobitaki/course-kit#v${{ steps.kit.outputs.new }}"

      # A pull request opened with the workflow's own token does not start the course's other workflows. So the checks run here, and the
      # pull request says how they went.
      - name: The course's checks
        id: checks
        if: steps.kit.outputs.update == 'true'
        continue-on-error: true
        run: |
          npm run typecheck
          npm test
          npx vite build
          # With browser checks of your own:
          # npx playwright install --with-deps chromium
          # node scripts/e2e-all.mjs

      - name: Open a pull request
        if: steps.kit.outputs.update == 'true'
        env:
          GH_TOKEN: ${{ github.token }}
          NOW: ${{ steps.kit.outputs.now }}
          NEW: ${{ steps.kit.outputs.new }}
          CHECKS: ${{ steps.checks.outcome }}
          RUN: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
        run: |
          branch="course-kit-v$NEW"
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          git switch -c "$branch"
          git add package.json package-lock.json
          git commit -m "Course kit $NEW"
          gh auth setup-git
          git push --force origin "$branch" # a branch left by a run that failed half way
          gh pr create --head "$branch" --title "Course kit $NEW" --body "From $NOW to $NEW: https://github.com/jobitaki/course-kit/compare/v$NOW...v$NEW

          The course's checks: **$CHECKS** ($RUN)

          After merging, build and publish the page: nothing does that by itself."

      - name: Fail when the checks did
        if: steps.kit.outputs.update == 'true' && steps.checks.outcome != 'success'
        run: exit 1
```

One setting has to be on in the course's repository: **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create
and approve pull requests**. Without it the last step but one fails and says so.

A version gets one pull request. Closing it without merging means "not this one"; the next tag gets its own. GitHub switches scheduled
workflows off in a public repository after 60 days without activity; running it by hand switches it on again.

## Dependabot or Renovate instead

Both know npm dependencies that point at a tag on GitHub, and their pull requests start the course's own CI. For Dependabot, in the
course's `.github/dependabot.yml`:

```yaml
version: 2
updates:
  - package-ecosystem: npm
    directory: /
    schedule:
      interval: weekly
    allow:
      - dependency-name: "@jobitaki/course-kit"
```

Use one of the ways, not two.

## Telling the courses at once (optional)

With the schedule alone a course hears of a tag within a week. To tell it at once, the kit sends each course a `repository_dispatch` when a
tag is pushed. **This direction needs a secret**: the token of a workflow reaches only its own repository, so somebody has to make a
fine-grained personal access token with *Contents: read and write* on the courses' repositories (and nothing else), and save it in the
kit's repository as the secret `COURSES_TOKEN`. It lapses and has to be renewed. That is why it is not set up here; the schedule does
without.

In the kit, `.github/workflows/tell-courses.yml`:

```yaml
name: Tell the courses

on:
  push:
    tags: ["v*"]

permissions: {}

jobs:
  tell:
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        course: [OWNER/COURSE] # the repositories, by name. This file is public: so are the names in it.
    steps:
      - env:
          GH_TOKEN: ${{ secrets.COURSES_TOKEN }}
          COURSE: ${{ matrix.course }}
        run: gh api "repos/$COURSE/dispatches" -f event_type=course-kit-release
```
