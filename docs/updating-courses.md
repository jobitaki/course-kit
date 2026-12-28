# How a course follows the kit

A course names one **commit** of this repository's `main`:

```json
"@jobitaki/course-kit": "github:jobitaki/course-kit#<commit, all 40 characters>"
```

Nothing changes in a course until that commit does. So an update of the kit reaches a course like this:

1. **Someone pushes to the kit's `main`.** There is nothing to tag or release.
2. **Each course gets a pull request** that names the new commit, with the kit's changes and the result of the course's own checks. The
   workflow below opens it, within a day.
3. **Someone merges it, builds, and publishes the page.** Updating the claude.ai artifact is a separate step, done by hand (or by asking
   Claude to do it): nothing here publishes a page. Until then readers see the page as it was.

The kit is at `0.x`: any commit may change what a course relies on, and the course's checks are there to notice.
`@jobitaki/course-kit/testing/app`, `/logic`, `/calculi` and `/samples` are the kit's insides, open to a course's tests; a name in them may go
without notice.

## The workflow in the course

[`follow-kit.yml`](follow-kit.yml) needs no account and no key beside the token that GitHub gives every workflow, because the kit is public.
It comes with the package:

```sh
mkdir -p .github/workflows
cp node_modules/@jobitaki/course-kit/docs/follow-kit.yml .github/workflows/
```

1. Make the list under `CHECKS` what your course has. As it stands it ends with `node scripts/e2e.mjs`, the browser check of the README;
   without one, delete that line. (Playwright's Chromium is installed when Playwright is among the course's `devDependencies`.)
2. Switch on **one setting** in the course's repository: **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to
   create and approve pull requests**. Without it the last step fails and says so.
3. Run it once by hand: Actions → Follow the course kit → Run workflow.

What it does, every day and whenever it is run by hand:

- It compares the commit in the course's lock file with the kit's `main`. If they are the same, it stops there, within a minute.
- Otherwise it installs the new commit and runs the checks, all of them, even if one fails.
- It opens a pull request from the branch `kit-update`, or updates the one that is open. The text has the kit's commits, the result of each
  check, and the end of the log of any that failed. Then the title starts with `[checks fail]`, and the run is red, so that GitHub sends a
  message.
- A pull request closed without merging means "not this commit": the next one waits for the next commit. A branch that has commits of
  somebody's own on it is left alone.
- If the new commit cannot be installed at all, there is no pull request, only the red run.

The kit's code runs in a job that may only read. The job that may write runs none of it.

**The course's other workflows do not start** on such a pull request: GitHub starts none for what a workflow's own token does. That is why the
checks run first, and the pull request tells. A commit pushed to the branch by a person, or closing and reopening the pull request, starts them.

**To merge by itself** whatever passes every check, take the `#` off the line with `gh pr merge` near the end. It is off because an update can
pass every check and still look wrong.

GitHub switches scheduled workflows off in a public repository after 60 days without activity; running it by hand switches it on again.

## Before you push to main

Every push goes to every course within a day.

1. `npm run check` here: types, unit tests, and both fixture courses in a browser. CI runs the same after the push.
2. Try one real course on your copy, with both repositories side by side. In the course:

   ```sh
   npm install --no-save --install-links ../course-kit   # a copy of the folder as it is now; again after each change
   npm run typecheck && npm test && npm run build        # and its browser check, if it has one
   npm ci                                                # back to the commit it names
   ```

   Do not leave out `--install-links`, and do not use `npm link`: with a link, the kit finds the React and Vite in its own `node_modules`,
   and two of each fail in ways that have nothing to do with your change.

Changes that are not ready belong on a branch: courses follow `main` only.

## Telling the courses at once (optional)

With the daily look alone a course hears of a change within a day, and that needs no secret. To tell it at once,
[`notify-courses.yml`](../.github/workflows/notify-courses.yml) sends each course a `repository_dispatch` (`course-kit-updated`) on every push to
`main`. It does nothing until the kit's repository has two things (Settings → Secrets and variables → Actions):

- **The secret `COURSES_TOKEN`**: a fine-grained personal access token, limited to the courses' repositories (*Only select repositories*), with
  the repository permission **Contents: Read and write** and no other (*Metadata: Read-only* comes with it). That is what GitHub asks for a
  `repository_dispatch`; the token of the kit's own workflow reaches no other repository. It lapses and has to be renewed.
- **`COURSES`**: the courses as `OWNER/REPOSITORY`, separated by spaces or lines. As a *variable* it can be read by anyone in the log of this
  public repository. If a course's name is not public, make it a *secret* of the same name.

*Contents: Read and write* lets whoever has the token change the courses' code. That is why it is optional.

## Tags, if you want them

A course can name a tag as well: `github:jobitaki/course-kit#v0.2.0`. For that raise `version` in `package.json`, commit, and push a tag. Then
Dependabot or Renovate, which know npm dependencies on a tag at GitHub, can open the pull requests, and the course's own CI starts on them. Use
one of the ways, not both: the workflow above goes by `main`, and would replace the tag with a commit.
