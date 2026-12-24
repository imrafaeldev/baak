//! The local Baak server: reuses the one already answering or runs the bundled `baak serve`, and brings it back if it ends.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Port the agents' links point to (`baak serve` default).
const PORT: u16 = 7420;
const START_LIMIT: Duration = Duration::from_secs(60);

pub enum Event {
    /// The app answers at this port.
    Ready(u16),
    /// The server ended or did not answer; another attempt follows.
    Failed,
}

pub struct Server {
    baak: PathBuf,
    web: PathBuf,
    log: PathBuf,
    child: Mutex<Option<Child>>,
    stopping: AtomicBool,
}

impl Server {
    pub fn new(baak: PathBuf, web: PathBuf, log: PathBuf) -> Self {
        Self {
            baak,
            web,
            log,
            child: Mutex::new(None),
            stopping: AtomicBool::new(false),
        }
    }

    pub fn log(&self) -> &std::path::Path {
        &self.log
    }

    /// A `baak` command that never opens a console and sees the programs of the person's terminal.
    pub fn command(&self) -> Command {
        #[cfg_attr(not(any(windows, target_os = "macos")), allow(unused_mut))]
        let mut command = Command::new(&self.baak);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        #[cfg(target_os = "macos")]
        if let Some(path) = shell_path() {
            command.env("PATH", path);
        }
        command
    }

    /// Keeps a server answering until [`Self::stop`]. Blocks: run it in its own thread.
    pub fn supervise(&self, notify: impl Fn(Event)) {
        let mut wait = Duration::from_secs(1);
        while !self.stopping() {
            if is_baak(PORT) {
                notify(Event::Ready(PORT));
                while is_baak(PORT) && !self.stopping() {
                    std::thread::sleep(Duration::from_secs(3));
                }
                continue;
            }
            let started = Instant::now();
            if let Some(port) = self.start() {
                notify(Event::Ready(port));
                while !self.exited() {
                    std::thread::sleep(Duration::from_millis(500));
                }
            }
            if self.stopping() {
                return;
            }
            self.kill();
            if started.elapsed() > START_LIMIT {
                wait = Duration::from_secs(1);
            }
            notify(Event::Failed);
            std::thread::sleep(wait);
            wait = (wait * 2).min(Duration::from_secs(30));
        }
    }

    /// Runs `baak serve` and returns its port once it answers (the setup assistant, when one was left unfinished, answers too).
    fn start(&self) -> Option<u16> {
        let port = free_port()?;
        let log = std::fs::OpenOptions::new().create(true).append(true).open(&self.log).ok()?;
        let mut command = self.command();
        command
            .args(["serve", "--addr", &format!("127.0.0.1:{port}"), "--web"])
            .arg(&self.web)
            // the server ends when this pipe closes, even if the app crashes
            .env("BAAK_EXIT_WITH_PARENT", "1")
            .env("BAAK_DEFAULT_DATABASE", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(log);
        if let Some(home) = std::env::home_dir() {
            command.current_dir(home);
        }
        {
            let mut child = self.child.lock().unwrap();
            if self.stopping() {
                return None;
            }
            *child = Some(command.spawn().ok()?);
        }
        let limit = Instant::now() + START_LIMIT;
        while Instant::now() < limit && !self.exited() {
            if get(port, "/api/locale").is_some() {
                return Some(port);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        None
    }

    fn stopping(&self) -> bool {
        self.stopping.load(Ordering::SeqCst)
    }

    fn exited(&self) -> bool {
        match self.child.lock().unwrap().as_mut() {
            Some(child) => !matches!(child.try_wait(), Ok(None)),
            None => true,
        }
    }

    fn kill(&self) {
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    pub fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        self.kill();
    }
}

fn free_port() -> Option<u16> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, PORT))
        .or_else(|_| TcpListener::bind((Ipv4Addr::LOCALHOST, 0)))
        .and_then(|listener| listener.local_addr())
        .map(|addr| addr.port())
        .ok()
}

fn is_baak(port: u16) -> bool {
    get(port, "/api/health").is_some_and(|r| r.contains("\"app\":\"baak\""))
}

/// Whether the installation language is English.
pub fn english(port: u16) -> bool {
    get(port, "/api/locale").is_some_and(|r| r.contains("\"en"))
}

/// The whole response of a local `GET`; `None` when nothing answers.
fn get(port: u16, path: &str) -> Option<String> {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let limit = Some(Duration::from_secs(5));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(500)).ok()?;
    stream.set_read_timeout(limit).ok()?;
    stream.set_write_timeout(limit).ok()?;
    // in one piece: a server that answers and closes after the first bytes would reset the connection
    let request = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).ok()?;
    let mut response = Vec::new();
    stream.take(64 * 1024).read_to_end(&mut response).ok()?;
    let response = String::from_utf8_lossy(&response).into_owned();
    response.starts_with("HTTP/1.1 ").then_some(response)
}

/// `PATH` of the login shell: apps opened from the Finder do not get it, and the agents' programs live there.
#[cfg(target_os = "macos")]
fn shell_path() -> Option<String> {
    static PATH: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    PATH.get_or_init(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let (send, receive) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let output = Command::new(shell)
                .args(["-lc", "printf '\\n%s' \"$(/usr/bin/printenv PATH)\""])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output();
            let _ = send.send(output);
        });
        let output = receive.recv_timeout(Duration::from_secs(5)).ok()?.ok()?;
        let text = String::from_utf8(output.stdout).ok()?;
        text.lines().last().map(str::trim).filter(|p| !p.is_empty()).map(String::from)
    })
    .clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(body: &'static str) -> u16 {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0; 1024]);
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len());
            }
        });
        port
    }

    #[test]
    fn only_a_baak_server_is_reused() {
        assert!(is_baak(answer(r#"{"ok":true,"app":"baak","backend":"sqlite","version":"0.8.0"}"#)));
        // another service answering in the same format: another port is used
        assert!(!is_baak(answer(r#"{"ok":true,"backend":"sqlite","version":"0.7.2"}"#)));
        assert!(!is_baak(answer("<html>another program</html>")));
    }

    #[test]
    fn language_follows_the_installation() {
        assert!(english(answer(r#"{"language":"en-US"}"#)));
        assert!(!english(answer(r#"{"language":"pt-BR"}"#)));
        assert!(!english(answer(r#"{"language":null}"#)));
    }
}
