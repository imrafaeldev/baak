use anyhow::{Context, Result};
use baak_core::model::{ChangeSet, DocumentWrite, Edge, JournalEntry, Node, Task};
use baak_core::{locale, time};
use baak_store::{
    NewProjectImport, Store, StoreError,
    catalog::{BUILTIN_PROJECT_KIND, Catalog, FIRST_STEPS, first_steps_name},
};
use chrono::TimeDelta;
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct Fixture {
    nodes: Vec<Node>,
    edges: Vec<Edge>,
    tasks: Vec<Task>,
    documents: Vec<FixtureDocument>,
    journal: Vec<JournalEntry>,
}

#[derive(Deserialize)]
struct FixtureDocument {
    kind: String,
    id: String,
    content_type: String,
    body: Value,
}

pub(super) async fn provision(catalog: &Catalog, url: &str) -> Result<String> {
    let store = baak_store::open(url, Default::default()).await?;
    let project = ensure_project(store.as_ref()).await?;
    Ok(catalog.register_local_project(url, &project).await?)
}

pub(crate) async fn has_user_projects(store: &dyn Store) -> Result<bool> {
    for project in store.list_projects().await? {
        if !first_steps_name(&project.name) || !is_example(store, &project.name).await? {
            return Ok(true);
        }
    }
    Ok(false)
}

async fn ensure_project(store: &dyn Store) -> Result<String> {
    let mut existing = store.list_projects().await?;
    existing.retain(|project| first_steps_name(&project.name));
    for project in existing {
        if is_example(store, &project.name).await? {
            return Ok(project.name);
        }
    }
    let import = load_fixture()?;
    for suffix in 1.. {
        let name = if suffix == 1 {
            FIRST_STEPS.to_owned()
        } else {
            format!("{FIRST_STEPS}-{suffix}")
        };
        match store.create_imported_project(&name, &import).await {
            Ok(_) => return Ok(name),
            Err(StoreError::ProjectExists(_)) if is_example(store, &name).await? => {
                return Ok(name);
            }
            Err(StoreError::ProjectExists(_)) => continue,
            Err(error) => return Err(error.into()),
        }
    }
    unreachable!("project names are unbounded")
}

async fn is_example(store: &dyn Store, name: &str) -> Result<bool> {
    Ok(store
        .get_document(name, BUILTIN_PROJECT_KIND, FIRST_STEPS)
        .await?
        .is_some())
}

fn load_fixture() -> Result<NewProjectImport> {
    // Snapshots from the regular graph, Canvas, Change and review commands.
    let file = match locale::current() {
        locale::Locale::English => include_str!("examples/en-US.json"),
        locale::Locale::Portuguese => include_str!("examples/pt-BR.json"),
    };
    let mut fixture: Fixture = serde_json::from_str(file)?;
    let now = time::now();
    for cycle in fixture
        .nodes
        .iter_mut()
        .map(|node| &mut node.cycle)
        .chain(fixture.edges.iter_mut().map(|edge| &mut edge.cycle))
    {
        let expired = cycle.next_review_at < cycle.created_at;
        let offset = now - cycle.created_at;
        cycle.created_at = now;
        cycle.validated_at += offset;
        cycle.next_review_at = if expired {
            now - TimeDelta::days(1)
        } else {
            cycle.next_review_at + offset
        };
        for entry in &mut cycle.history {
            entry.at += offset;
        }
    }
    for (index, entry) in fixture.journal.iter_mut().rev().enumerate() {
        entry.at = now - TimeDelta::seconds(index as i64);
    }
    let mut documents = fixture
        .documents
        .into_iter()
        .map(|document| -> Result<DocumentWrite> {
            let body = if document.content_type == "application/json" {
                document.body.to_string()
            } else {
                document
                    .body
                    .as_str()
                    .context("invalid text in first steps fixture")?
                    .to_owned()
            };
            Ok(DocumentWrite {
                kind: document.kind,
                id: document.id,
                content_type: document.content_type,
                body,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    documents.push(DocumentWrite {
        kind: BUILTIN_PROJECT_KIND.into(),
        id: FIRST_STEPS.into(),
        content_type: "application/json".into(),
        body: r#"{"version":1}"#.into(),
    });
    Ok(NewProjectImport {
        schema: Default::default(),
        root: None,
        changes: ChangeSet {
            upsert_nodes: fixture.nodes,
            upsert_edges: fixture.edges,
            upsert_tasks: fixture.tasks,
            put_documents: documents,
            ..Default::default()
        },
        journal: fixture.journal,
        sessions: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn concurrent_startups_seed_once_and_preserve_a_same_name_project() {
        let store = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        let (first, second) = tokio::join!(
            ensure_project(store.as_ref()),
            ensure_project(store.as_ref())
        );
        assert_eq!(first.unwrap(), FIRST_STEPS);
        assert_eq!(second.unwrap(), FIRST_STEPS);
        assert_eq!(store.list_projects().await.unwrap().len(), 1);
        assert!(!has_user_projects(store.as_ref()).await.unwrap());

        let other_installation = baak_store::open("sqlite::memory:", Default::default())
            .await
            .unwrap();
        other_installation
            .create_project(FIRST_STEPS, None, &Default::default())
            .await
            .unwrap();
        assert!(
            has_user_projects(other_installation.as_ref())
                .await
                .unwrap()
        );
        assert_eq!(
            ensure_project(other_installation.as_ref()).await.unwrap(),
            "primeiros-passos-2"
        );
        assert!(
            other_installation
                .load_graph(FIRST_STEPS)
                .await
                .unwrap()
                .0
                .nodes
                .is_empty()
        );
    }
}
