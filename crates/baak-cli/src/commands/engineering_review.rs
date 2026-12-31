//! CLI for local engineering reviews.

use anyhow::Result;
use clap::{Args, Subcommand};
use serde_json::{Map, Value, json};

use super::{Ctx, print, put, read_object};

#[derive(Subcommand)]
pub enum Cmd {
    /// Capture, investigate and revisit local Git changes with project context.
    EngineeringReview {
        #[command(subcommand)]
        action: Action,
    },
}

#[derive(Subcommand)]
pub enum Action {
    /// Create a review and capture its first Git snapshot.
    Create(Create),
    /// Show the facts, requirements and Changes a diff touches, without saving a review.
    Impact(Impact),
    /// List saved reviews, optionally filtered by Change, Spec or graph node.
    List(List),
    /// Read a saved review and its findings.
    Get(Read),
    /// Read captured changes and their project context.
    Context(Context),
    /// Submit observations as hypotheses, or report an interrupted attempt.
    Submit(RequiredInput),
    /// Record a finding's validation with evidence and an attempt to refute it.
    Validate(RequiredInput),
    /// Close the review with an optional summary.
    Finish(Finish),
    /// Capture a new run of the same review.
    Rerun(Review),
    /// Draft a corrective Change from selected confirmed findings.
    Propose(Propose),
}

#[derive(Args)]
struct Input {
    /// Read arguments from a JSON file or from stdin with '-'.
    #[arg(long)]
    from_json: Option<String>,
}

impl Input {
    fn read(self) -> Result<Map<String, Value>> {
        self.from_json
            .map(|path| read_object(&path, "review input"))
            .unwrap_or_else(|| Ok(Map::new()))
    }
}

#[derive(Args)]
pub struct RequiredInput {
    /// Review ID, if omitted from the JSON.
    id: Option<String>,
    /// Read the JSON payload from a file or from stdin with '-'.
    #[arg(long)]
    from_json: String,
}

#[derive(Args)]
pub struct Create {
    #[command(flatten)]
    input: Input,
    /// Review staged changes.
    #[arg(long, conflicts_with_all = ["branch", "range"])]
    staged: bool,
    /// Compare the current branch with its merge base against this local ref.
    #[arg(long, conflicts_with = "range")]
    branch: Option<String>,
    /// Compare two local commits or refs.
    #[arg(long, num_args = 2, value_names = ["BASE", "HEAD"])]
    range: Option<Vec<String>>,
    /// Include this repository (repeatable).
    #[arg(long)]
    repo: Vec<String>,
    /// Link a Change.
    #[arg(long)]
    change: Option<String>,
    /// Title for the saved review.
    #[arg(long)]
    title: Option<String>,
    /// Focus on architecture.
    #[arg(long)]
    architecture: bool,
    /// Focus on Specs.
    #[arg(long)]
    spec: bool,
    /// Focus on code.
    #[arg(long)]
    code: bool,
    /// Use the quick review profile.
    #[arg(long, conflicts_with = "deep")]
    quick: bool,
    /// Use the deep review profile.
    #[arg(long)]
    deep: bool,
}

#[derive(Args)]
pub struct Impact {
    /// Compare staged changes.
    #[arg(long, conflicts_with_all = ["branch", "range"])]
    staged: bool,
    /// Compare the current branch with its merge base against this local ref.
    #[arg(long, conflicts_with = "range")]
    branch: Option<String>,
    /// Compare two local commits or refs.
    #[arg(long, num_args = 2, value_names = ["BASE", "HEAD"])]
    range: Option<Vec<String>>,
    /// Include this repository (repeatable).
    #[arg(long)]
    repo: Vec<String>,
    /// Print only the Markdown, ready for a pull request.
    #[arg(long)]
    markdown: bool,
    /// Follow more relations and list more items.
    #[arg(long)]
    deep: bool,
}

fn target(staged: bool, branch: Option<String>, range: Option<Vec<String>>) -> Value {
    if let Some(range) = range {
        json!({"kind": "range", "base": range[0], "head": range[1]})
    } else if let Some(base) = branch {
        json!({"kind": "branch", "base": base})
    } else {
        json!({"kind": if staged { "staged" } else { "working_tree" }})
    }
}

#[derive(Args)]
struct Page {
    #[arg(long)]
    offset: Option<usize>,
    #[arg(long)]
    limit: Option<usize>,
}

impl Page {
    fn apply(self, input: &mut Map<String, Value>) {
        put(input, "offset", self.offset);
        put(input, "limit", self.limit);
    }
}

#[derive(Args)]
pub struct List {
    #[command(flatten)]
    input: Input,
    #[command(flatten)]
    page: Page,
    #[arg(long)]
    change: Option<String>,
    #[arg(long)]
    spec: Option<String>,
    #[arg(long)]
    node: Option<String>,
}

#[derive(Args)]
pub struct Review {
    #[command(flatten)]
    input: Input,
    /// Review ID.
    id: Option<String>,
}

impl Review {
    fn read(self) -> Result<Map<String, Value>> {
        let mut input = self.input.read()?;
        put(&mut input, "id", self.id);
        Ok(input)
    }
}

#[derive(Args)]
pub struct Read {
    #[command(flatten)]
    review: Review,
    #[arg(long)]
    run: Option<String>,
    /// Read the saved result without comparing it with the current workspace.
    #[arg(long)]
    no_check_stale: bool,
}

impl Read {
    fn read(self) -> Result<Map<String, Value>> {
        let mut input = self.review.read()?;
        put(&mut input, "runId", self.run);
        put(
            &mut input,
            "checkStale",
            self.no_check_stale.then_some(false),
        );
        Ok(input)
    }
}

#[derive(Args)]
pub struct Context {
    #[command(flatten)]
    read: Read,
    #[command(flatten)]
    page: Page,
    #[arg(long)]
    repo: Option<String>,
    #[arg(long)]
    path: Option<String>,
}

#[derive(Args)]
pub struct Finish {
    #[command(flatten)]
    review: Review,
    #[arg(long)]
    summary: Option<String>,
}

#[derive(Args)]
pub struct Propose {
    #[command(flatten)]
    review: Review,
    #[arg(long)]
    run: Option<String>,
    /// Confirmed finding ID (repeatable).
    #[arg(long)]
    finding: Vec<String>,
    /// Preview the proposed Change without saving it.
    #[arg(long)]
    simulate: bool,
}

impl Create {
    fn read(self) -> Result<Map<String, Value>> {
        let mut input = self.input.read()?;
        if self.staged
            || self.branch.is_some()
            || self.range.is_some()
            || !input.contains_key("target")
        {
            input.insert("target".into(), target(self.staged, self.branch, self.range));
        }
        if !self.repo.is_empty()
            && let Some(Value::Object(target)) = input.get_mut("target")
        {
            target.insert("repos".into(), json!(self.repo));
        }
        let modes: Vec<_> = [
            (self.code, "code"),
            (self.architecture, "architecture"),
            (self.spec, "spec"),
        ]
        .into_iter()
        .filter_map(|(selected, mode)| selected.then_some(mode))
        .collect();
        if !modes.is_empty() {
            input.remove("mode");
            input.insert("modes".into(), json!(modes));
        }
        put(&mut input, "title", self.title);
        put(&mut input, "changeId", self.change);
        put(
            &mut input,
            "profile",
            self.quick
                .then_some("quick")
                .or(self.deep.then_some("deep")),
        );
        Ok(input)
    }
}

pub async fn run(ctx: &Ctx, Cmd::EngineeringReview { action }: Cmd) -> Result<()> {
    let (action, input) = match action {
        Action::Impact(args) => {
            let mut target = target(args.staged, args.branch, args.range);
            target["repos"] = json!(args.repo);
            let mut input = Map::from_iter([("target".to_string(), target)]);
            put(&mut input, "profile", args.deep.then_some("deep"));
            let project = ctx.project().await?;
            let report = ctx.baak.engineering_review(&project, "impact", &Value::Object(input)).await?;
            if args.markdown {
                print!("{}", report["markdown"].as_str().unwrap_or_default());
                return Ok(());
            }
            return print(report);
        }
        Action::Create(args) => ("create", args.read()?),
        Action::List(args) => {
            let mut input = args.input.read()?;
            args.page.apply(&mut input);
            put(&mut input, "change", args.change);
            put(&mut input, "spec", args.spec);
            put(&mut input, "node", args.node);
            ("list", input)
        }
        Action::Get(args) => ("get", args.read()?),
        Action::Context(args) => {
            let mut input = args.read.read()?;
            args.page.apply(&mut input);
            put(&mut input, "repo", args.repo);
            put(&mut input, "path", args.path);
            ("context", input)
        }
        Action::Submit(RequiredInput { id, from_json }) => {
            let mut input = read_object(&from_json, "review input")?;
            put(&mut input, "id", id);
            ("submit", input)
        }
        Action::Validate(RequiredInput { id, from_json }) => {
            let mut input = read_object(&from_json, "review input")?;
            put(&mut input, "id", id);
            ("validate", input)
        }
        Action::Finish(args) => {
            let mut input = args.review.read()?;
            put(&mut input, "summary", args.summary);
            ("finish", input)
        }
        Action::Rerun(args) => ("rerun", args.read()?),
        Action::Propose(args) => {
            let mut input = args.review.read()?;
            put(&mut input, "runId", args.run);
            put(
                &mut input,
                "findings",
                (!args.finding.is_empty()).then_some(args.finding),
            );
            put(&mut input, "simulate", args.simulate.then_some(true));
            ("propose", input)
        }
    };
    let project = ctx.project().await?;
    print(
        ctx.baak
            .engineering_review(&project, action, &Value::Object(input))
            .await?,
    )
}
