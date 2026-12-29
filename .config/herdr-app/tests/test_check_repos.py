"""Use Postup's Python. All mutations stay in temporary repositories."""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from collections.abc import Iterator
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))
import check_repos as audit


class CheckRepos(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name).resolve()
        self.src = home / "git/src"
        self.repo = self.src / "github.com/buvis/example"
        self.wt = self.src / "worktrees/example/old branch"
        self.now = time.time()
        self.enterContext(patch.multiple(audit, HOME=home, STATE=home / "state", SRC=self.src))
        self.enterContext(patch.dict(os.environ, {
            "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_AUTHOR_NAME": "Test", "GIT_AUTHOR_EMAIL": "test@example.org",
            "GIT_COMMITTER_NAME": "Test", "GIT_COMMITTER_EMAIL": "test@example.org",
            "GIT_COMMITTER_DATE": "2020-01-01T12:00:00Z", "GIT_AUTHOR_DATE": "2020-01-01T12:00:00Z",
        }))
        for root in (self.repo, self.src / "gitlab.com", self.src / ".local"):
            root.mkdir(parents=True)
        self.git("init", "-b", "master")
        (self.repo / "work").write_text("original")
        (self.repo / ".gitignore").write_text(".env\n")
        self.git("add", ".")
        self.git("commit", "-m", "test(repo): add original files")
        self.git("remote", "add", "origin", "git@github.com:buvis/example.git")
        self.git("update-ref", "refs/remotes/origin/master", "HEAD")
        self.git("worktree", "add", "-q", "-b", "feature/test", str(self.wt))
        self.tip = self.git("rev-parse", "HEAD")
        self.entry = audit.worktrees(self.repo)[1]
        self.verify_remote = audit.check_remote
        self.verify_sessions = audit.check_sessions
        self.remote = self.enterContext(patch.object(audit, "check_remote"))
        self.sessions = self.enterContext(patch.object(audit, "check_sessions"))

    def git(self, *args: str) -> str:
        return audit.git(self.repo, *args)

    def assess(self, *, apply: bool = True) -> dict:
        return audit.assess(self.repo, self.entry, self.now, apply=apply)

    def kept(self, reason: str) -> None:
        self.assertIn(reason, self.assess()["keep"])
        self.assertTrue(self.wt.exists())

    def test_preview_keeps_checkout_and_apply_preserves_files_and_branch(self) -> None:
        self.assertTrue(self.assess(apply=False)["eligible"])
        self.assertTrue(self.wt.exists())
        row = self.assess()
        self.assertIn("removed", row)
        self.assertFalse(self.wt.exists())
        self.assertEqual(self.git("rev-parse", "feature/test"), self.tip)
        backup = Path(row["removed"])
        self.assertEqual(json.loads((backup / "record.json").read_text())["HEAD"], self.tip)
        self.assertEqual((backup / "files/work").read_text(), "original")
        self.git("worktree", "add", "-q", str(self.wt), "feature/test")
        self.assertEqual((self.wt / "work").read_text(), "original")

    def test_even_old_merged_checkout_keeps_ignored_untracked_dirty_and_staged_files(self) -> None:
        for name in (".env", "notes", "work"):
            (self.wt / name).write_text("precious")
            self.kept("local changes")
            if name != "work":
                (self.wt / name).unlink()
        audit.git(self.wt, "add", "work")
        self.kept("local changes")

    def test_unmerged_and_detached_and_locked_never_removed(self) -> None:
        audit.git(self.wt, "commit", "--allow-empty", "-m", "test(repo): add unique change")
        self.entry = audit.worktrees(self.repo)[1]
        self.kept("outside local master")
        self.git("worktree", "lock", str(self.wt))
        self.entry = audit.worktrees(self.repo)[1]
        self.kept("locked")
        audit.git(self.wt, "checkout", "-q", "--detach")
        self.entry = audit.worktrees(self.repo)[1]
        self.kept("detached")

    def test_open_plan_prd_or_batch_keeps_checkout(self) -> None:
        for name in ("plans/next-feature-test.md", "prds/wip/001.md", "autopilot/state.json"):
            file = self.repo / audit.PM / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text('{"phase":"build"}')
            self.kept("Autopilot" if "state" in name else "plan")
            file.unlink()

    def test_active_session_and_inconclusive_checks_block_removal(self) -> None:
        self.sessions.side_effect = ValueError("open terminal")
        self.kept("open terminal")
        self.remote.side_effect = subprocess.TimeoutExpired("gh", 10)
        self.kept("timed out")

    def test_change_during_backup_stops_removal(self) -> None:
        self.remote.side_effect = [None, ValueError("new PR")]
        self.kept("new PR")

    def test_discovery_finds_local_and_new_projects_and_unmatched_folders(self) -> None:
        new = self.src / ".local/new"
        self.git("clone", "-q", str(self.repo), str(new))
        (self.src / "worktrees/example/unmatched").mkdir()
        self.git("branch", "old")
        result = audit.scan(apply=False)
        self.assertEqual(result["found"], 2)
        self.assertEqual(result["quiet"], 1)
        self.assertTrue(any("unmatched" in w for w in result["warnings"]))
        project = result["projects"]["github.com/buvis/example"]
        self.assertEqual(project["old_branches"], ["old"])
        self.assertIn("no upstream", project["issues"][0])
        self.assertEqual(project["worktrees"][0]["tip"], self.tip)

    def test_fresh_checkout_of_old_commit_is_kept(self) -> None:
        with patch.dict(os.environ, GIT_COMMITTER_DATE=f"@{int(self.now)} +0000"):
            audit.git(self.wt, "checkout", "-q", "--detach")
            audit.git(self.wt, "checkout", "-q", "feature/test")
        self.kept("recent checkout")

    def test_detached_head_is_counted_by_commit_date_and_reported_without_cleanup(self) -> None:
        audit.git(self.wt, "checkout", "-q", "--detach")
        result = json.loads(audit.report(apply=True))
        self.assertEqual(result["repos_with_issues"], 1)
        self.assertEqual(result["worktree_totals"]["keep"], 1)
        self.assertEqual(result["worktree_totals"]["removed"], 0)
        row = result["projects"]["github.com/buvis/example"]["worktrees"][0]
        self.assertEqual(row["date"], "2020-01-01")
        self.assertEqual(row["keep"], "detached HEAD")
        self.assertEqual(json.loads((audit.STATE / "repos-hygiene-all.json").read_text()), result)

    def test_missing_directory_is_not_counted_as_a_checkout_or_pruned(self) -> None:
        self.wt.rename(self.wt.with_name("elsewhere"))
        result = audit.scan(apply=True)
        self.assertEqual(result["worktree_totals"]["registration"], 1)
        self.assertEqual(result["worktree_totals"]["keep"], 0)
        self.assertEqual(len(audit.worktrees(self.repo)), 2)

    def test_remote_requires_current_default_tip_and_empty_pr_list(self) -> None:
        original = audit.run
        for tip, prs, reason in [(self.tip, "[{}]", "open PR"), ("0" * 40, "[]", "needs a fetch"),
                                 (self.tip, "null", "unknown PR"), (self.tip, "[]", "")]:
            metadata = {"full_name": "buvis/example", "default_branch": "master", "fork": False}
            answers = iter([json.dumps(metadata), tip, prs])
            def fake(*args: str, answers: Iterator[str] = answers, **kwargs: object) -> str:
                return next(answers) if args[0] == "gh" else original(*args, **kwargs)
            with patch.object(audit, "run", fake):
                if reason:
                    with self.assertRaisesRegex(ValueError, reason):
                        self.verify_remote(self.repo, "feature/test", self.tip)
                else:
                    self.verify_remote(self.repo, "feature/test", self.tip)

    def test_missing_origin_is_reported_even_for_a_recent_repo(self) -> None:
        self.git("remote", "remove", "origin")
        self.assertIn("no origin, identify owner", audit.repo_issues(self.repo, 0))

    def test_personal_fork_checks_parent_pr_and_rejects_third_party_origin(self) -> None:
        repo = self.src / "github.com/tbouska/example"
        self.git("clone", "-q", str(self.repo), str(repo))
        with self.assertRaisesRegex(ValueError, "origin differs"):
            self.verify_remote(repo, "feature/test", self.tip)
        audit.git(repo, "remote", "set-url", "origin", "https://github.com/tbouska/example.git")
        metadata = {"full_name": "tbouska/example", "default_branch": "master",
                    "fork": True, "parent": {"full_name": "upstream/example"}}
        original = audit.run
        answers = iter([json.dumps(metadata), self.tip, "[]", "[{}]"])

        def fake(*args: str, **kwargs: object) -> str:
            return next(answers) if args[0] == "gh" else original(*args, **kwargs)

        with patch.object(audit, "run", side_effect=fake) as calls, self.assertRaisesRegex(ValueError, "open PR"):
            self.verify_remote(repo, "feature/test", self.tip)
        self.assertIn("repos/upstream/example/pulls?", calls.call_args.args[-1])

    def test_herdr_session_in_subdirectory_blocks_removal(self) -> None:
        data = {"machines": [{"state": "connected"}], "terminals": [{"cwd": str(self.wt / "src")}]}
        with (patch.object(audit, "run", side_effect=[json.dumps(data), "p1\0fcwd\0n/\0"]),
              self.assertRaisesRegex(ValueError, "open terminal")):
            self.verify_sessions(self.wt)


if __name__ == "__main__":
    unittest.main()
