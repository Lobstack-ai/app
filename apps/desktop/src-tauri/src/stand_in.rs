//! What this .exe does when the daemon runs it for a log-in, instead of being
//! the app (2026-12-28). Nothing here needs the app, so
//! `scripts/plan-logins.mjs` builds this one file on Windows and runs the real
//! log-ins with it.

/// The environment variable that says "you are being run as the browser".
const CATCH: &str = "LOBSTACK_PAGE_FILE";

/// Claude Code opens its log-in page with whatever `BROWSER` names, one
/// program and no arguments. On Windows that has to be an .exe, so it is this
/// one: run that way it writes the address down for the daemon that is
/// waiting for it (runtime/src/loginPage.ts), and is over before it is an app.
pub fn caught() -> bool {
    let Some(file) = std::env::var_os(CATCH) else {
        return false;
    };
    let page = std::env::args()
        .skip(1)
        .map(|a| a.trim_matches('"').to_string())
        .find(|a| a.starts_with("https://"));
    if let Some(page) = page {
        // Only ever a file the daemon made for this.
        if let Ok(mut f) = std::fs::OpenOptions::new().write(true).truncate(true).open(file) {
            use std::io::Write as _;
            let _ = f.write_all(page.as_bytes());
        }
    }
    true
}

/// Names the program to run with nothing allowed to start from it.
#[cfg(windows)]
const ALONE: &str = "LOBSTACK_RUN_ALONE";

/// Copilot prints its page and its code, and then opens the person's browser
/// as well, with no way to say no (1.0.112 runs `rundll32 url.dll`). Windows
/// can start a program that may not start others, which Node can't ask for, so
/// the daemon runs this .exe, and this runs Copilot that way. It then says the
/// browser didn't open and waits, which is what is wanted. Checked on Windows
/// Server 2025, 2026-12-28.
#[cfg(windows)]
pub fn alone() -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess, InitializeProcThreadAttributeList, UpdateProcThreadAttribute, WaitForSingleObject,
        DETACHED_PROCESS, EXTENDED_STARTUPINFO_PRESENT, INFINITE, PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY, STARTF_USESTDHANDLES, STARTUPINFOEXW,
    };
    // `DETACHED_PROCESS`: with no console at all, no window can show and Windows
    // has no conhost.exe to start for a program that may not start anything.
    /// PROCESS_CREATION_CHILD_PROCESS_RESTRICTED (winbase.h).
    const NO_CHILDREN: u32 = 1;

    let Some(program) = std::env::var_os(ALONE) else {
        return false;
    };
    std::env::remove_var(ALONE);
    let mut line = format!("\"{}\"", program.to_string_lossy());
    for a in std::env::args().skip(1) {
        line.push_str(&format!(" \"{a}\""));
    }
    let mut line: Vec<u16> = line.encode_utf16().chain(Some(0)).collect();
    // SAFETY: every pointer is to a local that outlives the call, and the
    // attribute list is as long as Windows says it has to be.
    let code = unsafe {
        let mut size = 0usize;
        InitializeProcThreadAttributeList(std::ptr::null_mut(), 1, 0, &mut size);
        let mut list = vec![0usize; size.div_ceil(std::mem::size_of::<usize>())];
        let mut start: STARTUPINFOEXW = std::mem::zeroed();
        start.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
        start.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        start.StartupInfo.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
        start.StartupInfo.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        start.StartupInfo.hStdError = GetStdHandle(STD_ERROR_HANDLE);
        start.lpAttributeList = list.as_mut_ptr().cast();
        let set = InitializeProcThreadAttributeList(start.lpAttributeList, 1, 0, &mut size) != 0
            && UpdateProcThreadAttribute(
                start.lpAttributeList,
                0,
                PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY as usize,
                std::ptr::from_ref(&NO_CHILDREN).cast(),
                std::mem::size_of::<u32>(),
                std::ptr::null_mut(),
                std::ptr::null(),
            ) != 0;
        let mut made: PROCESS_INFORMATION = std::mem::zeroed();
        let ran = set
            && CreateProcessW(
                std::ptr::null(),
                line.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
                EXTENDED_STARTUPINFO_PRESENT | DETACHED_PROCESS,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::from_ref(&start).cast(),
                &mut made,
            ) != 0;
        let mut code = 1u32;
        if ran {
            WaitForSingleObject(made.hProcess, INFINITE);
            GetExitCodeProcess(made.hProcess, &mut code);
            for h in [made.hThread, made.hProcess] as [HANDLE; 2] {
                CloseHandle(h);
            }
        }
        if set {
            DeleteProcThreadAttributeList(start.lpAttributeList);
        }
        code
    };
    std::process::exit(code as i32);
}

#[cfg(not(windows))]
pub fn alone() -> bool {
    false
}
