//! `pharos setup-purge` (FIX-53): what the uninstaller's hooks call when the
//! person ticks «Eliminar los datos de la aplicación». The installer removes
//! the folders itself; the secrets Pharos keeps in Windows Credential Manager
//! (the cached session, the database key, the AI keys and the CLI's tokens,
//! ADR-0006) are in no folder, so an uninstall that "deleted everything" still
//! opened the next install signed in. This command removes them.
//!
//! Only Pharos' own entries go: `keyring` stores a secret as a generic
//! credential whose target is `<account>.<service>` and whose user name is
//! the account, so an entry is ours when its target is exactly its user name,
//! a dot, and one of our services.

use crate::exit::{Exit, Failure};

/// The keychain services of Pharos: the desktop (`session`, `db-key`), its AI
/// keys, the CLI's tokens, and what the Rust tests leave when they are killed.
pub const SERVICES: &[&str] = &["pharos", "pharos-ai", "Pharos CLI", "pharos-test"];

/// The service of a credential with this target and user name, when it is one
/// of `services`.
pub fn service_of<'a>(target: &str, user: &str, services: &[&'a str]) -> Option<&'a str> {
    if user.is_empty() {
        return None;
    }
    let service = target.strip_prefix(user)?.strip_prefix('.')?;
    services.iter().copied().find(|s| *s == service)
}

/// Deletes every credential of `services`; returns how many went.
#[cfg(windows)]
pub fn purge(services: &[&str]) -> Result<usize, String> {
    let mut deleted = 0;
    for (target, user) in cred::list()? {
        if service_of(&target, &user, services).is_some() {
            cred::delete(&target)?;
            deleted += 1;
        }
    }
    Ok(deleted)
}

/// The command: `pharos setup-purge`.
pub fn command(args: &[String]) -> Result<String, Failure> {
    if !args.is_empty() {
        return Err(Failure::usage("unknown-option", "err.unknown-option")
            .arg(args.join(" "))
            .arg("setup-purge"));
    }
    #[cfg(windows)]
    {
        let deleted = purge(SERVICES)
            .map_err(|e| Failure::new(Exit::Internal, "purge", "err.internal").detail(e))?;
        Ok(format!("Purge: {deleted} credential(s) deleted"))
    }
    #[cfg(not(windows))]
    {
        Err(Failure::new(Exit::Usage, "not-available", "err.command-later").arg("setup-purge"))
    }
}

#[cfg(windows)]
mod cred {
    use std::ptr::null_mut;

    use windows_sys::Win32::Foundation::{GetLastError, ERROR_NOT_FOUND};
    use windows_sys::Win32::Security::Credentials::{
        CredDeleteW, CredEnumerateW, CredFree, CREDENTIALW, CRED_TYPE_GENERIC,
    };

    /// A NUL-terminated UTF-16 string as a `String` (empty for null).
    ///
    /// # Safety
    /// `p` is null or points at a NUL-terminated UTF-16 string.
    unsafe fn text(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, len))
    }

    /// Target and user name of every generic credential of this user.
    pub fn list() -> Result<Vec<(String, String)>, String> {
        let mut count: u32 = 0;
        let mut creds: *mut *mut CREDENTIALW = null_mut();
        // SAFETY: no filter; the out pointers are valid for the call.
        let ok = unsafe { CredEnumerateW(null_mut(), 0, &mut count, &mut creds) };
        if ok == 0 {
            // SAFETY: reads the calling thread's last error.
            let code = unsafe { GetLastError() };
            if code == ERROR_NOT_FOUND {
                return Ok(Vec::new());
            }
            return Err(format!("listing the credentials: error {code}"));
        }
        let mut found = Vec::new();
        // SAFETY: `creds` holds `count` valid pointers until CredFree.
        unsafe {
            for i in 0..count as usize {
                let c = &**creds.add(i);
                if c.Type == CRED_TYPE_GENERIC {
                    found.push((text(c.TargetName), text(c.UserName)));
                }
            }
            CredFree(creds.cast());
        }
        Ok(found)
    }

    /// Deletes the generic credential `target`; one already gone is fine.
    pub fn delete(target: &str) -> Result<(), String> {
        let wide: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: a NUL-terminated name.
        let ok = unsafe { CredDeleteW(wide.as_ptr(), CRED_TYPE_GENERIC, 0) };
        if ok == 0 {
            // SAFETY: reads the calling thread's last error.
            let code = unsafe { GetLastError() };
            if code != ERROR_NOT_FOUND {
                return Err(format!("deleting the credential {target}: error {code}"));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_entries_of_a_pharos_service_are_ours() {
        let s = SERVICES;
        assert_eq!(service_of("session.pharos", "session", s), Some("pharos"));
        assert_eq!(service_of("db-key.pharos", "db-key", s), Some("pharos"));
        assert_eq!(
            service_of("ai-key.gemini.pharos-ai", "ai-key.gemini", s),
            Some("pharos-ai")
        );
        assert_eq!(
            service_of("https://x.example.Pharos CLI", "https://x.example", s),
            Some("Pharos CLI")
        );
        assert_eq!(
            service_of("session-e2e-run1.pharos", "session-e2e-run1", s),
            Some("pharos")
        );
        // Another program's entries, even with a look-alike name.
        assert_eq!(service_of("git:https://github.com", "ana", s), None);
        assert_eq!(service_of("backup.pharos", "ana", s), None);
        assert_eq!(service_of("session.pharos-other", "session", s), None);
        assert_eq!(service_of("session.pharos", "", s), None);
        assert_eq!(service_of("sessionpharos", "session", s), None);
    }

    #[test]
    fn the_command_takes_no_arguments() {
        assert_eq!(command(&["all".to_string()]).unwrap_err().exit, Exit::Usage);
    }

    /// The real Credential Manager, on two services of the test's own: one is
    /// purged, the other is left alone.
    #[cfg(all(windows, feature = "local"))]
    #[test]
    fn a_purge_removes_every_entry_of_its_services_and_no_other() {
        use pharos_core::keychain;
        let id = uuid::Uuid::new_v4();
        let gone = format!("pharos-purge-test-{id}");
        let kept = format!("pharos-purge-kept-{id}");
        keychain::write(&gone, "session", "a").unwrap();
        keychain::write(&gone, "ai-key.gemini", "b").unwrap();
        keychain::write(&kept, "session", "c").unwrap();
        let deleted = purge(&[gone.as_str()]);
        let left = keychain::read(&kept, "session");
        let _ = keychain::delete(&kept, "session");
        assert_eq!(deleted, Ok(2));
        assert_eq!(keychain::read(&gone, "session"), Ok(None));
        assert_eq!(keychain::read(&gone, "ai-key.gemini"), Ok(None));
        assert_eq!(left, Ok(Some("c".into())));
        // Nothing left to delete the second time.
        assert_eq!(purge(&[gone.as_str()]), Ok(0));
    }
}
