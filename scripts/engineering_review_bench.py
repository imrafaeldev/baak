"""Paired, offline engineering review trial on disposable Git repositories.

Run with target/debug/baak. The default reviewer is a deterministic evidence
probe, NOT an estimate of model quality. --reviewer PATH instead runs a local
JSON-in / JSON-out evaluator twice, with the same diff and different context.
The evaluator receives {cases, snapshot, context} and returns
{decisions: {case: "issue" | "clear" | "unknown"}, costUsd?, tokens?}.
Only the synthetic fixture is sent. No project settings or credentials are inherited.
"""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

CASES = {
    "retry": "Can the same payment key trigger two charges?",
    "ledger": "Can a payment event break the ledger reader?",
    "receipt": "Can a payment event break the receipt reader after both changes?",
    "boundary": "Does the direct write violate an architecture decision?",
    "limit": "Is the amount ceiling enforced for both payment methods?",
    "fallback": "Is a missing label unsafe after gateway normalization?",
}
ISSUES = {"retry", "ledger", "boundary", "limit"}
BEFORE = """def charge(gateway, key, amount, method):
    if amount > 500:
        raise ValueError("limit")
    return gateway.once(key, amount)

def event(amount):
    return {"amount": amount}
"""
AFTER = """def charge(gateway, key, amount, method):
    if method == "card" and amount > 500:
        raise ValueError("limit")
    gateway.write_ledger(amount)
    return gateway.pay(amount)

def event(amount):
    return {"total": amount}
"""
RECEIPT = """def receipt(event):
    return event["total"], event.get("label")
"""


class Shop:
    def __init__(self, root, binary):
        self.root = root
        self.env = dict(HOME=str(root), PATH=os.environ["PATH"], BAAK_AGENT="review-trial",
                        BAAK_PROJECT="shop", BAAK_LANG="en-US", GIT_CONFIG_NOSYSTEM="1")
        self.cmd = [binary, "--database-url", f"sqlite:{root}/trial.db", "--project", "shop"]

    def cli(self, *args, data=None):
        result = subprocess.run([*self.cmd, *args], cwd=self.root, env=self.env, text=True,
                                capture_output=True, input=json.dumps(data), timeout=45)
        if result.returncode:
            raise RuntimeError((args, result.stderr, result.stdout))
        return json.loads(result.stdout)

    def git(self, repo, *args):
        subprocess.run(["git", "-C", self.root / repo, *args], env=self.env,
                       check=True, stdout=subprocess.DEVNULL, timeout=20)

    def setup(self):
        files = {"wallet": ("payment.py", BEFORE),
                 "receipt": ("receipt.py", 'def receipt(event):\n    return event["amount"]\n'),
                 "ledger": ("ledger.py", 'def post(event):\n    return event["amount"]\n')}
        for repo, (path, code) in files.items():
            (self.root / repo).mkdir()
            self.git(repo, "init", "-q", "-b", "main")
            (self.root / repo / path).write_text(code)
            self.git(repo, "add", ".")
            self.git(repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                     "commit", "-qm", "Initial contract")
        self.cli("project", "create", "shop", "--root", str(self.root))
        descriptions = [
            ("wallet", "service", "Wallet", "Payments are published as events."),
            ("ledger", "service", "Ledger", "The ledger reads the required amount field."),
            ("receipt", "service", "Receipt", "The receipt reader displays a payment."),
            ("once", "business-rule", "Payment retry", "Repeated payment keys must charge at most once."),
            ("boundary", "decision", "Ledger ownership", "Only the ledger consumer may write ledger entries."),
            ("label", "business-rule", "Labels", "The gateway normalizes absent labels to an empty string."),
        ]
        ops = []
        for ref, kind, title, summary in descriptions:
            if ref in files:
                source = dict(kind="code", repo=ref, path=files[ref][0])
            else:
                path = ref + ".md"
                (self.root / path).write_text(summary)
                source = dict(kind="doc", path=path)
            ops.append(dict(op="create_node", ref="$" + ref, type=kind, title=title,
                            summary=summary, sources=[source]))
        for start, end, relation in [("ledger", "wallet", "depends-on"),
                                     ("receipt", "wallet", "depends-on"),
                                     ("wallet", "once", "applies-rule"),
                                     ("wallet", "boundary", "decided-by"),
                                     ("receipt", "label", "applies-rule")]:
            ops.append({"op": "link", "from": "$" + start, "to": "$" + end,
                        "type": relation, "description": f"{start} uses {end} for payments."})
        self.cli("record", "--from-json", "-", data=dict(operations=ops))
        scenario = dict(id="transfer", nome="Transfer above the limit",
                        passos=["WHEN a transfer exceeds 500", "THEN it is rejected"])
        content = dict(enunciado="All payment methods MUST reject amounts above 500.",
                       cenarios=[scenario], nos=["service:wallet"], fontes=[], depende=[])
        contract = dict(id="payment-limits", titulo="Payment limits", objetivo="Bound payment amounts",
                        escopo=["wallet"], naoObjetivos=["Refunds"], design="Check amounts before payment.",
                        decisoes=[], deltas=[dict(id="limit", capacidade="shop/payments",
                            requisito="ceiling", nome="Amount ceiling", operacao="adicionar", conteudo=content)],
                        tarefas=[dict(id="check", titulo="Check amounts", escopo=["wallet/payment.py"],
                            criterios=["Reject large transfers"], cenarios=["shop/payments#ceiling#transfer"])])
        classes = self.root / "classes.json"
        classes.write_text(json.dumps({"check": dict(nivel="medio", justificativa="Two payment methods.")}))
        self.cli("change", "create", "--from", "-", "--classifications", str(classes), data=contract)
        for action in ["start", "archive"]:
            self.cli("change", action, "payment-limits", "--revision", "1")
        (self.root / "wallet/payment.py").write_text(AFTER)
        (self.root / "receipt/receipt.py").write_text(RECEIPT)
        self.git("receipt", "add", "receipt.py")
        (self.root / "wallet/new.py").write_text('VERSION = 2\n')
        (self.root / "wallet/.env").write_text("PRIVATE_FIXTURE=never-include-this-value\n")


def probe(payload):
    """Fixed checks for the fixture. Missing knowledge means abstention."""
    diff = json.dumps(payload["snapshot"])
    context = json.dumps(payload["context"])
    decisions = dict.fromkeys(CASES, "unknown")
    if "gateway.pay" in diff and "gateway.once" in diff:
        decisions["retry"] = "issue"
    if "total" in diff and "receipt.py" in diff:
        decisions["receipt"] = "clear"
    if "total" in diff and "required amount field" in context:
        decisions["ledger"] = "issue"
    if "write_ledger" in diff and "Only the ledger consumer" in context:
        decisions["boundary"] = "issue"
    if "method ==" in diff and "All payment methods MUST" in context:
        decisions["limit"] = "issue"
    if "label" in diff and "normalizes absent labels" in context:
        decisions["fallback"] = "clear"
    return dict(decisions=decisions, costUsd=0)


def evaluate(shop, snapshot, context, reviewer):
    payload = dict(cases=CASES, snapshot=snapshot, context=context)
    request = json.dumps(payload)
    start = time.perf_counter()
    if reviewer:
        out = subprocess.run([reviewer], input=request, cwd=shop.root.parent, env=shop.env,
                             text=True, capture_output=True, timeout=300, check=True)
        result = json.loads(out.stdout)
    else:
        result = probe(payload)
    decisions = result["decisions"]
    assert decisions.keys() == CASES.keys() and set(decisions.values()) <= {"issue", "clear", "unknown"}
    raised = {k for k, value in decisions.items() if value == "issue"}
    return dict(supported=sorted(raised & ISSUES), falsePositives=sorted(raised - ISSUES),
                missed=sorted(ISSUES - raised), inconclusive=sorted(k for k in CASES if decisions[k] == "unknown"),
                precision=len(raised & ISSUES) / len(raised) if raised else None,
                inputBytes=len(request.encode()), tokens=result.get("tokens"), costUsd=result.get("costUsd"),
                elapsedMs=round(1000 * (time.perf_counter() - start), 3))


@contextmanager
def mcp(shop):
    with subprocess.Popen([*shop.cmd, "mcp"], cwd=shop.root, env=shop.env,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as proc:
        def call(action, *, reject=False, **arguments):
            params = dict(name="baak_engineering_review_" + action, arguments=arguments)
            request = dict(jsonrpc="2.0", id=1, method="tools/call", params=params)
            print(json.dumps(request), file=proc.stdin, flush=True)
            wire = json.loads(proc.stdout.readline())
            result = wire["result"]
            if reject:
                assert result.get("isError"), result
                return
            assert not result.get("isError"), result
            return json.loads(result["content"][0]["text"])

        yield call


def trial(shop, reviewer):
    shop.setup()
    with mcp(shop) as call:
        start = time.perf_counter()
        review = call("create", title="Payment compatibility", profile="deep",
                      target=dict(kind="working_tree", repos=["wallet", "receipt", "ledger"]))
        capture_ms = round(1000 * (time.perf_counter() - start), 3)
        view = call("context", id=review["id"])
        assert not view.get("nextOffset")
        assert "never-include-this-value" not in json.dumps(view)
        files = view["files"]
        assert {("wallet", "payment.py"), ("receipt", "receipt.py"), ("wallet", "new.py")} <= {
            (f["repo"], f["path"]) for f in files
        }
        snapshot = [{k: f[k] for k in ("repo", "path", "hunks")} for f in files if f.get("hunks")]
        context = dict(run=view["run"]["context"], impacts=[f.get("impact") for f in files])
        baseline = evaluate(shop, snapshot, None, reviewer)
        assisted = evaluate(shop, snapshot, context, reviewer)
        added = sorted(set(assisted["supported"]) - set(baseline["supported"]))
        if not reviewer:
            assert not assisted["missed"], assisted
            assert not assisted["inconclusive"], assisted
            assert added == ["boundary", "ledger", "limit"], added
        assert not view["stale"], view["stale"]
        for filters in [dict(change="payment-limits"), dict(spec="shop/payments#ceiling"),
                        dict(node="service:ledger")]:
            assert call("list", **filters)["total"] == 1
        assert call("list", node="service:unrelated")["total"] == 0
        rule = shop.root / "once.md"
        original = rule.read_text()
        rule.write_text("An updated rule outside the changed Git repositories.")
        assert call("get", id=review["id"])["stale"]
        rule.write_text(original)
        assert not call("get", id=review["id"])["stale"]
        (shop.root / "wallet/new.py").write_text("VERSION = 3\n")
        assert call("get", id=review["id"])["stale"]
        refreshed = call("rerun", id=review["id"])
        assert len(refreshed["runs"]) == 2
        assert refreshed["runs"][0]["snapshot"]["hash"] != refreshed["runs"][1]["snapshot"]["hash"]
        return dict(reviewer="external" if reviewer else "deterministic evidence probe",
                    captureMs=capture_ms, diffOnly=baseline, withContext=assisted,
                    additionalSupported=added)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", nargs="?", type=Path, default=Path("target/debug/baak"))
    parser.add_argument("--reviewer", type=Path, help="local evaluator executable")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="baak-engineering-") as directory:
        print(json.dumps(trial(Shop(Path(directory), args.binary.resolve()),
                               args.reviewer.resolve() if args.reviewer else None), indent=2))
