//! Work that takes a while (an import, a clone): how far it is, and stopping it. The page that starts one names it.
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
        Arc, Mutex,
    },
};
use uuid::Uuid;

#[derive(Default)]
pub struct Job {
    done: AtomicU64,
    total: AtomicU64,
    stop: AtomicBool,
}
impl Job {
    pub fn at(&self, done: u64, total: u64) {
        self.done.store(done, Relaxed);
        self.total.store(total, Relaxed);
    }
    pub fn add(&self, more: u64) {
        self.done.fetch_add(more, Relaxed);
    }
    pub fn stopped(&self) -> bool {
        self.stop.load(Relaxed)
    }
}

#[derive(Default)]
pub struct Jobs(Mutex<HashMap<Uuid, Arc<Job>>>);
impl Jobs {
    fn all(&self) -> std::sync::MutexGuard<'_, HashMap<Uuid, Arc<Job>>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn run<T>(&self, id: Uuid, work: impl FnOnce(&Job) -> T) -> T {
        let job = Arc::new(Job::default());
        self.all().insert(id, job.clone());
        let out = work(&job);
        self.all().remove(&id);
        out
    }
    pub fn progress(&self, id: Uuid) -> Option<Value> {
        self.all().get(&id).map(|j| json!({ "done": j.done.load(Relaxed), "total": j.total.load(Relaxed) }))
    }
    pub fn stop(&self, id: Uuid) {
        if let Some(j) = self.all().get(&id) {
            j.stop.store(true, Relaxed);
        }
    }
}
