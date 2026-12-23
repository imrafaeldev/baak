//! What the references written in prose point to: tracker cards, pull requests, commits, HTTP routes, tables,
//! requirements, acronyms and rule codes.
//!
//! Nothing is configured: the tracker address and the forge of each repository come from the links already recorded as
//! sources in the graph and from the `origin` of the local repositories. Definitions of acronyms are ordinary nodes
//! (titled `GMV (…)`, or with `GMV` as an alias), so they carry sources and are reviewed like any other fact.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::io::Write;
use std::path::Path;
use std::process::Stdio;
use std::sync::LazyLock;

use baak_core::model::{Graph, Node, Status};
use baak_core::norms::model::{arr, requirement_of, s};
use regex::Regex;
use serde_json::{Value, json};

use crate::code_refs::{Repo, git, in_parallel, repos, secondary, sensitive};
use crate::source_preview::remote_base;
use crate::{Baak, Result};
use baak_core::BaakError;

const MAX_KEYS: usize = 160;
const MAX_KEY: usize = 240;
const MAX_RELATED: usize = 6;
const MAX_RELATIONS: usize = 12;

fn pattern(text: &str) -> Regex {
    Regex::new(text).expect("valid pattern")
}

static CARD_URL: LazyLock<Regex> = LazyLock::new(|| pattern(r"https://[\w.-]+(?:/[\w.-]+)*?/(?:browse|issue)/([A-Z][A-Z0-9]*)-\d+"));
static PULL_URL: LazyLock<Regex> = LazyLock::new(|| pattern(r"(https://(?:github|gitlab)\.com/[\w.-]+/([\w.-]+)/(?:pull|-/merge_requests)/)(\d+)"));
static ROUTE: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|WS|ANY)\s+(/[^\s`,;)]*)"));
static PARAMETER: LazyLock<Regex> = LazyLock::new(|| pattern(r"\{[^}/]*\}|\[[^\]/]*\]|:[A-Za-z_]\w*"));
static HEX: LazyLock<Regex> = LazyLock::new(|| pattern(r"^[0-9a-f]{7,40}$"));
static CODE_ID: LazyLock<Regex> = LazyLock::new(|| pattern(r"^[A-Z][A-Z0-9]{0,9}-\d{1,6}$"));

/// Where the links recorded in the project point: tracker address by card prefix and pull requests by number.
#[derive(Default)]
struct Links {
    trackers: BTreeMap<String, String>,
    /// repository name → address up to the number
    pulls: BTreeMap<String, String>,
    by_number: HashMap<u64, BTreeSet<String>>,
}

impl Links {
    fn read(&mut self, url: &str) {
        if let Some(found) = CARD_URL.captures(url) {
            let whole = found.get(0).expect("match").as_str();
            if let Some((base, _)) = whole.rsplit_once('/') {
                self.trackers.entry(found[1].to_string()).or_insert_with(|| format!("{base}/"));
            }
        }
        if let Some(found) = PULL_URL.captures(url) {
            self.pulls.entry(found[2].to_string()).or_insert_with(|| found[1].to_string());
            if let Ok(number) = found[3].parse() {
                self.by_number.entry(number).or_default().insert(found[2].to_string());
            }
        }
    }

    fn of(graph: &Graph) -> Self {
        let mut out = Self::default();
        let sources = graph.nodes.iter().flat_map(|n| &n.sources).chain(graph.edges.iter().flat_map(|e| &e.sources));
        for source in sources {
            for text in [&source.url, &source.reference].into_iter().flatten() {
                for word in text.split_whitespace() {
                    self::Links::read(&mut out, word);
                }
            }
        }
        out
    }

    /// The repository a person means by "Commons" or "Painel Web": the shortest name that is it or ends in it.
    fn repository(&self, hint: &str) -> Option<&String> {
        if hint.is_empty() {
            return None;
        }
        let tail = format!("-{hint}");
        self.pulls.keys().filter(|name| *name == hint || name.ends_with(&tail)).min_by_key(|name| name.len())
    }
}

fn alive(node: &Node) -> bool {
    node.cycle.status != Status::Obsolete
}

fn node_json(node: &Node) -> Value {
    json!({"id": node.id, "type": node.kind, "title": node.title})
}

/// `text` has `word` with nothing of a word glued to it.
fn mentions(text: &str, word: &str) -> bool {
    let glued = |c: char| c.is_alphanumeric() || c == '_';
    text.match_indices(word).any(|(at, _)| {
        !text[..at].chars().next_back().is_some_and(glued) && !text[at + word.len()..].chars().next().is_some_and(glued)
    })
}

/// Nodes about `word`: the ones that name it in the title come first.
fn related<'a>(graph: &'a Graph, matches: impl Fn(&str) -> bool, url: Option<&str>) -> Vec<&'a Node> {
    let mut found: Vec<(u8, &Node)> = graph
        .nodes
        .iter()
        .filter(|node| alive(node))
        .filter_map(|node| {
            let rank = if matches(&node.title) {
                0
            } else if url.is_some_and(|url| node.sources.iter().any(|source| source.url.as_deref() == Some(url))) {
                1
            } else if matches(&node.summary) {
                2
            } else {
                return None;
            };
            Some((rank, node))
        })
        .collect();
    found.sort_by_key(|(rank, _)| *rank);
    found.into_iter().take(MAX_RELATED).map(|(_, node)| node).collect()
}

fn relations(graph: &Graph, id: &str) -> Vec<Value> {
    let nodes: HashMap<&str, &Node> = graph.nodes.iter().map(|node| (node.id.as_str(), node)).collect();
    graph
        .edges
        .iter()
        .filter(|edge| (edge.from == id || edge.to == id) && edge.cycle.status != Status::Obsolete)
        .filter_map(|edge| {
            let outgoing = edge.from == id;
            let other = nodes.get(if outgoing { edge.to.as_str() } else { edge.from.as_str() })?;
            Some(json!({"relation": edge.kind, "outgoing": outgoing, "node": node_json(other)}))
        })
        .take(MAX_RELATIONS)
        .collect()
}

fn with_node(key: &str, kind: &str, graph: &Graph, node: &Node) -> Value {
    json!({"key": key, "kind": kind, "title": node.title, "text": node.summary, "node": node_json(node), "relations": relations(graph, &node.id)})
}

/// Path with its parameters unnamed: `/users/{id}` and `/users/:userId` are the same route.
fn route_shape(path: &str) -> String {
    PARAMETER.replace_all(path.trim_end_matches('/'), "{}").to_string()
}

fn route(key: &str, wanted: &str, graph: &Graph) -> Option<Value> {
    let (method, path) = match wanted.split_once(' ') {
        Some((method, path)) => (Some(method), path),
        None => (None, wanted),
    };
    let shape = route_shape(path.split('?').next().unwrap_or(path));
    let found: Vec<&Node> = graph
        .nodes
        .iter()
        .filter(|node| alive(node) && node.kind == "endpoint")
        .filter(|node| ROUTE.captures_iter(&node.title).any(|c| method.is_none_or(|m| m == &c[1]) && route_shape(&c[2]) == shape))
        .collect();
    let first = found.first()?;
    let mut out = with_node(key, "route", graph, first);
    out["related"] = found[1..].iter().take(MAX_RELATED).map(|node| node_json(node)).collect();
    Some(out)
}

fn table(key: &str, name: &str, graph: &Graph) -> Option<Value> {
    let node = graph.nodes.iter().find(|node| {
        alive(node)
            && node.kind == "table"
            && node.title.split(['.', ' ', '(', ')', '`']).any(|part| part == name)
    })?;
    Some(with_node(key, "table", graph, node))
}

/// A node that defines `term`: titled by it (`GMV`, `GMV (valor bruto)`, `GMV: …`) or with it as a chosen alias.
fn term(key: &str, term: &str, graph: &Graph) -> Option<Value> {
    let titled = |node: &Node| {
        node.title.strip_prefix(term).is_some_and(|rest| {
            let rest = rest.trim_start();
            rest.is_empty() || rest.starts_with(['(', ':', '—', '–'])
        })
    };
    let aliased = |node: &Node| node.aliases.iter().any(|alias| alias == term && !node.alias_origin.contains_key(alias));
    let nodes = || graph.nodes.iter().filter(|node| alive(node));
    let node = nodes().find(|node| titled(node)).or_else(|| nodes().find(|node| aliased(node)))?;
    Some(with_node(key, "term", graph, node))
}

fn requirement(key: &str, wanted: &str, specs: &baak_core::norms::model::Specs, changes: &[Value]) -> Option<Value> {
    let mut parts = wanted.splitn(3, '#');
    let (capability, id, scenario) = (parts.next()?, parts.next()?, parts.next());
    let current = requirement_of(specs.get(capability), id);
    let proposed = || {
        changes.iter().rev().find_map(|change| {
            let delta = arr(&change["contrato"], "deltas").iter().find(|d| s(d, "capacidade") == capability && s(d, "requisito") == id && !d["conteudo"].is_null())?;
            Some((change, delta))
        })
    };
    let (name, content, change) = match current {
        Some(requirement) => (s(requirement, "nome").to_string(), requirement, None),
        None => {
            let (change, delta) = proposed()?;
            let name = [s(delta, "novoNome"), s(delta, "nome")].into_iter().find(|n| !n.is_empty()).unwrap_or(id);
            (name.to_string(), &delta["conteudo"], Some(s(&change["contrato"], "id")))
        }
    };
    let mut out = json!({
        "key": key, "kind": "requirement", "title": if name.is_empty() { id } else { &name }, "text": s(content, "enunciado"),
        "capability": capability, "requirement": id, "change": change,
    });
    if let Some(scenario) = scenario {
        // the name survives; a scenario that no longer exists does not
        let found = arr(content, "cenarios").iter().find(|c| s(c, "id") == scenario)?;
        out["requirementTitle"] = out["title"].take();
        out["title"] = json!(s(found, "nome"));
        out["text"] = json!("");
        out["steps"] = found["passos"].clone();
    }
    Some(out)
}

fn card(key: &str, id: &str, links: &Links, graph: &Graph) -> Option<Value> {
    let prefix = id.split('-').next().unwrap_or(id);
    let slug = id.to_lowercase();
    let task = graph
        .nodes
        .iter()
        .flat_map(|node| baak_core::tasks::tasks_of(&node.tags))
        .find(|task| *task == slug || task.strip_prefix(slug.as_str()).is_some_and(|rest| rest.starts_with('-')));
    let tracker = links.trackers.get(prefix);
    if tracker.is_none() && task.is_none() {
        return None;
    }
    let url = tracker.map(|base| format!("{base}{id}"));
    let nodes = related(graph, |text| mentions(text, id), url.as_deref());
    Some(json!({"key": key, "kind": "card", "title": id, "url": url, "task": task, "related": nodes.into_iter().map(node_json).collect::<Vec<_>>()}))
}

/// `pr:<who>#<number>`, where `<who>` is what the text says next to it (maybe nothing).
fn pull(key: &str, wanted: &str, links: &Links, graph: &Graph) -> Option<Value> {
    let (hint, number) = wanted.rsplit_once('#')?;
    let number: u64 = number.parse().ok()?;
    let named = links.repository(hint).or_else(|| hint.rsplit_once(' ').and_then(|(_, last)| links.repository(last)));
    let named = named.or_else(|| links.repository(&hint.replace(' ', "-")));
    // without a name, only a number recorded for a single repository is unambiguous
    let repo = match named {
        Some(repo) => repo,
        None => links.by_number.get(&number).filter(|repos| repos.len() == 1)?.first()?,
    };
    let url = format!("{}{number}", links.pulls.get(repo)?);
    let nodes = related(graph, |_| false, Some(&url));
    Some(json!({"key": key, "kind": "pull", "title": format!("{repo} #{number}"), "repo": repo, "named": named.is_some(), "url": url,
        "related": nodes.into_iter().map(node_json).collect::<Vec<_>>()}))
}

/// Subject, author and date of the commits of `wanted` this repository has.
fn commits(repo: &Repo, wanted: &[String]) -> Vec<(String, Value)> {
    let Ok(mut child) = git(&repo.dir).args(["cat-file", "--batch-check=%(objectname) %(objecttype)"]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn() else {
        return Vec::new();
    };
    let input = wanted.iter().map(|sha| format!("{sha}\n")).collect::<String>();
    // small enough for the pipe: at most MAX_KEYS short lines
    let written = child.stdin.take().is_some_and(|mut pipe| pipe.write_all(input.as_bytes()).is_ok());
    let Ok(output) = child.wait_with_output() else { return Vec::new() };
    if !written {
        return Vec::new();
    }
    let known: Vec<(String, String)> = wanted
        .iter()
        .zip(String::from_utf8_lossy(&output.stdout).lines())
        .filter_map(|(short, line)| line.strip_suffix(" commit").map(|full| (short.clone(), full.to_string())))
        .collect();
    if known.is_empty() {
        return Vec::new();
    }
    let details = git(&repo.dir)
        .args(["show", "-s", "--no-show-signature", "--format=%H%x1f%s%x1f%an%x1f%aI"])
        .args(known.iter().map(|(_, full)| full))
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default();
    let details: HashMap<&str, Vec<&str>> = details.lines().filter_map(|line| Some((line.split('\x1f').next()?, line.split('\x1f').collect()))).collect();
    let base = remote_base(&repo.dir);
    known
        .into_iter()
        .filter_map(|(short, full)| {
            let fields = details.get(full.as_str())?;
            let url = base.as_ref().map(|(host, path)| format!("https://{host}/{path}{}/commit/{full}", if *host == "gitlab.com" { "/-" } else { "" }));
            Some((
                short,
                json!({"kind": "commit", "title": fields.get(1), "author": fields.get(2), "at": fields.get(3), "repo": repo.name.rsplit('/').next(), "url": url}),
            ))
        })
        .collect()
}

/// Where a rule code (`RN-05`) is explained in the tracked files: the line that says what it is, not the ones that use it.
fn rules(repo: &Repo, wanted: &[String]) -> Vec<(String, u8, Value, String)> {
    let mut command = git(&repo.dir);
    command.args(["grep", "-n", "-I", "-w", "-F", "--no-color", "--full-name", "--max-count=200"]);
    for id in wanted {
        command.arg("-e").arg(id);
    }
    let Ok(output) = command.output() else { return Vec::new() };
    let mut out = Vec::new();
    for line in String::from_utf8_lossy(&output.stdout).lines().filter(|line| line.len() < 600) {
        let mut parts = line.splitn(3, ':');
        let (Some(path), Some(Ok(number)), Some(text)) = (parts.next(), parts.next().map(str::parse::<u32>), parts.next()) else { continue };
        if sensitive(path) {
            continue;
        }
        for id in wanted.iter().filter(|id| mentions(text, id)) {
            let after = text.split_once(id.as_str()).map(|(_, rest)| rest.trim_start_matches(['`', '*', '"', '\''])).unwrap_or_default();
            // `X is RN-05: the total…`, `| RN-05 | the total…`
            let explains = after.trim_start().strip_prefix([':', '—', '–', '|']).is_some_and(|rest| rest.split_whitespace().count() >= 3);
            let test = path.contains("_test.") || path.contains(".test.");
            if explains && !test {
                let rank = u8::from(secondary(path) && !path.ends_with(".md"));
                let clean = text.trim().trim_start_matches(['/', '#', '*', '-', ' ', '|']).trim_end_matches(['|', ' ']).to_string();
                out.push((id.clone(), rank, json!({"repo": repo.name, "path": path, "line": number}), clean));
            }
        }
    }
    out
}

/// Commits by hash, rules by code (where and the line that explains it) and the pull request address of each repository.
type FromGit = (HashMap<String, Value>, HashMap<String, (Value, String)>, Vec<(String, String)>);

fn from_git(root: &Path, shas: &[String], ids: &[String]) -> FromGit {
    let repos = repos(root);
    let bases = in_parallel(&repos, |repo| {
        remote_base(&repo.dir).map(|(host, path)| {
            let route = if host == "gitlab.com" { "/-/merge_requests/" } else { "/pull/" };
            (path.rsplit('/').next().unwrap_or_default().to_string(), format!("https://{host}/{path}{route}"))
        })
    });
    let mut found = HashMap::new();
    if !shas.is_empty() {
        for (sha, value) in in_parallel(&repos, |repo| commits(repo, shas)).into_iter().flatten() {
            found.entry(sha).or_insert(value);
        }
    }
    let mut explained = HashMap::new();
    if !ids.is_empty() {
        let mut all: Vec<_> = in_parallel(&repos, |repo| rules(repo, ids)).into_iter().flatten().collect();
        all.sort_by_key(|(_, rank, _, _)| *rank);
        for (id, _, place, text) in all {
            explained.entry(id).or_insert((place, text));
        }
    }
    (found, explained, bases.into_iter().flatten().collect())
}

impl Baak {
    /// What each of `keys` (`id:ABC-548`, `pr:commons#158`, `commit:a1b2c3d`, `route:GET /x`, `table:x`, `req:a/b#c`,
    /// `term:GMV`) refers to. The ones that point nowhere are left out. `excerpt` allows text taken from the code.
    pub async fn text_refs(&self, project: &str, keys: &[String], excerpt: bool) -> Result<Value> {
        let mut unique = HashSet::new();
        let keys: Vec<(String, String, String)> = keys
            .iter()
            .filter(|key| key.len() <= MAX_KEY && !key.chars().any(char::is_control))
            .filter_map(|key| key.split_once(':').map(|(kind, value)| (key.clone(), kind.to_string(), value.trim().to_string())))
            .filter(|(key, _, value)| !value.is_empty() && unique.insert(key.clone()))
            .take(MAX_KEYS)
            .collect();
        if keys.is_empty() {
            return Err(BaakError::invalid("informe as referências a localizar").at("keys"));
        }
        let of = |wanted: &str| -> Vec<String> { keys.iter().filter(|(_, kind, _)| kind == wanted).map(|(_, _, value)| value.clone()).collect() };
        let (graph, _) = self.graph(project).await?;
        let mut links = Links::of(&graph);
        let shas: Vec<String> = of("commit").into_iter().filter(|sha| HEX.is_match(sha)).collect();
        // a card of a known tracker is not searched in the code
        let ids: Vec<String> = of("id").into_iter().filter(|id| CODE_ID.is_match(id) && card("", id, &links, &graph).is_none()).collect();
        let root = self.root(project).await?;
        let (mut commits, rules, bases) = if shas.is_empty() && ids.is_empty() && of("pr").is_empty() {
            Default::default()
        } else {
            tokio::task::spawn_blocking(move || from_git(&root, &shas, &ids)).await.map_err(|e| BaakError::invalid(format!("code search failed: {e}")))?
        };
        for (name, base) in bases {
            links.pulls.entry(name).or_insert(base);
        }
        let (specs, changes) = if of("req").is_empty() {
            Default::default()
        } else {
            self.changes_read(project, |tx| Ok((tx.read_specs()?, tx.all_changes()?))).await?
        };
        let refs: Vec<Value> = keys
            .iter()
            .filter_map(|(key, kind, value)| match kind.as_str() {
                "id" => card(key, value, &links, &graph).or_else(|| term(key, value, &graph)).or_else(|| {
                    let (place, text) = rules.get(value)?;
                    Some(json!({"key": key, "kind": "rule", "title": value, "text": if excerpt { text.as_str() } else { "" }, "place": place}))
                }),
                "pr" => pull(key, value, &links, &graph),
                "commit" => commits.remove(value).map(|mut found| {
                    found["key"] = json!(key);
                    found
                }),
                "route" => route(key, value, &graph),
                "table" => table(key, value, &graph),
                "req" => requirement(key, value, &specs, &changes),
                "term" => term(key, value, &graph),
                _ => None,
            })
            .collect();
        Ok(json!({ "refs": refs }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::WriteMeta;
    use baak_core::ops::NewNode;
    use std::process::Command;

    fn node(value: Value) -> NewNode {
        let mut base = json!({"summary": "Resumo.", "sources": [{"kind": "conversation", "reference": "teste"}], "noDomain": true});
        for (k, v) in value.as_object().unwrap() {
            base[k] = v.clone();
        }
        serde_json::from_value(base).unwrap()
    }

    #[tokio::test]
    async fn references_in_prose_lead_to_what_they_name() {
        let root = std::env::temp_dir().join(format!("baak-text-refs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let repo = root.join("acme-commons");
        std::fs::create_dir_all(&repo).unwrap();
        std::fs::write(repo.join("a.go"), "// TotalCheck is RN-05: the total of an order is the sum of its items\nvar RN05 = \"RN-05\"\n").unwrap();
        let run = |args: &[&str]| assert!(Command::new("git").arg("-C").arg(&repo).args(args).status().unwrap().success());
        run(&["init", "-q"]);
        run(&["add", "-A"]);
        run(&["-c", "user.name=Ana", "-c", "user.email=a@a", "-c", "commit.gpgsign=false", "commit", "-qm", "Add the total check"]);
        run(&["remote", "add", "origin", "git@github.com:acme/acme-commons.git"]);
        let sha = String::from_utf8(git(&repo).args(["rev-parse", "--short=9", "HEAD"]).output().unwrap().stdout).unwrap().trim().to_string();

        let baak = Baak::new(baak_store::open("sqlite::memory:", Default::default()).await.unwrap());
        baak.create_project("p", Some(&root.display().to_string()), None).await.unwrap();
        let meta = WriteMeta::default();
        for new in [
            node(json!({"type": "endpoint", "id": "endpoint:x", "title": "GET /users/{userId}/limits"})),
            node(json!({"type": "table", "id": "table:t", "title": "billing.stage_facts"})),
            node(json!({"type": "concept", "id": "concept:gmv", "title": "Valor bruto vendido", "aliases": ["GMV"]})),
            node(json!({"type": "concept", "id": "concept:other", "title": "GMV por produto no painel"})),
            node(json!({"type": "research", "id": "research:r", "title": "Estudo do ABC-548", "sources": [
                {"kind": "research", "url": "https://acme.atlassian.net/browse/ABC-548"}, {"kind": "research", "url": "https://github.com/acme/acme-admin/pull/77"}]})),
        ] {
            baak.add_node("p", new, &meta).await.unwrap();
        }
        let ask = |keys: &[&str], excerpt: bool| {
            let keys: Vec<String> = keys.iter().map(|k| k.to_string()).collect();
            let baak = baak.clone();
            async move { baak.text_refs("p", &keys, excerpt).await.unwrap()["refs"].as_array().unwrap().iter().map(|r| (r["key"].as_str().unwrap().to_string(), r.clone())).collect::<HashMap<_, _>>() }
        };
        let commit = format!("commit:{sha}");
        let found = ask(
            &["id:ABC-999", "id:RN-05", "id:ZZ-1", "pr:commons#158", "pr:a correção no#77", "pr:#78", &commit, "commit:abcdef1", "route:GET /users/{id}/limits", "route:POST /users/{id}/limits", "table:stage_facts", "term:GMV", "term:XYZ", "req:a/b#c"],
            true,
        )
        .await;
        assert_eq!(found["id:ABC-999"]["url"], "https://acme.atlassian.net/browse/ABC-999");
        assert_eq!(found["id:RN-05"]["kind"], "rule");
        assert_eq!(found["id:RN-05"]["place"]["line"], 1);
        assert!(found["id:RN-05"]["text"].as_str().unwrap().contains("total of an order"));
        assert_eq!(found["pr:commons#158"]["url"], "https://github.com/acme/acme-commons/pull/158");
        assert_eq!(found["pr:a correção no#77"]["repo"], "acme-admin");
        assert_eq!(found["pr:a correção no#77"]["named"], false);
        assert_eq!(found[&commit]["title"], "Add the total check");
        assert_eq!(found[&commit]["author"], "Ana");
        assert_eq!(found["route:GET /users/{id}/limits"]["node"]["id"], "endpoint:x");
        assert_eq!(found["table:stage_facts"]["node"]["id"], "table:t");
        assert_eq!(found["term:GMV"]["node"]["id"], "concept:gmv");
        for absent in ["id:ZZ-1", "pr:#78", "commit:abcdef1", "route:POST /users/{id}/limits", "term:XYZ", "req:a/b#c"] {
            assert!(!found.contains_key(absent), "{absent}");
        }
        // text of the code only leaves where excerpts do
        assert_eq!(ask(&["id:RN-05"], false).await["id:RN-05"]["text"], "");
        std::fs::remove_dir_all(root).unwrap();
    }
}
