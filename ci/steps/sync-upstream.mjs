// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
// Syncs UPSTREAM_REPO/UPSTREAM_BRANCH into a rolling PR against TARGET_BRANCH on origin.
//
// When git merge-tree merges cleanly, it pushes SYNC_BRANCH and opens/updates a PR.
// When upstream conflicts (e.g., fork rebrand divergence), it leaves git branches untouched,
// prints the conflict summary, and records/updates a single tracking issue when permitted.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const upstreamRepo = process.env.UPSTREAM_REPO || "https://github.com/pingdotgg/t3code.git";
const upstreamBranch = process.env.UPSTREAM_BRANCH || "main";
const targetBranch = process.env.TARGET_BRANCH || "main";
const syncBranch = process.env.SYNC_BRANCH || "chore/sync-upstream";
const tokenFile = process.env.UPSTREAM_TOKEN_FILE || "/run/agent-secrets/upstream_sync_token";
const failOnConflicts = process.env.FAIL_ON_CONFLICTS === "true";

function git(args, options = {}) {
  const result = NodeChildProcess.spawnSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  if (!options.allowFailure && result.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed (${result.status}): ${(result.stderr || result.stdout || "").trim()}`,
    );
  }
  return result;
}

function readToken() {
  if (NodeFS.existsSync(tokenFile)) {
    const token = NodeFS.readFileSync(tokenFile, "utf8").trim();
    if (token) return token;
  }
  const envToken = (
    process.env.UPSTREAM_SYNC_GITHUB_TOKEN ||
    process.env.GITHUB_TOKEN ||
    ""
  ).trim();
  if (envToken) return envToken;
  throw new Error(
    `Missing GitHub token at ${tokenFile}. Configure UPSTREAM_SYNC_GITHUB_TOKEN with "ankra org variables set UPSTREAM_SYNC_GITHUB_TOKEN - --secret" and approve the pipeline on ${targetBranch}.`,
  );
}

function resolveTargetRepo() {
  if (process.env.ANKRA_REPOSITORY_OWNER && process.env.ANKRA_REPOSITORY_NAME) {
    return `${process.env.ANKRA_REPOSITORY_OWNER}/${process.env.ANKRA_REPOSITORY_NAME}`;
  }
  const remoteUrl = git(["remote", "get-url", "origin"]).stdout.trim();
  const match = remoteUrl.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/);
  if (!match?.[1]) {
    throw new Error(`Could not determine GitHub owner/repo from origin URL: ${remoteUrl}`);
  }
  return match[1];
}

function writeOutput(entries) {
  const outputPath = process.env.ANKRA_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(entries).map(
    ([key, value]) => `${key}=${String(value).replace(/[\r\n]+/g, " ")}`,
  );
  NodeFS.appendFileSync(outputPath, `${lines.join("\n")}\n`);
}

function withGitAskPass(token, fn) {
  const dir = NodeFS.mkdtempSync(NodePath.join(process.env.TMPDIR || "/tmp", "sync-upstream-"));
  const askPass = NodePath.join(dir, "askpass.sh");
  NodeFS.writeFileSync(
    askPass,
    '#!/usr/bin/env sh\ncase "$1" in\n  *Username*) printf "%s\\n" "x-access-token" ;;\n  *) printf "%s\\n" "$SYNC_GIT_TOKEN" ;;\nesac\n',
    { mode: 0o700 },
  );
  try {
    return fn({
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_ASKPASS: askPass,
      SYNC_GIT_TOKEN: token,
    });
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}

async function githubApi(token, path, options = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    method: options.method || "GET",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "kilne-ankra-sync-upstream",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(
      `GitHub API ${options.method || "GET"} ${path} failed (${response.status}): ${data?.message || text}`,
    );
    error.status = response.status;
    throw error;
  }
  return data;
}

function parseConflicts(mergeTreeOutput) {
  const conflicts = [];
  for (const line of mergeTreeOutput.split("\n")) {
    const match = line.match(/^CONFLICT \([^)]+\): (?:Merge conflict in )?(.+)$/);
    if (match?.[1]) conflicts.push(match[1].trim());
  }
  return [...new Set(conflicts)];
}

async function upsertTrackingIssue(token, repo, details) {
  const title = `[upstream-sync] ${upstreamRepo.replace(/^https?:\/\/github\.com\/|\.git$/g, "")}@${details.upstreamShortSha} has ${details.conflicts.length} conflicts against ${targetBranch}`;
  const previewLimit = 40;
  const shown = details.conflicts.slice(0, previewLimit).map((file) => `- \`${file}\``);
  if (details.conflicts.length > previewLimit) {
    shown.push(`- ...and ${details.conflicts.length - previewLimit} more files`);
  }
  const body = [
    `Automated daily check against \`${upstreamRepo}\` (\`${upstreamBranch}\` @ \`${details.upstreamSha}\`) found **${details.conflicts.length}** conflicting files against \`${repo}:${targetBranch}\` (\`${details.targetSha}\`).`,
    "",
    `- Commits ahead in upstream since merge base (\`${details.mergeBaseSha.slice(0, 12)}\`): **${details.aheadCount}**`,
    `- Triggered by Ankra run: ${process.env.ANKRA_RUN_URL || process.env.ANKRA_RUN_ID || "local"}`,
    "",
    "### Conflicting files (sample)",
    ...shown,
    "",
    "No unmerged markers were pushed. Once conflicts are resolved on main (or the sync branch), subsequent daily runs will open and update the PR automatically.",
  ].join("\n");

  let existing;
  try {
    const issues = await githubApi(token, `/repos/${repo}/issues?state=open&per_page=100`);
    existing = issues.find(
      (issue) => !issue.pull_request && issue.title.startsWith("[upstream-sync] "),
    );
  } catch (error) {
    console.warn(`Could not query tracking issues: ${error.message}`);
    return null;
  }

  try {
    if (existing) {
      const updated = await githubApi(token, `/repos/${repo}/issues/${existing.number}`, {
        method: "PATCH",
        body: { title, body },
      });
      return updated.html_url;
    }
    const created = await githubApi(token, `/repos/${repo}/issues`, {
      method: "POST",
      body: { title, body },
    });
    return created.html_url;
  } catch (error) {
    console.warn(`Could not write tracking issue: ${error.message}`);
    return null;
  }
}

function stripForkRemovedPaths(treeSha) {
  const listed = git([
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    treeSha,
    "--",
    ".github/workflows",
    ".github/actions",
  ]);
  const paths = listed.stdout.split("\0").filter(Boolean);
  if (paths.length === 0) return treeSha;

  const tempDir = NodeFS.mkdtempSync(
    NodePath.join(process.env.TMPDIR || "/tmp", "sync-upstream-tree-"),
  );
  try {
    const env = {
      ...process.env,
      GIT_INDEX_FILE: NodePath.join(tempDir, "index"),
    };
    git(["read-tree", treeSha], { env });
    // Remove in chunks so large path lists never exceed argv limits.
    for (let offset = 0; offset < paths.length; offset += 200) {
      git(["update-index", "--force-remove", "--", ...paths.slice(offset, offset + 200)], { env });
    }
    const strippedTreeSha = git(["write-tree"], { env }).stdout.trim();
    if (!strippedTreeSha) {
      throw new Error(
        `Unexpected empty write-tree output while stripping fork-removed paths from ${treeSha}`,
      );
    }
    console.log(`Stripped ${paths.length} fork-removed CI path(s) from merged tree.`);
    return strippedTreeSha;
  } finally {
    NodeFS.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  const token = readToken();
  const repo = resolveTargetRepo();
  const [owner] = repo.split("/");

  // Ankra checkout uses fetch_depth: 1; unshallow when computing merge-base cleanly.
  if (NodeFS.existsSync(NodePath.join(process.cwd(), ".git/shallow"))) {
    withGitAskPass(token, (env) => git(["fetch", "--unshallow", "origin"], { env }));
  }

  withGitAskPass(token, (env) =>
    git(
      [
        "fetch",
        "--no-tags",
        "origin",
        `+refs/heads/${targetBranch}:refs/remotes/origin/${targetBranch}`,
      ],
      {
        env,
      },
    ),
  );

  git([
    "fetch",
    "--no-tags",
    upstreamRepo,
    `+refs/heads/${upstreamBranch}:refs/remotes/upstream/${upstreamBranch}`,
  ]);

  const targetSha = git(["rev-parse", `origin/${targetBranch}`]).stdout.trim();
  const upstreamSha = git(["rev-parse", `upstream/${upstreamBranch}`]).stdout.trim();
  const upstreamShortSha = upstreamSha.slice(0, 12);

  const alreadyMerged = git(["merge-base", "--is-ancestor", upstreamSha, targetSha], {
    allowFailure: true,
  });
  if (alreadyMerged.status === 0) {
    console.log(
      `${repo}:${targetBranch} (${targetSha.slice(0, 12)}) already contains ${upstreamShortSha}.`,
    );
    writeOutput({
      synced: "true",
      status: "up_to_date",
      upstream_sha: upstreamSha,
      conflict_count: "0",
    });
    return;
  }

  const mergeBaseSha = git(["merge-base", targetSha, upstreamSha]).stdout.trim();
  const aheadCount = git(["rev-list", "--count", `${mergeBaseSha}..${upstreamSha}`]).stdout.trim();

  const mergeResult = git(["merge-tree", "--write-tree", targetSha, upstreamSha], {
    allowFailure: true,
  });

  if (mergeResult.status !== 0) {
    const conflicts = parseConflicts(`${mergeResult.stdout}\n${mergeResult.stderr}`);
    console.log(
      `Upstream ${upstreamShortSha} is ${aheadCount} commits ahead of merge base ${mergeBaseSha.slice(0, 12)} and hits ${conflicts.length} conflicts against ${targetBranch}.`,
    );
    const issueUrl = await upsertTrackingIssue(token, repo, {
      targetSha,
      upstreamSha,
      upstreamShortSha,
      mergeBaseSha,
      aheadCount,
      conflicts,
    });
    if (issueUrl) console.log(`Tracking issue: ${issueUrl}`);
    writeOutput({
      synced: "false",
      status: "conflicts",
      upstream_sha: upstreamSha,
      ahead_by: aheadCount,
      conflict_count: String(conflicts.length),
      ...(issueUrl ? { issue_url: issueUrl } : {}),
    });
    if (failOnConflicts) {
      process.exitCode = 1;
    }
    return;
  }

  const rawTreeSha = mergeResult.stdout.split("\n")[0]?.trim();
  if (!rawTreeSha) {
    throw new Error(`Unexpected git merge-tree output: ${mergeResult.stdout}`);
  }
  const treeSha = stripForkRemovedPaths(rawTreeSha);

  // Skip pushing if the open sync PR already has the exact same tree against current target & upstream.
  const openPrs = await githubApi(
    token,
    `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${syncBranch}`)}&base=${encodeURIComponent(targetBranch)}`,
  );
  const existingPr = openPrs[0];
  if (existingPr) {
    const existingRemote = git(["ls-remote", "--heads", "origin", syncBranch], {
      allowFailure: true,
    });
    const existingHeadSha = existingRemote.stdout.trim().split(/\s+/)[0];
    if (existingHeadSha) {
      withGitAskPass(token, (env) =>
        git(["fetch", "--depth=1", "origin", existingHeadSha], { env }),
      );
      const existingTree = git(["rev-parse", `${existingHeadSha}^{tree}`]).stdout.trim();
      if (existingTree === treeSha) {
        console.log(
          `Existing PR #${existingPr.number} is already up to date at tree ${treeSha.slice(0, 12)}.`,
        );
        writeOutput({
          synced: "true",
          status: "pr_current",
          upstream_sha: upstreamSha,
          pr_url: existingPr.html_url,
          conflict_count: "0",
        });
        return;
      }
    }
  }

  const commitSha = git(
    [
      "commit-tree",
      treeSha,
      "-p",
      targetSha,
      "-p",
      upstreamSha,
      "-m",
      `chore: merge upstream ${upstreamBranch} (${upstreamShortSha})`,
    ],
    {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "kilne-bot",
        GIT_AUTHOR_EMAIL: "kilne-bot@5dlabs.ai",
        GIT_COMMITTER_NAME: "kilne-bot",
        GIT_COMMITTER_EMAIL: "kilne-bot@5dlabs.ai",
      },
    },
  ).stdout.trim();

  withGitAskPass(token, (env) =>
    git(["push", "--force", "origin", `${commitSha}:refs/heads/${syncBranch}`], { env }),
  );

  const prTitle = `chore: sync upstream (${upstreamShortSha})`;
  const prBody = [
    `Automated daily upstream merge from \`${upstreamRepo}\` (\`${upstreamBranch}\` @ \`${upstreamSha}\`).`,
    "",
    `- Commits since merge base (\`${mergeBaseSha.slice(0, 12)}\`): **${aheadCount}**`,
    `- Triggered by Ankra run: ${process.env.ANKRA_RUN_URL || process.env.ANKRA_RUN_ID || "local"}`,
  ].join("\n");

  let prUrl;
  if (existingPr) {
    const updated = await githubApi(token, `/repos/${repo}/pulls/${existingPr.number}`, {
      method: "PATCH",
      body: { title: prTitle, body: prBody },
    });
    prUrl = updated.html_url;
  } else {
    const created = await githubApi(token, `/repos/${repo}/pulls`, {
      method: "POST",
      body: {
        title: prTitle,
        head: syncBranch,
        base: targetBranch,
        body: prBody,
      },
    });
    prUrl = created.html_url;
  }

  console.log(`Upstream sync PR ready: ${prUrl}`);
  writeOutput({
    synced: "true",
    status: "pr_ready",
    upstream_sha: upstreamSha,
    ahead_by: aheadCount,
    conflict_count: "0",
    pr_url: prUrl,
  });
}

await main();
