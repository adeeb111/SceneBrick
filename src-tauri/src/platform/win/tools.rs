// Programs SceneBrick starts for Draw's AI tools: without a console window, and never left behind.
/// A Windows job: every program in it, and what those start, ends when the job's handle closes (SceneBrick crashing, too).
pub struct Job(windows::Win32::Foundation::HANDLE);
impl Job {
    fn with(child: &std::process::Child) -> Option<Job> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        unsafe {
            let job = Job(CreateJobObjectW(None, windows::core::PCWSTR::null()).ok()?);
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, (&raw const info).cast(), std::mem::size_of_val(&info) as u32).ok()?;
            AssignProcessToJobObject(job.0, HANDLE(child.as_raw_handle())).ok()?;
            Some(job)
        }
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        let _ = unsafe { windows::Win32::Foundation::CloseHandle(self.0) };
    }
}


/// Starts a program, and what ends everything it started when it is dropped.
pub fn spawn_tool(mut c: std::process::Command) -> std::io::Result<(std::process::Child, Option<Job>)> {
    use std::os::windows::process::CommandExt;
    /* CREATE_NO_WINDOW: no console flashes up */
    c.creation_flags(0x0800_0000);
    let child = c.spawn()?;
    let job = Job::with(&child);
    Ok((child, job))
}
