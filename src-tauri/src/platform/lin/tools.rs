// Programs SceneBrick starts: they end with it.
use std::process::Command;

/// The program ends with SceneBrick by itself: nothing has to be kept for it.
pub struct Job;

pub fn spawn_tool(c: Command) -> std::io::Result<(std::process::Child, Option<Job>)> {
    spawn_kept(c).map(|c| (c, None))
}

/// Starts a program that ends with SceneBrick, also when SceneBrick is killed. The system watches the thread that
/// started it, not the whole program, so one thread that never ends starts them all.
pub fn spawn_kept(mut c: Command) -> std::io::Result<std::process::Child> {
    use std::os::unix::process::CommandExt;
    use std::sync::mpsc::{channel, Sender};
    type Ask = (Command, Sender<std::io::Result<std::process::Child>>);
    static KEEPER: std::sync::OnceLock<std::sync::Mutex<Sender<Ask>>> = std::sync::OnceLock::new();
    /* only a call the system allows there: nothing is taken from memory between the two programs */
    unsafe {
        c.pre_exec(|| {
            libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM);
            Ok(())
        });
    }
    let keeper = KEEPER.get_or_init(|| {
        let (tx, rx) = channel::<Ask>();
        std::thread::spawn(move || {
            for (mut c, back) in rx {
                let _ = back.send(c.spawn());
            }
        });
        std::sync::Mutex::new(tx)
    });
    let gone = || std::io::Error::other("the program could not be started");
    let (tx, rx) = channel();
    keeper.lock().unwrap_or_else(|e| e.into_inner()).send((c, tx)).map_err(|_| gone())?;
    rx.recv().map_err(|_| gone())?
}
