use std::sync::{Mutex, MutexGuard};

/// Acquires a mutex and logs an error if a prior panic poisoned it, rather than silently
/// hiding invariant corruption.
pub fn lock_unpoisoned<'a, T>(mutex: &'a Mutex<T>, name: &'static str) -> MutexGuard<'a, T> {
    match mutex.lock() {
        Ok(guard) => guard,
        Err(poisoned) => {
            tracing::error!(mutex = name, "Recovered poisoned mutex lock");
            poisoned.into_inner()
        }
    }
}
