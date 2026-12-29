//! Shared CLI, hook and MCP project resolution. Only local Git checkouts below an explicit
//! allowlist can create a project. Remote URLs are neither contacted nor stored.
use crate::{Baak, Result};
use baak_core::{BaakError, text};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Command;

fn allowed(path: &Path) -> bool {
    std::env::var_os("BAAK_AUTO_ROOTS").is_some_and(|roots| {
        std::env::split_paths(&roots)
            .filter(|r| r.is_absolute())
            .filter_map(|r| r.canonicalize().ok())
            .any(|r| r.parent().is_some() && path.starts_with(r))
    })
}

// A linked worktree shares the main repository's .git. Require both paths inside
// the allowlist, including the gitdir (submodules have their own checkout identity).
fn checkout(cwd: &Path, automatic: bool) -> Option<(PathBuf, PathBuf)> {
    if automatic && !allowed(cwd) {
        return None;
    }
    let root = cwd.ancestors().find(|p| p.join(".git").exists())?;
    if automatic && !allowed(root) {
        return None;
    }
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_COMMON_DIR")
        .args([
            "rev-parse",
            "--path-format=absolute",
            "--show-toplevel",
            "--git-common-dir",
            "--git-dir",
        ])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = std::str::from_utf8(&output.stdout).ok()?;
    let mut lines = stdout.lines();
    let top = Path::new(lines.next()?).canonicalize().ok()?;
    let common = Path::new(lines.next()?).canonicalize().ok()?;
    let git = Path::new(lines.next()?).canonicalize().ok()?;
    if lines.next().is_some() || top != root || (automatic && (!allowed(&common) || !allowed(&git))) {
        return None;
    }
    let main = if common == git {
        top.clone()
    } else {
        let main = common.parent()?;
        if common.file_name()? != ".git"
            || (automatic && !allowed(main))
            || !git.starts_with(common.join("worktrees"))
        {
            return None;
        }
        // A gitfile alone cannot claim another repository.
        let backlink = std::fs::read_to_string(git.join("gitdir")).ok()?;
        if Path::new(backlink.trim_end()).canonicalize().ok()? != top.join(".git") {
            return None;
        }
        main.to_owned()
    };
    Some((top, main))
}

pub(crate) fn local_root(root: PathBuf) -> PathBuf {
    if let Ok(cwd) = std::env::current_dir()
        && !cwd.starts_with(&root)
        && let Some((top, main)) = checkout(&cwd, false)
        && root.canonicalize().is_ok_and(|r| r == main)
    {
        return top;
    }
    root
}

impl Baak {
    pub async fn project_for_dir(&self, cwd: &Path) -> Result<String> {
        if let Some(p) = std::env::var("BAAK_PROJECT").ok().filter(|s| !s.is_empty()) {
            return Ok(p);
        }
        self.discover_project(cwd).await
    }

    /// Only registered roots are authoritative. Return equally specific matches for the caller to resolve.
    pub async fn registered_checkout(&self, cwd: &Path) -> Result<(Vec<String>, String)> {
        let cwd = cwd.canonicalize().unwrap_or_else(|_| cwd.to_owned());
        let checkout = checkout(&cwd, false);
        let main = checkout.as_ref().map(|(_, main)| main.as_path());
        let suggestion = text::slugify(main.unwrap_or(&cwd).file_name().unwrap_or_default().to_string_lossy().as_ref());
        let mut roots: std::collections::BTreeMap<_, _> = self.projects().await?
            .into_iter().filter_map(|p| Some((p.name, PathBuf::from(p.root?)))).collect();
        // A linked project still owns its checkout while its database is offline.
        let mut explicit = std::collections::BTreeSet::new();
        if let Some(catalog) = self.store().catalog() {
            for binding in catalog.bindings().await.map_err(crate::store_error)? {
                let id = binding.id();
                if let Some(root) = binding.root {
                    explicit.insert(id.clone());
                    roots.insert(id, PathBuf::from(root));
                }
            }
        }
        let mut ranked = Vec::new();
        for (name, root) in roots {
            let root = root.canonicalize().unwrap_or(root);
            if cwd.starts_with(&root) || main.is_some_and(|p| p.starts_with(&root)) {
                ranked.push(((root.components().count(), explicit.contains(&name)), name));
            }
        }
        let best = ranked.iter().map(|(depth, _)| *depth).max();
        Ok((ranked.into_iter().filter_map(|(depth, name)| (Some(depth) == best).then_some(name)).collect(), suggestion))
    }

    /// Caller has resolved any explicit project override. The nearest registered root wins.
    pub async fn discover_project(&self, cwd: &Path) -> Result<String> {
        if self.store().catalog().is_some() {
            let (projects, suggestion) = self.registered_checkout(cwd).await?;
            return match projects.as_slice() {
                [name] => Ok(name.clone()),
                [] => Err(BaakError::new("PROJECT_SELECTION_REQUIRED", "link the checkout or specify an existing project")
                    .at("project").hint(format!("open Projects or pass --project; suggested name: {suggestion}"))),
                _ => Err(BaakError::conflict("more than one project matches this checkout").at("project")),
            };
        }
        let cwd = cwd.canonicalize().unwrap_or_else(|_| cwd.to_owned());
        let projects = self.projects().await?;
        let roots: Vec<_> = projects
            .iter()
            .filter_map(|p| {
                let root = Path::new(p.root.as_deref()?);
                if root.as_os_str().is_empty() {
                    return None;
                }
                Some((
                    root.canonicalize().unwrap_or_else(|_| root.to_owned()),
                    &p.name,
                ))
            })
            .collect();
        if let Some((_, name)) = roots
            .iter()
            .filter(|(r, _)| cwd.starts_with(r))
            .max_by_key(|(r, _)| r.components().count())
        {
            return Ok((*name).clone());
        }
        let Some((_, main)) = checkout(&cwd, true) else {
            let name = cwd
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            if roots.iter().any(|(_, n)| **n == name) {
                return Err(BaakError::conflict(
                    "directory name belongs to a different root; specify project",
                )
                .at("project"));
            }
            return Ok(name);
        };
        if let Some((_, name)) = roots.iter().find(|(r, _)| *r == main) {
            return Ok((*name).clone());
        }
        let path = main
            .to_str()
            .ok_or_else(|| BaakError::invalid("non-UTF8 Git root"))?;
        let slug = text::slugify(&main.file_name().unwrap_or_default().to_string_lossy());
        let digest = format!("{:x}", Sha256::digest(path.as_bytes()));
        let name = format!(
            "{}-{}",
            if slug.is_empty() { "repo" } else { &slug },
            &digest[..12]
        );
        if let Err(error) = self.create_project(&name, Some(path), None).await {
            // A concurrent registrar may have won the unique key. Verify its binding.
            if !self
                .project(&name)
                .await
                .is_ok_and(|p| p.root.as_deref() == Some(path))
            {
                return Err(error);
            }
        }
        Ok(name)
    }
}
