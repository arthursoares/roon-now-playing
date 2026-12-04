use std::ffi::{c_char, c_int, c_long, c_void, CString};
use std::fmt;
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crate::capture::DacInfo;
use crate::dsp::Analysis;

const PUBLISH_PATH: &str = "/api/experimental/audio-signal";
const CONTROL_PATH: &str = "/api/experimental/audio-signal/control";
const REQUEST_TIMEOUT_MS: c_long = 2_000;
#[cfg(not(test))]
const CONTROL_POLL_INTERVAL: Duration = Duration::from_secs(2);
#[cfg(test)]
const CONTROL_POLL_INTERVAL: Duration = Duration::from_millis(40);
#[cfg(not(test))]
const CONTROL_LEASE: Duration = Duration::from_secs(6);
#[cfg(test)]
const CONTROL_LEASE: Duration = Duration::from_millis(120);
const INITIAL_BACKOFF: Duration = Duration::from_millis(250);
const MAX_BACKOFF: Duration = Duration::from_secs(5);
const DIAGNOSTIC_INTERVAL: Duration = Duration::from_secs(10);

// Values from curl/curl.h. These are part of libcurl's stable public C ABI.
const CURLOPT_WRITEDATA: c_int = 10_001;
const CURLOPT_URL: c_int = 10_002;
const CURLOPT_PROXY: c_int = 10_004;
const CURLOPT_WRITEFUNCTION: c_int = 20_011;
const CURLOPT_POSTFIELDS: c_int = 10_015;
const CURLOPT_HTTPHEADER: c_int = 10_023;
const CURLOPT_POST: c_int = 47;
const CURLOPT_HTTPGET: c_int = 80;
const CURLOPT_FOLLOWLOCATION: c_int = 52;
const CURLOPT_SSL_VERIFYPEER: c_int = 64;
const CURLOPT_SSL_VERIFYHOST: c_int = 81;
const CURLOPT_NOSIGNAL: c_int = 99;
const CURLOPT_POSTFIELDSIZE_LARGE: c_int = 30_120;
const CURLOPT_TIMEOUT_MS: c_int = 155;
const CURLOPT_CONNECTTIMEOUT_MS: c_int = 156;
const CURLOPT_NOPROXY: c_int = 10_177;
const CURLINFO_RESPONSE_CODE: c_int = 0x20_0002;
const CURL_GLOBAL_DEFAULT: c_long = 3;
const CURL_OK: c_int = 0;

#[repr(C)]
struct CurlSlist {
    data: *mut c_char,
    next: *mut CurlSlist,
}

type EasyInit = unsafe extern "C" fn() -> *mut c_void;
type EasyCleanup = unsafe extern "C" fn(*mut c_void);
type EasySetopt = unsafe extern "C" fn(*mut c_void, c_int, ...) -> c_int;
type EasyPerform = unsafe extern "C" fn(*mut c_void) -> c_int;
type EasyGetinfo = unsafe extern "C" fn(*mut c_void, c_int, ...) -> c_int;
type SlistAppend = unsafe extern "C" fn(*mut CurlSlist, *const c_char) -> *mut CurlSlist;
type SlistFreeAll = unsafe extern "C" fn(*mut CurlSlist);
type GlobalInit = unsafe extern "C" fn(c_long) -> c_int;

struct CurlApi {
    easy_init: EasyInit,
    easy_cleanup: EasyCleanup,
    easy_setopt: EasySetopt,
    easy_perform: EasyPerform,
    easy_getinfo: EasyGetinfo,
    slist_append: SlistAppend,
    slist_free_all: SlistFreeAll,
    global_init: GlobalInit,
}

// The loaded entry points and module handle are process-wide code addresses. The
// API value is moved to one worker and never mutated or called concurrently.
unsafe impl Send for CurlApi {}

impl CurlApi {
    fn load() -> Result<Self, String> {
        let module = load_libcurl()?;
        // Keep the module loaded for the process lifetime. libcurl global state
        // also intentionally remains initialized, avoiding teardown races with
        // another Publisher in tests or an embedding process.
        let api = unsafe {
            Self {
                easy_init: load_symbol(module, b"curl_easy_init\0")?,
                easy_cleanup: load_symbol(module, b"curl_easy_cleanup\0")?,
                easy_setopt: load_symbol(module, b"curl_easy_setopt\0")?,
                easy_perform: load_symbol(module, b"curl_easy_perform\0")?,
                easy_getinfo: load_symbol(module, b"curl_easy_getinfo\0")?,
                slist_append: load_symbol(module, b"curl_slist_append\0")?,
                slist_free_all: load_symbol(module, b"curl_slist_free_all\0")?,
                global_init: load_symbol(module, b"curl_global_init\0")?,
            }
        };

        static GLOBAL_INIT: OnceLock<Result<(), c_int>> = OnceLock::new();
        match GLOBAL_INIT.get_or_init(|| {
            // SAFETY: the function came from the loaded libcurl module and the
            // stable CURL_GLOBAL_DEFAULT bit mask requires no borrowed memory.
            let result = unsafe { (api.global_init)(CURL_GLOBAL_DEFAULT) };
            (result == CURL_OK).then_some(()).ok_or(result)
        }) {
            Ok(()) => Ok(api),
            Err(_) => Err("could not initialize the HTTP transport".into()),
        }
    }
}

#[cfg(target_os = "linux")]
#[link(name = "dl")]
extern "C" {
    fn dlopen(filename: *const c_char, flags: c_int) -> *mut c_void;
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

#[cfg(target_os = "macos")]
extern "C" {
    fn dlopen(filename: *const c_char, flags: c_int) -> *mut c_void;
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

const RTLD_NOW: c_int = 2;
#[cfg(target_os = "linux")]
const RTLD_LOCAL: c_int = 0;
#[cfg(target_os = "macos")]
const RTLD_LOCAL: c_int = 4;

fn load_libcurl() -> Result<*mut c_void, String> {
    #[cfg(target_os = "linux")]
    const CANDIDATES: &[&[u8]] = &[b"libcurl.so.4\0", b"/lib/aarch64-linux-gnu/libcurl.so.4\0"];
    #[cfg(target_os = "macos")]
    const CANDIDATES: &[&[u8]] = &[b"/usr/lib/libcurl.4.dylib\0", b"libcurl.4.dylib\0"];

    for candidate in CANDIDATES {
        // SAFETY: every candidate is a static NUL-terminated string; the
        // returned handle is checked before use and deliberately kept loaded.
        let module = unsafe { dlopen(candidate.as_ptr().cast(), RTLD_NOW | RTLD_LOCAL) };
        if !module.is_null() {
            return Ok(module);
        }
    }
    Err("system HTTP transport is unavailable".into())
}

unsafe fn load_symbol<T: Copy>(module: *mut c_void, name: &'static [u8]) -> Result<T, String> {
    // SAFETY: module is a live dlopen handle and name is NUL terminated. Each
    // caller supplies the signature published for that named libcurl function.
    let symbol = unsafe { dlsym(module, name.as_ptr().cast()) };
    if symbol.is_null() {
        return Err("system HTTP transport is incomplete".into());
    }
    // Function and data pointers have the same representation on supported
    // Linux and macOS targets. Copy avoids imposing a generic transmute size.
    if std::mem::size_of::<T>() != std::mem::size_of_val(&symbol) {
        return Err("system HTTP transport has an unsupported ABI".into());
    }
    let mut value = std::mem::MaybeUninit::<T>::uninit();
    unsafe {
        ptr::copy_nonoverlapping(
            (&symbol as *const *mut c_void).cast::<u8>(),
            value.as_mut_ptr().cast::<u8>(),
            std::mem::size_of::<T>(),
        );
        Ok(value.assume_init())
    }
}

struct CurlTransport {
    api: CurlApi,
    easy: *mut c_void,
    headers: *mut CurlSlist,
    _url: CString,
    _authorization: CString,
}

// The easy handle and header list are owned by this value, moved once into the
// publisher thread, and accessed only there until they are cleaned up.
unsafe impl Send for CurlTransport {}

impl CurlTransport {
    fn new(url: &str, token: &str, post: bool) -> Result<Self, String> {
        let api = CurlApi::load()?;
        let url = CString::new(url).map_err(|_| "server URL is invalid")?;
        let authorization = CString::new(format!("Authorization: Bearer {token}"))
            .map_err(|_| "token contains an invalid byte")?;
        // SAFETY: easy_init takes no arguments and returns a new owned handle.
        let easy = unsafe { (api.easy_init)() };
        if easy.is_null() {
            return Err("could not create the HTTP transport".into());
        }
        let mut transport = Self {
            api,
            easy,
            headers: ptr::null_mut(),
            _url: url,
            _authorization: authorization,
        };
        transport.configure(post)?;
        Ok(transport)
    }

    fn configure(&mut self, post: bool) -> Result<(), String> {
        self.append_header(self._authorization.as_ptr())?;
        self.append_header(c"Content-Type: application/json".as_ptr())?;
        if let Some(hostname) = local_hostname() {
            let header = CString::new(format!("X-Audio-Signal-Host: {hostname}"))
                .map_err(|_| "hostname contains an invalid byte")?;
            self.append_header(header.as_ptr())?;
        }

        // SAFETY: the easy handle is live. Pointer options refer to fields or
        // static strings that outlive the handle; scalar option types match the
        // public curl_easy_setopt ABI exactly.
        unsafe {
            self.set_ptr(CURLOPT_URL, self._url.as_ptr().cast())?;
            if post {
                self.set_long(CURLOPT_POST, 1)?;
            } else {
                self.set_long(CURLOPT_HTTPGET, 1)?;
            }
            self.set_ptr(CURLOPT_HTTPHEADER, self.headers.cast())?;
            self.set_long(CURLOPT_CONNECTTIMEOUT_MS, REQUEST_TIMEOUT_MS)?;
            self.set_long(CURLOPT_TIMEOUT_MS, REQUEST_TIMEOUT_MS)?;
            self.set_long(CURLOPT_NOSIGNAL, 1)?;
            self.set_long(CURLOPT_FOLLOWLOCATION, 0)?;
            self.set_long(CURLOPT_SSL_VERIFYPEER, 1)?;
            self.set_long(CURLOPT_SSL_VERIFYHOST, 2)?;
            self.set_ptr(CURLOPT_PROXY, c"".as_ptr().cast())?;
            self.set_ptr(CURLOPT_NOPROXY, c"*".as_ptr().cast())?;
            self.set_ptr(CURLOPT_WRITEFUNCTION, discard_response as *const c_void)?;
            self.set_ptr(CURLOPT_WRITEDATA, ptr::null())?;
        }
        Ok(())
    }

    fn append_header(&mut self, value: *const c_char) -> Result<(), String> {
        // SAFETY: value points to a live NUL-terminated string; libcurl copies
        // it into a list owned by this transport.
        let appended = unsafe { (self.api.slist_append)(self.headers, value) };
        if appended.is_null() {
            return Err("could not configure HTTP headers".into());
        }
        self.headers = appended;
        Ok(())
    }

    unsafe fn set_long(&self, option: c_int, value: c_long) -> Result<(), String> {
        let result = unsafe { (self.api.easy_setopt)(self.easy, option, value) };
        (result == CURL_OK)
            .then_some(())
            .ok_or_else(|| "could not configure the HTTP transport".into())
    }

    unsafe fn set_ptr(&self, option: c_int, value: *const c_void) -> Result<(), String> {
        let result = unsafe { (self.api.easy_setopt)(self.easy, option, value) };
        (result == CURL_OK)
            .then_some(())
            .ok_or_else(|| "could not configure the HTTP transport".into())
    }

    fn post(&mut self, body: &[u8]) -> Result<u16, c_int> {
        // SAFETY: body remains live and immovable until easy_perform returns;
        // the explicit curl_off_t length means it need not be NUL terminated.
        unsafe {
            let set_body = (self.api.easy_setopt)(
                self.easy,
                CURLOPT_POSTFIELDS,
                body.as_ptr().cast::<c_void>(),
            );
            if set_body != CURL_OK {
                return Err(set_body);
            }
            let set_size =
                (self.api.easy_setopt)(self.easy, CURLOPT_POSTFIELDSIZE_LARGE, body.len() as i64);
            if set_size != CURL_OK {
                return Err(set_size);
            }
            let performed = (self.api.easy_perform)(self.easy);
            if performed != CURL_OK {
                return Err(performed);
            }
            let mut status: c_long = 0;
            let info = (self.api.easy_getinfo)(self.easy, CURLINFO_RESPONSE_CODE, &mut status);
            if info != CURL_OK {
                return Err(info);
            }
            Ok(status.clamp(0, u16::MAX as c_long) as u16)
        }
    }

    fn get(&mut self) -> Result<(u16, Vec<u8>), c_int> {
        let mut response = Vec::with_capacity(32);
        // SAFETY: response remains live and immovable until easy_perform
        // returns. The callback appends only to this exclusively borrowed Vec.
        unsafe {
            let set_callback = (self.api.easy_setopt)(
                self.easy,
                CURLOPT_WRITEFUNCTION,
                collect_response as *const c_void,
            );
            if set_callback != CURL_OK {
                return Err(set_callback);
            }
            let set_data = (self.api.easy_setopt)(
                self.easy,
                CURLOPT_WRITEDATA,
                (&mut response as *mut Vec<u8>).cast::<c_void>(),
            );
            if set_data != CURL_OK {
                return Err(set_data);
            }
            let performed = (self.api.easy_perform)(self.easy);
            if performed != CURL_OK {
                return Err(performed);
            }
            let mut status: c_long = 0;
            let info = (self.api.easy_getinfo)(self.easy, CURLINFO_RESPONSE_CODE, &mut status);
            if info != CURL_OK {
                return Err(info);
            }
            Ok((status.clamp(0, u16::MAX as c_long) as u16, response))
        }
    }
}

fn sanitize_hostname(value: &str) -> Option<String> {
    let hostname = value.trim();
    if hostname.is_empty()
        || hostname.len() > 128
        || !hostname.bytes().enumerate().all(|(index, byte)| {
            byte.is_ascii_alphanumeric()
                || ((byte == b'.' || byte == b'_' || byte == b'-')
                    && index > 0
                    && index + 1 < hostname.len())
        })
    {
        return None;
    }
    Some(hostname.into())
}

fn local_hostname() -> Option<String> {
    #[cfg(target_os = "linux")]
    let hostname = std::fs::read_to_string("/proc/sys/kernel/hostname").ok();
    #[cfg(not(target_os = "linux"))]
    let hostname = std::env::var("HOSTNAME").ok();
    hostname.and_then(|hostname| sanitize_hostname(&hostname))
}

impl Drop for CurlTransport {
    fn drop(&mut self) {
        // SAFETY: both allocations are exclusively owned and freed once, with
        // the header list released before its easy handle.
        unsafe {
            if !self.headers.is_null() {
                (self.api.slist_free_all)(self.headers);
            }
            (self.api.easy_cleanup)(self.easy);
        }
    }
}

unsafe extern "C" fn discard_response(
    _data: *mut c_char,
    size: usize,
    members: usize,
    _user: *mut c_void,
) -> usize {
    size.checked_mul(members).unwrap_or(0)
}

unsafe extern "C" fn collect_response(
    data: *mut c_char,
    size: usize,
    members: usize,
    user: *mut c_void,
) -> usize {
    let Some(length) = size.checked_mul(members) else {
        return 0;
    };
    if user.is_null() || data.is_null() || length > 64 {
        return 0;
    }
    // SAFETY: libcurl supplies `length` readable bytes and `user` points at the
    // Vec passed to CURLOPT_WRITEDATA for the duration of this request.
    let response = unsafe { &mut *user.cast::<Vec<u8>>() };
    if response.len().saturating_add(length) > 64 {
        return 0;
    }
    let bytes = unsafe { std::slice::from_raw_parts(data.cast::<u8>(), length) };
    response.extend_from_slice(bytes);
    length
}

struct State {
    pending: Option<(Analysis, Arc<DacInfo>)>,
    generation: u64,
    stopping: bool,
}

struct Shared {
    state: Mutex<State>,
    changed: Condvar,
    control_changed: Condvar,
    enabled: AtomicBool,
    shutdown_requested: AtomicBool,
}

pub struct Publisher {
    shared: Arc<Shared>,
    worker: Option<JoinHandle<()>>,
    control_worker: Option<JoinHandle<()>>,
}

impl fmt::Debug for Publisher {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Publisher")
            .field("worker_running", &self.worker.is_some())
            .field("control_worker_running", &self.control_worker.is_some())
            .field("enabled", &self.enabled())
            .finish_non_exhaustive()
    }
}

impl Publisher {
    pub fn new(server: &str, token: &str) -> Result<Self, String> {
        let origin = validate_origin(server)?;
        validate_token(token)?;
        let url = format!("{origin}{PUBLISH_PATH}");
        let control_url = format!("{origin}{CONTROL_PATH}");
        let transport = CurlTransport::new(&url, token, true)?;
        let control_transport = CurlTransport::new(&control_url, token, false)?;
        let shared = Arc::new(Shared {
            state: Mutex::new(State {
                pending: None,
                generation: 0,
                stopping: false,
            }),
            changed: Condvar::new(),
            control_changed: Condvar::new(),
            enabled: AtomicBool::new(false),
            shutdown_requested: AtomicBool::new(false),
        });
        let worker_shared = Arc::clone(&shared);
        let worker = thread::Builder::new()
            .name("audio-signal-publisher".into())
            .spawn(move || run_worker(worker_shared, transport))
            .map_err(|_| "could not start the HTTP publisher")?;
        let control_shared = Arc::clone(&shared);
        let control_worker = match thread::Builder::new()
            .name("audio-signal-control".into())
            .spawn(move || run_control_worker(control_shared, control_transport))
        {
            Ok(worker) => worker,
            Err(_) => {
                {
                    let mut state = shared
                        .state
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                    state.stopping = true;
                }
                shared.changed.notify_all();
                let _ = worker.join();
                return Err("could not start the HTTP control poller".into());
            }
        };
        Ok(Self {
            shared,
            worker: Some(worker),
            control_worker: Some(control_worker),
        })
    }

    #[cfg(test)]
    fn new_uncontrolled(server: &str, token: &str) -> Result<Self, String> {
        let origin = validate_origin(server)?;
        validate_token(token)?;
        let url = format!("{origin}{PUBLISH_PATH}");
        let transport = CurlTransport::new(&url, token, true)?;
        let shared = Arc::new(Shared {
            state: Mutex::new(State {
                pending: None,
                generation: 0,
                stopping: false,
            }),
            changed: Condvar::new(),
            control_changed: Condvar::new(),
            enabled: AtomicBool::new(true),
            shutdown_requested: AtomicBool::new(false),
        });
        let worker_shared = Arc::clone(&shared);
        let worker = thread::Builder::new()
            .name("audio-signal-publisher".into())
            .spawn(move || run_worker(worker_shared, transport))
            .map_err(|_| "could not start the HTTP publisher")?;
        Ok(Self {
            shared,
            worker: Some(worker),
            control_worker: None,
        })
    }

    pub fn enabled(&self) -> bool {
        self.shared.enabled.load(Ordering::Acquire)
    }

    pub fn shutdown_requested(&self) -> bool {
        self.shared.shutdown_requested.load(Ordering::Acquire)
    }

    pub fn submit(&self, frame: Analysis, dac: Arc<DacInfo>) {
        let mut state = self
            .shared
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !state.stopping && self.shared.enabled.load(Ordering::Acquire) {
            state.pending = Some((frame, dac));
            self.shared.changed.notify_one();
        }
    }

    pub fn clear(&self) {
        let mut state = self
            .shared
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state.generation = state.generation.wrapping_add(1);
        state.pending = None;
        self.shared.changed.notify_one();
    }
}

impl Drop for Publisher {
    fn drop(&mut self) {
        {
            let mut state = self
                .shared
                .state
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            state.stopping = true;
            state.pending = None;
            state.generation = state.generation.wrapping_add(1);
            self.shared.changed.notify_one();
            self.shared.control_changed.notify_one();
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
        if let Some(worker) = self.control_worker.take() {
            let _ = worker.join();
        }
    }
}

fn set_enabled(shared: &Shared, enabled: bool) {
    if enabled && shared.shutdown_requested.load(Ordering::Acquire) {
        return;
    }
    let was_enabled = shared.enabled.swap(enabled, Ordering::AcqRel);
    if was_enabled && !enabled {
        let mut state = shared
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state.generation = state.generation.wrapping_add(1);
        state.pending = None;
        shared.changed.notify_one();
    }
}

fn request_shutdown(shared: &Shared) {
    set_enabled(shared, false);
    shared.shutdown_requested.store(true, Ordering::Release);
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ControlState {
    Enabled,
    Paused,
    Shutdown,
}

fn run_control_worker(shared: Arc<Shared>, mut transport: CurlTransport) {
    let mut lease_started: Option<Instant> = None;
    let mut diagnostic = Diagnostic::default();
    loop {
        if is_stopping(&shared) {
            return;
        }
        if lease_started.is_some_and(|started| started.elapsed() >= CONTROL_LEASE) {
            lease_started = None;
            set_enabled(&shared, false);
        }
        match transport.get() {
            Ok((status, body)) if (200..300).contains(&status) => {
                match parse_control_response(&body) {
                    Some(ControlState::Enabled) => {
                        lease_started = Some(Instant::now());
                        set_enabled(&shared, true);
                        diagnostic.recovered("control connection resumed");
                    }
                    Some(ControlState::Paused) => {
                        lease_started = None;
                        set_enabled(&shared, false);
                        diagnostic.recovered("control connection resumed");
                    }
                    Some(ControlState::Shutdown) => {
                        request_shutdown(&shared);
                        return;
                    }
                    None => {
                        diagnostic.report("control response was invalid");
                    }
                }
            }
            Ok((status, _)) => {
                diagnostic.report(&format!("control failed with HTTP {status}"));
            }
            Err(code) => {
                diagnostic.report(&format!("control connection failed ({code})"));
            }
        }

        if lease_started.is_none_or(|started| started.elapsed() >= CONTROL_LEASE) {
            lease_started = None;
            set_enabled(&shared, false);
        }
        if wait_for_stop(&shared, CONTROL_POLL_INTERVAL) {
            return;
        }
    }
}

fn parse_control_response(body: &[u8]) -> Option<ControlState> {
    match body {
        b"{\"enabled\":true}" => Some(ControlState::Enabled),
        b"{\"enabled\":false}" => Some(ControlState::Paused),
        b"{\"enabled\":false,\"shutdown\":true}" => Some(ControlState::Shutdown),
        _ => None,
    }
}

fn is_stopping(shared: &Shared) -> bool {
    shared
        .state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .stopping
}

fn wait_for_stop(shared: &Shared, duration: Duration) -> bool {
    let state = shared
        .state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (state, _) = shared
        .control_changed
        .wait_timeout_while(state, duration, |state| !state.stopping)
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    state.stopping
}

fn run_worker(shared: Arc<Shared>, mut transport: CurlTransport) {
    let mut retry_at: Option<Instant> = None;
    let mut backoff = INITIAL_BACKOFF;
    let mut diagnostic = Diagnostic::default();

    loop {
        let (frame, dac, generation) = {
            let mut state = shared
                .state
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            loop {
                if state.stopping {
                    return;
                }
                if let Some(deadline) = retry_at {
                    let remaining = deadline.saturating_duration_since(Instant::now());
                    if !remaining.is_zero() {
                        let (next, _) = shared
                            .changed
                            .wait_timeout(state, remaining)
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                        state = next;
                        continue;
                    }
                    retry_at = None;
                }
                if let Some((frame, dac)) = state.pending.take() {
                    break (frame, dac, state.generation);
                }
                state = shared
                    .changed
                    .wait(state)
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
            }
        };

        if !is_generation_current(&shared, generation) {
            continue;
        }
        let Some(body) = serialize(&frame, &dac) else {
            diagnostic.report("discarded invalid audio analysis");
            continue;
        };
        match transport.post(body.as_bytes()) {
            Ok(429) => {
                backoff = INITIAL_BACKOFF;
                retry_at = None;
            }
            Ok(status) if (200..300).contains(&status) => {
                diagnostic.recovered("publishing resumed");
                backoff = INITIAL_BACKOFF;
                retry_at = None;
            }
            Ok(status) => {
                diagnostic.report(&format!("publish failed with HTTP {status}; retrying"));
                retry_at = Some(Instant::now() + backoff);
                backoff = (backoff * 2).min(MAX_BACKOFF);
            }
            Err(code) => {
                diagnostic.report(&format!("publish connection failed ({code}); retrying"));
                retry_at = Some(Instant::now() + backoff);
                backoff = (backoff * 2).min(MAX_BACKOFF);
            }
        }
    }
}

fn is_generation_current(shared: &Shared, generation: u64) -> bool {
    let state = shared
        .state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    !state.stopping && state.generation == generation
}

#[derive(Default)]
struct Diagnostic {
    last_report: Option<Instant>,
    failed: bool,
}

impl Diagnostic {
    fn report(&mut self, message: &str) {
        self.failed = true;
        let now = Instant::now();
        if self
            .last_report
            .is_none_or(|last| now.duration_since(last) >= DIAGNOSTIC_INTERVAL)
        {
            eprintln!("audio-signal: {message}");
            self.last_report = Some(now);
        }
    }

    fn recovered(&mut self, message: &str) {
        if self.failed {
            let now = Instant::now();
            if self
                .last_report
                .is_none_or(|last| now.duration_since(last) >= DIAGNOSTIC_INTERVAL)
            {
                eprintln!("audio-signal: {message}");
                self.last_report = Some(now);
            }
            self.failed = false;
        }
    }
}

fn validate_origin(server: &str) -> Result<String, String> {
    if server.is_empty()
        || !server.is_ascii()
        || server.bytes().any(|byte| byte <= b' ' || byte == 0x7f)
    {
        return Err("server must be an http(s) URL with a host".into());
    }
    let authority_and_path = server
        .strip_prefix("http://")
        .or_else(|| server.strip_prefix("https://"))
        .ok_or_else(|| "server must be an http(s) URL with a host".to_string())?;
    if authority_and_path.contains(['?', '#', '@', '\\']) {
        return Err("server URL must contain only an origin".into());
    }
    let authority = authority_and_path
        .strip_suffix('/')
        .unwrap_or(authority_and_path);
    if authority.is_empty() || authority.contains('/') || !valid_authority(authority) {
        return Err("server URL must contain only an origin".into());
    }
    Ok(server.trim_end_matches('/').to_string())
}

fn valid_authority(authority: &str) -> bool {
    if let Some(bracketed) = authority.strip_prefix('[') {
        let Some(end) = bracketed.find(']') else {
            return false;
        };
        let host = &bracketed[..end];
        let suffix = &bracketed[end + 1..];
        return !host.is_empty()
            && host
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() || matches!(byte, b':' | b'.'))
            && (suffix.is_empty() || valid_port(suffix.strip_prefix(':')));
    }
    if authority.matches(':').count() > 1 {
        return false;
    }
    let (host, port) = authority
        .split_once(':')
        .map_or((authority, None), |(host, port)| (host, Some(port)));
    !host.is_empty()
        && host
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
        && port.is_none_or(|port| valid_port(Some(port)))
}

fn valid_port(port: Option<&str>) -> bool {
    port.is_some_and(|port| {
        !port.is_empty()
            && port.bytes().all(|byte| byte.is_ascii_digit())
            && port.parse::<u16>().is_ok_and(|port| port != 0)
    })
}

fn validate_token(token: &str) -> Result<(), String> {
    if token.is_empty()
        || token
            .bytes()
            .any(|byte| byte == 0 || byte == b'\r' || byte == b'\n')
    {
        return Err("AUDIO_SIGNAL_TOKEN contains an invalid value".into());
    }
    Ok(())
}

fn serialize(frame: &Analysis, dac: &DacInfo) -> Option<String> {
    let mut values = Vec::with_capacity(28);
    values.extend(frame.peak_dbfs);
    values.extend(frame.rms_dbfs);
    if let Some(spectrum) = frame.spectrum_dbfs {
        values.extend(spectrum);
    }
    if values.iter().any(|value| !value.is_finite()) {
        return None;
    }

    let mut body = format!(
        "{{\"sample_rate\":{},\"format\":\"S32_LE\",\"dac\":{{\"name\":",
        frame.sample_rate
    );
    push_json_string(&mut body, &dac.name);
    if let Some(bit_depth) = dac.bit_depth {
        body.push_str(&format!(",\"bit_depth\":{bit_depth}"));
    }
    body.push_str(&format!(
        "}},\"peak_dbfs\":[{},{}],\"rms_dbfs\":[{},{}]",
        json_number(frame.peak_dbfs[0]),
        json_number(frame.peak_dbfs[1]),
        json_number(frame.rms_dbfs[0]),
        json_number(frame.rms_dbfs[1]),
    ));
    if let Some(spectrum) = frame.spectrum_dbfs {
        body.push_str(",\"spectrum_dbfs\":[");
        for (index, value) in spectrum.into_iter().enumerate() {
            if index != 0 {
                body.push(',');
            }
            body.push_str(&json_number(value));
        }
        body.push(']');
    }
    body.push('}');
    Some(body)
}

fn push_json_string(output: &mut String, value: &str) {
    output.push('"');
    for character in value.chars() {
        match character {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\u{08}' => output.push_str("\\b"),
            '\u{0c}' => output.push_str("\\f"),
            '\n' => output.push_str("\\n"),
            '\r' => output.push_str("\\r"),
            '\t' => output.push_str("\\t"),
            character if character <= '\u{1f}' => {
                use std::fmt::Write;
                let _ = write!(output, "\\u{:04x}", character as u32);
            }
            character => output.push(character),
        }
    }
    output.push('"');
}

fn json_number(value: f64) -> String {
    if value == 0.0 {
        "0".into()
    } else {
        value.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture::DacInfo;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::mpsc;

    fn analysis(sample_rate: u32) -> Analysis {
        Analysis {
            sample_rate,
            peak_dbfs: [-3.0, -6.0],
            rms_dbfs: [-15.0, -18.0],
            spectrum_dbfs: None,
        }
    }

    fn dac() -> DacInfo {
        DacInfo {
            name: "Tøpping \"D10s\\USB\"".into(),
            bit_depth: Some(32),
        }
    }

    #[test]
    fn serializes_dac_metadata_with_exact_json_escaping() {
        assert_eq!(
            serialize(&analysis(48_000), &dac()).unwrap(),
            r#"{"sample_rate":48000,"format":"S32_LE","dac":{"name":"Tøpping \"D10s\\USB\"","bit_depth":32},"peak_dbfs":[-3,-6],"rms_dbfs":[-15,-18]}"#
        );

        let mut without_bits = dac();
        without_bits.bit_depth = None;
        assert!(serialize(&analysis(48_000), &without_bits)
            .unwrap()
            .contains(r#""dac":{"name":"Tøpping \"D10s\\USB\""}"#));
    }

    #[test]
    fn validates_origin_and_token_without_echoing_credentials() {
        for server in [
            "ftp://example.test",
            "http://",
            "http://user@example.test",
            "http://example.test/path",
            "http://example.test?query",
            "http://example.test:0",
            "http://example.test:99999",
            "http://example.test\r\nInjected: yes",
        ] {
            assert!(validate_origin(server).is_err(), "accepted {server:?}");
        }
        assert_eq!(
            validate_origin("https://[::1]:8443/").unwrap(),
            "https://[::1]:8443"
        );
        for token in ["", "secret\rInjected: yes", "secret\nInjected: yes", "a\0b"] {
            assert!(validate_token(token).is_err());
        }

        let token = "debug-secret-credential";
        let publisher = Publisher::new_uncontrolled("http://127.0.0.1:9", token).unwrap();
        let debug = format!("{publisher:?}");
        assert!(!debug.contains(token));
        assert!(!debug.contains("Authorization"));
    }

    #[test]
    fn accepts_only_the_exact_control_schema() {
        assert_eq!(
            parse_control_response(br#"{"enabled":true}"#),
            Some(ControlState::Enabled)
        );
        assert_eq!(
            parse_control_response(br#"{"enabled":false}"#),
            Some(ControlState::Paused)
        );
        assert_eq!(
            parse_control_response(br#"{"enabled":false,"shutdown":true}"#),
            Some(ControlState::Shutdown)
        );
        for body in [
            br#"{ "enabled": true }"#.as_slice(),
            br#"{"enabled":1}"#,
            br#"{"enabled":true,"extra":false}"#,
            br#"{"shutdown":true,"enabled":false}"#,
            br#"{"enabled":true,"shutdown":true}"#,
            br#"{"enabled":false,"shutdown":false}"#,
            br#"{"enabled":false,"shutdown":true,"extra":false}"#,
            br#"{"enabled":true}\n"#,
        ] {
            assert_eq!(parse_control_response(body), None, "accepted {body:?}");
        }
    }

    #[test]
    fn authenticated_control_poll_enables_then_disables_capture() {
        let (origin, requests, server) =
            control_server(vec![r#"{"enabled":true}"#, r#"{"enabled":false}"#]);
        let publisher = Publisher::new(&origin, "control-secret").unwrap();

        let enabled_request = requests.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(enabled_request.starts_with("GET /api/experimental/audio-signal/control HTTP/"));
        assert!(enabled_request
            .to_ascii_lowercase()
            .contains("authorization: bearer control-secret\r\n"));
        if let Some(hostname) = local_hostname() {
            assert!(enabled_request.to_ascii_lowercase().contains(&format!(
                "x-audio-signal-host: {}\r\n",
                hostname.to_ascii_lowercase()
            )));
        }
        wait_for_enabled(&publisher, true);

        requests.recv_timeout(Duration::from_secs(3)).unwrap();
        wait_for_enabled(&publisher, false);
        drop(publisher);
        server.join().unwrap();
    }

    #[test]
    fn authenticated_shutdown_is_latched_and_cannot_reenable_capture() {
        let (origin, requests, server) = control_server(vec![
            r#"{"enabled":true}"#,
            r#"{"enabled":false,"shutdown":true}"#,
        ]);
        let publisher = Publisher::new(&origin, "control-secret").unwrap();

        requests.recv_timeout(Duration::from_secs(3)).unwrap();
        wait_for_enabled(&publisher, true);
        requests.recv_timeout(Duration::from_secs(3)).unwrap();
        wait_for_shutdown(&publisher);
        assert!(!publisher.enabled());

        set_enabled(&publisher.shared, true);
        assert!(publisher.shutdown_requested());
        assert!(!publisher.enabled());
        drop(publisher);
        server.join().unwrap();
    }

    #[test]
    fn disables_capture_when_the_control_lease_expires() {
        let (origin, requests, server) = control_server(vec![r#"{"enabled":true}"#]);
        let publisher = Publisher::new(&origin, "control-secret").unwrap();
        requests.recv_timeout(Duration::from_secs(3)).unwrap();
        wait_for_enabled(&publisher, true);
        server.join().unwrap();
        wait_for_enabled(&publisher, false);
    }

    #[test]
    fn posts_the_python_compatible_schema_and_authorization() {
        let (origin, requests, server) = local_server(vec![204]);
        let publisher = Publisher::new_uncontrolled(&origin, "transport-secret").unwrap();
        publisher.submit(analysis(48_000), Arc::new(dac()));

        let request = requests.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(request.starts_with("POST /api/experimental/audio-signal HTTP/"));
        assert!(request
            .to_ascii_lowercase()
            .contains("authorization: bearer transport-secret\r\n"));
        assert!(request
            .to_ascii_lowercase()
            .contains("content-type: application/json\r\n"));
        if let Some(hostname) = local_hostname() {
            assert!(request.to_ascii_lowercase().contains(&format!(
                "x-audio-signal-host: {}\r\n",
                hostname.to_ascii_lowercase()
            )));
        }
        assert_eq!(
            request_body(&request),
            r#"{"sample_rate":48000,"format":"S32_LE","dac":{"name":"Tøpping \"D10s\\USB\"","bit_depth":32},"peak_dbfs":[-3,-6],"rms_dbfs":[-15,-18]}"#
        );
        drop(publisher);
        server.join().unwrap();
    }

    #[test]
    fn sanitizes_the_reported_hostname() {
        assert_eq!(
            sanitize_hostname(" dietpi.local\n"),
            Some("dietpi.local".into())
        );
        assert_eq!(sanitize_hostname("living room"), None);
        assert_eq!(sanitize_hostname(""), None);
        assert_eq!(sanitize_hostname(&"a".repeat(129)), None);
    }

    #[test]
    fn failure_backoff_sends_only_the_newest_waiting_frame() {
        let (origin, requests, server) = local_server(vec![500, 204]);
        let publisher = Publisher::new_uncontrolled(&origin, "recovery-secret").unwrap();
        publisher.submit(analysis(48_000), Arc::new(dac()));
        let first = requests.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(request_body(&first).contains("\"sample_rate\":48000"));

        publisher.submit(analysis(96_000), Arc::new(dac()));
        publisher.submit(analysis(192_000), Arc::new(dac()));
        let second = requests.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(request_body(&second).contains("\"sample_rate\":192000"));
        assert!(!request_body(&second).contains("\"sample_rate\":96000"));
        drop(publisher);
        server.join().unwrap();
    }

    #[test]
    fn clearing_during_backoff_drops_the_queued_frame() {
        let (origin, requests, server) = local_server(vec![500, 204]);
        let publisher = Publisher::new_uncontrolled(&origin, "clearing-secret").unwrap();
        publisher.submit(analysis(48_000), Arc::new(dac()));
        requests.recv_timeout(Duration::from_secs(3)).unwrap();

        publisher.submit(analysis(96_000), Arc::new(dac()));
        publisher.clear();
        assert!(matches!(
            requests.recv_timeout(Duration::from_millis(350)),
            Err(mpsc::RecvTimeoutError::Timeout)
        ));

        publisher.submit(analysis(44_100), Arc::new(dac()));
        let next = requests.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(request_body(&next).contains("\"sample_rate\":44100"));
        drop(publisher);
        server.join().unwrap();
    }

    fn local_server(statuses: Vec<u16>) -> (String, mpsc::Receiver<String>, JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let (sender, receiver) = mpsc::channel();
        let server = thread::spawn(move || {
            for status in statuses {
                let (mut stream, _) = listener.accept().unwrap();
                let request = read_request(&mut stream);
                sender.send(request).unwrap();
                write!(
                    stream,
                    "HTTP/1.1 {status} Test\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
            }
        });
        (origin, receiver, server)
    }

    fn control_server(
        responses: Vec<&'static str>,
    ) -> (String, mpsc::Receiver<String>, JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let (sender, receiver) = mpsc::channel();
        let server = thread::spawn(move || {
            for body in responses {
                let (mut stream, _) = listener.accept().unwrap();
                let request = read_request(&mut stream);
                sender.send(request).unwrap();
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        (origin, receiver, server)
    }

    fn wait_for_enabled(publisher: &Publisher, expected: bool) {
        let deadline = Instant::now() + Duration::from_secs(1);
        while publisher.enabled() != expected && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(1));
        }
        assert_eq!(publisher.enabled(), expected);
    }

    fn wait_for_shutdown(publisher: &Publisher) {
        let deadline = Instant::now() + Duration::from_secs(1);
        while !publisher.shutdown_requested() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(1));
        }
        assert!(publisher.shutdown_requested());
    }

    fn read_request(stream: &mut TcpStream) -> String {
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut bytes = Vec::new();
        let mut buffer = [0_u8; 1024];
        let mut expected = None;
        loop {
            let count = stream.read(&mut buffer).unwrap();
            assert_ne!(count, 0, "client closed before request completed");
            bytes.extend_from_slice(&buffer[..count]);
            if expected.is_none() {
                if let Some(header_end) = find_header_end(&bytes) {
                    let headers = String::from_utf8_lossy(&bytes[..header_end]);
                    let length = headers
                        .lines()
                        .find_map(|line| {
                            line.split_once(':').and_then(|(name, value)| {
                                name.eq_ignore_ascii_case("content-length")
                                    .then(|| value.trim().parse::<usize>().unwrap())
                            })
                        })
                        .unwrap_or(0);
                    expected = Some(header_end + 4 + length);
                }
            }
            if expected.is_some_and(|expected| bytes.len() >= expected) {
                return String::from_utf8(bytes).unwrap();
            }
        }
    }

    fn find_header_end(bytes: &[u8]) -> Option<usize> {
        bytes.windows(4).position(|window| window == b"\r\n\r\n")
    }

    fn request_body(request: &str) -> &str {
        request.split_once("\r\n\r\n").unwrap().1
    }
}
