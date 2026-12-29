"""Exercise a review across independent MCP sessions and the Change CLI."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
from engineering_review_bench import AFTER, Shop, mcp

TARGET = dict(kind="working_tree", repos=["wallet", "receipt"])
LOCATION = dict(repo="wallet", path="payment.py", line=2, side="new")
SNAPSHOT = dict(kind="snapshot", description="Only card payments check the ceiling.", **LOCATION)
LIMIT = dict(title="Transfers above the payment ceiling", category="spec",
             description="A transfer of 501 bypasses the limit applied to card payments.",
             expected="Every payment over 500 is rejected before any write.",
             observed="The ledger records 501 and the gateway receives the transfer.",
             impact="Transfers can exceed the maximum amount.", severity="high",
             confidence=0.96, confidenceRationale="The transfer path reproduces the write.",
             evidence=[SNAPSHOT], solution="Apply the ceiling before dispatching any payment.",
             specs=["shop/payments#ceiling#transfer"], nodes=["service:wallet"], **LOCATION)
CHECK = """from payment import charge
import unittest
from unittest.mock import Mock

class Ceiling(unittest.TestCase):
    def test_transfer(self):
        gateway = Mock()
        with self.assertRaises(ValueError):
            charge(gateway, 'key', 501, 'transfer')
        gateway.write_ledger.assert_not_called()
        gateway.pay.assert_not_called()
"""


def seed_review(shop):
    with mcp(shop) as call:
        review = call("create", target=TARGET, title="Payment limits", changeId="payment-limits")
        key = dict(id=review["id"], runId=review["runs"][-1]["id"])
        call("submit", **key, actor="reader", findings=[dict(LIMIT, line=9999)], reject=True)
        submitted = call("submit", **key, actor="reader", findings=[LIMIT])
        finding = submitted["findings"][0]
        assert finding["status"] != "confirmed"
        key["findingId"] = finding["id"]
        call("propose", id=review["id"], findings=[finding["id"]], reject=True)
        call("validate", **key, actor="reader", decision="confirmed",
             evidence=[SNAPSHOT], refutation="Looked for another check", reject=True)
    # A new process sees the same finding. A passing test for the card branch
    # cannot establish the result for a transfer.
    test = shop.root / "wallet/test_payment.py"
    test.write_text(CHECK)
    observed = run_check(shop)
    test.unlink()
    assert observed.returncode == 1 and "ValueError not raised" in observed.stderr, observed
    with mcp(shop) as call:
        assert call("get", id=review["id"])["findings"][0]["id"] == finding["id"]
        evidence = dict(kind="test", command="python3 -B -m unittest test_payment",
                        outcome="failed", description="Transfer of 501: ValueError not raised.")
        checked = call("validate", **key, actor="verifier", decision="confirmed",
                       evidence=[SNAPSHOT, evidence],
                       refutation="The mock verifies no gateway or ledger call is allowed before rejection.")
        assert checked["findings"][0]["status"] == "confirmed"
        call("finish", id=review["id"], summary="The ceiling only applies to cards.")
    return review["id"], finding["id"]


def run_check(shop):
    return subprocess.run([sys.executable, "-B", "-m", "unittest", "test_payment"],
                          cwd=shop.root / "wallet", env=shop.env, capture_output=True, text=True, timeout=15)


def git_inputs(shop):
    """The index, local edits and committed history are independent inputs."""
    repo = shop.root / "receipt"
    consumer = repo / "receipt.py"
    staged = consumer.read_text()
    consumer.write_text(staged + "# local only\n")
    with mcp(shop) as call:
        review = call("create", target=dict(kind="staged", repos=["receipt"]))
        capture = call("context", id=review["id"])
        assert "local only" not in json.dumps(capture) and "total" in json.dumps(capture["files"])
        call("submit", id=review["id"], runId=review["runs"][-1]["id"],
             actor="reader", failure="Interrupted before the last file.")
        assert consumer.read_text() == staged + "# local only\n"
    with mcp(shop) as call:
        prior = call("get", id=review["id"])
        assert prior["runs"][-1]["status"] == "failed"
        resumed = call("rerun", id=review["id"])
        assert len(resumed["runs"]) == 2
        assert not resumed["findings"]
    consumer.write_text(staged)

    shop.git("ledger", "checkout", "-qb", "feature")
    shop.git("ledger", "mv", "ledger.py", "post.py")
    shop.git("ledger", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
             "commit", "-qm", "Move event handler")
    (shop.root / "ledger/post.py").write_text("# unstaged\n")
    with mcp(shop) as call:
        for kind in ("branch", "range"):
            review = call("create", profile="quick", modes=["architecture"],
                          target=dict(kind=kind, base="main", head="feature", repos=["ledger"]))
            files = call("context", id=review["id"])["files"]
            assert len(files) == 1 and files[0]["oldPath"] == "ledger.py"
            assert files[0]["path"] == "post.py" and "unstaged" not in json.dumps(files)
    shop.git("ledger", "restore", "post.py")
    shop.git("ledger", "checkout", "-q", "main")


def exercise(shop):
    shop.setup()
    git_inputs(shop)
    baseline = shop.cli("spec", "show", "shop/payments")
    review_id, finding_id = seed_review(shop)
    args = dict(id=review_id, findings=[finding_id])
    with mcp(shop) as call:
        preview = call("propose", simulate=True, **args)
        assert preview["id"] not in [c["id"] for c in shop.cli("change", "list")]
        proposal = call("propose", **args)
        cid = proposal["id"]
        assert cid == preview["id"] == call("propose", **args)["id"]
    change = shop.cli("change", "show", cid, "--section", "correcao", "--section", "tarefas")
    assert change["correcao"]["achados"][0]["id"] == finding_id
    assert change["correcao"]["specs"][0]["ref"] == "shop/payments#ceiling"
    assert change["correcao"]["change"]["id"] == "payment-limits"
    task = change["tarefas"][0]
    rev = ["--revision", "1"]
    shop.cli("change", "start", cid, *rev)
    (shop.root / "wallet/payment.py").write_text(AFTER.replace('method == "card" and ', ''))
    (shop.root / "wallet/test_payment.py").write_text(CHECK)
    assert run_check(shop).returncode == 0
    shop.cli("change", "task", cid, task["id"], "concluida", *rev)
    shop.cli("change", "evidence", cid, *rev, "--scenario", task["cenarios"][0],
             "--environment", "local", "--source", "code:wallet:payment.py", "--run", "--",
             sys.executable, "-B", "-m", "unittest", "discover", "-s", "wallet")
    shop.cli("change", "verify", cid, *rev)
    shop.cli("change", "archive", cid, *rev)
    assert shop.cli("spec", "show", "shop/payments") == baseline
    with mcp(shop) as call:
        assert call("get", id=review_id)["stale"]
        rerun = call("rerun", id=review_id)
        assert len(rerun["runs"]) == 2
        assert rerun["runs"][0]["findings"][0]["status"] == "confirmed"
        run = dict(id=review_id, runId=rerun["latestRunId"])
        check = call("submit", **run, actor="reader", findings=[])
        assert check["findings"][0]["status"] == "pending_resolution"
        call("finish", id=review_id, summary="Check the new regression test before resolving.")
        decision = dict(**run, findingId=finding_id, actor="fixture-reviewer",
                        decision="resolved", refutation="The regression test failed before the patch.")
        inspection = dict(kind="human", description="The transfer is rejected before both writes.")
        call("validate", **decision, evidence=[inspection], reject=True)
        proof = dict(kind="test", command="python3 -B -m unittest test_payment", outcome="passed",
                     description="The payment method no longer affects the ceiling.")
        resolved = call("validate", **decision, evidence=[inspection, proof])
        assert resolved["findings"][0]["status"] == "resolved"
        (shop.root / "wallet/payment.py").write_text(AFTER)
        relapse = call("rerun", id=review_id)
        reopened = call("submit", id=review_id, runId=relapse["latestRunId"],
                        actor="reader", findings=[LIMIT])
        assert finding_id in reopened["runs"][-1]["comparison"]["reopenedFindings"]
    return dict(review=review_id, correction=cid, specUnchanged=True)


if __name__ == "__main__":
    binary = Path(sys.argv[1] if len(sys.argv) > 1 else "target/debug/baak").resolve()
    with tempfile.TemporaryDirectory(prefix="baak-correction-") as directory:
        print(json.dumps(exercise(Shop(Path(directory), binary))))
