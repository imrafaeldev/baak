#!/usr/bin/env python3
"""The private-name hooks block a file, a file name, a message and a push, and let everything else through."""
import os
import subprocess
import tempfile

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "private_names.py")


def main():
    with tempfile.TemporaryDirectory() as base:
        repo, remote = os.path.join(base, "repo"), os.path.join(base, "remote.git")
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull)
        for who in ("AUTHOR", "COMMITTER"):
            env.update({f"GIT_{who}_NAME": "t", f"GIT_{who}_EMAIL": "t@example.test"})

        def run(*args, cwd=repo):
            done = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True)
            return done.returncode, done.stdout + done.stderr

        def write(path, text):
            with open(os.path.join(repo, path), "w", encoding="utf-8") as out:
                out.write(text)
            assert run("git", "add", "-A")[0] == 0

        def commit(message, *flags):
            return run("git", "commit", "-qm", message, *flags)

        subprocess.run(["git", "init", "-q", "--bare", remote], env=env, check=True)
        subprocess.run(["git", "init", "-q", "-b", "main", repo], env=env, check=True)
        run("git", "remote", "add", "origin", remote)

        code, out = run("python3", SCRIPT, "--install")
        assert code == 1 and "não existe ou está vazia" in out, out
        write("a.txt", "neutral\n")
        assert commit("first")[0] != 0, "without the list nothing can be checked"
        with open(os.path.join(repo, ".git/info/private-names"), "w", encoding="utf-8") as names:
            names.write("# comment\nacme\n\\bab-?[0-9]{3}\\b\n")
        assert run("python3", SCRIPT, "--install")[0] == 0
        code, out = commit("first")
        assert code == 0, out

        write("a.txt", "neutral\nservice AcMe-wallet\n")
        code, out = commit("second")
        assert code != 0 and "a.txt" in out and "AcMe" in out, out
        write("a.txt", "neutral\nsee AB-123\n")
        assert commit("second")[0] != 0
        write("a.txt", "neutral\ncab-1234\n")
        write("acme.txt", "")
        assert commit("second")[0] != 0, "a file name counts, even of an empty file"
        os.remove(os.path.join(repo, "acme.txt"))
        run("git", "add", "-A")
        assert commit("for acme")[0] != 0, "the message counts"
        assert commit("second")[0] == 0
        assert run("git", "push", "-q", "origin", "main")[0] == 0

        write("b.txt", "acme\n")
        assert commit("third", "--no-verify")[0] == 0
        assert run("python3", SCRIPT)[0] == 1
        write("b.txt", "clean\n")
        code, out = commit("removing a name is allowed")
        assert code == 0, out
        assert run("python3", SCRIPT)[0] == 0
        code, out = run("git", "push", "origin", "main")
        assert code != 0 and "b.txt" in out, "the push sees the commits in between: " + out

        # a worktree of an older branch has no script, and is covered by the installed copy
        old = os.path.join(base, "old")
        assert run("git", "worktree", "add", "-q", "-b", "old", old, "HEAD~2")[0] == 0
        with open(os.path.join(old, "c.txt"), "w", encoding="utf-8") as out:
            out.write("acme\n")
        run("git", "add", "-A", cwd=old)
        assert run("git", "commit", "-qm", "old", cwd=old)[0] != 0
    print("private names: ok")


if __name__ == "__main__":
    main()
