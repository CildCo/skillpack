use skillpack_lib::config::load_config;
use skillpack_lib::installed::list_installed_packages;
use skillpack_lib::registry_cache::{
    get_registry_status, load_registry_translations_for, read_registry_cache_for,
    slim_registry_index,
};
use std::time::Instant;

#[tokio::test]
#[ignore]
async fn perf_smoke_real_home() {
    let home = match std::env::var("SKILLPACK_PERF_HOME") {
        Ok(value) if !value.trim().is_empty() => value,
        _ => return,
    };
    let config = load_config(&home).await.unwrap();

    let started = Instant::now();
    let entries_len = {
        let cache = read_registry_cache_for(&home, &config).await.unwrap();
        cache
            .index
            .as_ref()
            .map(|index| index.entries.len())
            .unwrap_or(0)
    };
    println!(
        "read_registry_cache_for(cold): {} ms, entries={entries_len}",
        started.elapsed().as_millis()
    );

    for round in 0..3 {
        let started = Instant::now();
        let cache = read_registry_cache_for(&home, &config).await.unwrap();
        let elapsed = started.elapsed().as_millis();
        println!(
            "read_registry_cache_for(warm {round}): {elapsed} ms, entries={}",
            cache
                .index
                .as_ref()
                .map(|index| index.entries.len())
                .unwrap_or(0)
        );
    }

    for round in 0..3 {
        let started = Instant::now();
        let cache = read_registry_cache_for(&home, &config).await.unwrap();
        let read_ms = started.elapsed().as_millis();
        let started = Instant::now();
        let packages = match cache.index.as_deref() {
            Some(index) => list_installed_packages(&home, &index.entries)
                .await
                .unwrap(),
            None => list_installed_packages(&home, &[]).await.unwrap(),
        };
        println!(
            "skills_list_packages({round}): read={read_ms} ms, list={} ms, packages={}",
            started.elapsed().as_millis(),
            packages.packages.len()
        );
    }

    let started = Instant::now();
    let status = get_registry_status(&home, &config).await.unwrap();
    println!(
        "get_registry_status: {} ms, entries={}",
        started.elapsed().as_millis(),
        status.entry_count
    );

    let started = Instant::now();
    let translations = load_registry_translations_for(&home, &config).await;
    println!(
        "load_registry_translations_for: {} ms, entries={}",
        started.elapsed().as_millis(),
        translations.entries.len()
    );

    let started = Instant::now();
    let cache = read_registry_cache_for(&home, &config).await.unwrap();
    let slim = cache.index.as_deref().map(slim_registry_index);
    let bytes = slim
        .as_ref()
        .map(|value| serde_json::to_string(value).unwrap().len())
        .unwrap_or(0);
    println!(
        "registry_index(slim serialize): {} ms, bytes={bytes}",
        started.elapsed().as_millis()
    );
}
