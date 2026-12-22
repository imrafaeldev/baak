//! A folder chosen in the desktop app becomes a project with a valid, free name, once.

use crate::Baak;

#[tokio::test]
async fn folder_becomes_one_project_with_a_free_name() {
    let base = std::env::temp_dir().join(format!("baak-folder-{}", std::process::id()));
    let (first, second, symbols) = (base.join("a/Minha Loja"), base.join("b/minha-loja"), base.join("---"));
    for dir in [&first, &second, &symbols] {
        std::fs::create_dir_all(dir).unwrap();
    }
    let baak = Baak::new(baak_store::open("sqlite::memory:", Default::default()).await.unwrap());

    let project = baak.add_folder(&first).await.unwrap();
    assert_eq!(project.name, "minha-loja");
    assert_eq!(std::path::Path::new(project.root.as_deref().unwrap()), first.canonicalize().unwrap());
    assert_eq!(baak.add_folder(&first).await.unwrap().name, "minha-loja");
    assert_eq!(baak.add_folder(&second).await.unwrap().name, "minha-loja-2");
    assert_eq!(baak.add_folder(&symbols).await.unwrap().name, "project");
    assert_eq!(baak.projects().await.unwrap().len(), 3);
    assert_eq!(baak.add_folder(&base.join("missing")).await.unwrap_err().code, "NOT_FOUND");
    std::fs::remove_dir_all(&base).unwrap();
}
