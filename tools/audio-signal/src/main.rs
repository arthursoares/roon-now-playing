mod capture;
mod discovery;
mod dsp;
mod publish;

use std::ffi::{c_int, c_void};
use std::io;
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use capture::{
    identity_is_current, read_dac_info, read_live_stream, read_nominal_rate, resolve_card,
    CardIdentity, StreamConfig, UsbmonReader,
};
use dsp::Analyzer;
use publish::Publisher;

const LEVEL_INTERVAL: Duration = Duration::from_millis(50);
const SPECTRUM_INTERVAL: Duration = Duration::from_millis(125);
const STREAM_CHECK_INTERVAL: Duration = Duration::from_millis(250);
const MAX_CAPTURE_AGE: Duration = Duration::from_millis(150);
const INITIAL_RETRY: Duration = Duration::from_millis(250);
const MAX_RETRY: Duration = Duration::from_secs(5);
const HELP: &str = "\
Experimental, read-only USB audio level collector for Linux

Usage: roon-audio-signal --server <http(s)://host[:port]> --card <ALSA card>
                         [--endpoint <OUT endpoint>] [--spectrum] [--duration <seconds>]
       roon-audio-signal --discover

AUDIO_SIGNAL_TOKEN must contain the token assigned to this helper in Now Playing.
`--discover` lists local candidates without reading the token or connecting to them.
";

#[derive(Debug, PartialEq)]
struct Options {
    server: String,
    card: String,
    endpoint: Option<u8>,
    spectrum: bool,
    duration: Option<Duration>,
}

#[derive(Debug, PartialEq)]
enum Action {
    Help,
    Discover,
    Run(Options),
}

fn parse_options(mut args: impl Iterator<Item = String>) -> Result<Action, &'static str> {
    let arguments: Vec<_> = args.by_ref().collect();
    if arguments == ["--discover"] {
        return Ok(Action::Discover);
    }
    if arguments.iter().any(|argument| argument == "--discover") {
        return Err("--discover cannot be combined with collector options");
    }

    let mut args = arguments.into_iter();
    let mut server = None;
    let mut card = None;
    let mut endpoint = None;
    let mut duration = None;
    let mut spectrum = false;

    while let Some(argument) = args.next() {
        let (name, value) = match argument.split_once('=') {
            Some((name, value)) => (name, Some(value)),
            None => (argument.as_str(), None),
        };
        let mut read_value = || {
            value
                .map(str::to_owned)
                .or_else(|| args.next().filter(|value| !value.starts_with("--")))
                .filter(|value| !value.is_empty())
                .ok_or("missing option value")
        };
        match name {
            "-h" | "--help" if value.is_none() => return Ok(Action::Help),
            "--server" => server = Some(read_value()?),
            "--card" => card = Some(read_value()?),
            "--endpoint" => {
                let value = read_value()?;
                let parsed = match value
                    .strip_prefix("0x")
                    .or_else(|| value.strip_prefix("0X"))
                {
                    Some(hex) => u8::from_str_radix(hex, 16),
                    None => value.parse(),
                };
                endpoint = Some(
                    parsed
                        .ok()
                        .filter(|endpoint| (1..=0x7f).contains(endpoint))
                        .ok_or("endpoint must be an OUT endpoint from 0x01 to 0x7f")?,
                );
            }
            "--spectrum" if value.is_none() => spectrum = true,
            "--duration" => {
                let seconds = read_value()?
                    .parse::<f64>()
                    .map_err(|_| "duration must be a positive finite number")?;
                duration = Some(
                    Duration::try_from_secs_f64(seconds)
                        .ok()
                        .filter(|duration| !duration.is_zero())
                        .ok_or("duration must be a positive finite number")?,
                );
            }
            _ => return Err("unrecognized option"),
        }
    }

    Ok(Action::Run(Options {
        server: server.ok_or("--server is required")?,
        card: card.ok_or("--card is required")?,
        endpoint,
        spectrum,
        duration,
    }))
}

static STOP: AtomicBool = AtomicBool::new(false);

// POSIX signal handlers are shared by Linux and macOS. The handler only
// sets a lock-free atomic flag so the reader and publisher can shut down normally.
extern "C" fn interrupt(_: c_int) {
    STOP.store(true, Ordering::Relaxed);
}

extern "C" {
    fn signal(number: c_int, handler: extern "C" fn(c_int)) -> *mut c_void;
}

fn install_interrupt_handlers() -> io::Result<()> {
    for number in [2, 15] {
        // SAFETY: interrupt has C ABI and performs only an atomic store.
        if unsafe { signal(number, interrupt) } as usize == usize::MAX {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

fn should_continue(deadline: Option<Instant>) -> bool {
    !STOP.load(Ordering::Relaxed) && deadline.is_none_or(|deadline| Instant::now() < deadline)
}

fn is_stale(captured_at: SystemTime, now: SystemTime) -> bool {
    now.duration_since(captured_at)
        .is_ok_and(|age| age > MAX_CAPTURE_AGE)
}

fn capture_session(
    identity: &CardIdentity,
    stream: &StreamConfig,
    options: &Options,
    publisher: &Publisher,
    deadline: Option<Instant>,
) -> io::Result<()> {
    if !publisher.enabled() {
        return Ok(());
    }
    let mut reader = UsbmonReader::open(identity, stream.endpoint)?;
    let dac = Arc::new(read_dac_info(identity, stream));
    let mut analyzer = Analyzer::new(stream.sample_rate, options.spectrum);
    let mut latest_spectrum = None;
    let mut next_levels = Instant::now() + LEVEL_INTERVAL;
    let mut next_spectrum = next_levels;
    let mut next_stream_check = next_levels + STREAM_CHECK_INTERVAL;

    while should_continue(deadline) && publisher.enabled() {
        let timeout = next_levels
            .saturating_duration_since(Instant::now())
            .min(LEVEL_INTERVAL);
        if let Some(packet) = reader.read(timeout)? {
            if is_stale(packet.captured_at, SystemTime::now()) {
                reader.discard_pending()?;
                analyzer.reset();
                publisher.clear();
                latest_spectrum = None;
                next_levels = Instant::now() + LEVEL_INTERVAL;
                next_spectrum = next_levels;
                continue;
            }

            analyzer.push_pcm(packet.pcm);
        }

        let now = Instant::now();
        if now < next_levels {
            continue;
        }
        if read_nominal_rate(identity)? != Some(stream.sample_rate) {
            break;
        }
        if now >= next_stream_check {
            if !identity_is_current(&options.card, identity)
                || read_live_stream(identity, options.endpoint)?.as_ref() != Some(stream)
            {
                break;
            }
            next_stream_check = now + STREAM_CHECK_INTERVAL;
        }

        let analyze = options.spectrum && now >= next_spectrum;
        if let Some(mut reading) = analyzer.take(analyze) {
            if analyze {
                latest_spectrum = reading.spectrum_dbfs;
                next_spectrum = now + SPECTRUM_INTERVAL;
            }
            reading.spectrum_dbfs = latest_spectrum;
            publisher.submit(reading, Arc::clone(&dac));
        }
        next_levels = now + LEVEL_INTERVAL;
    }
    Ok(())
}

fn sleep_until_retry(delay: Duration, deadline: Option<Instant>, publisher: &Publisher) {
    let retry = Instant::now() + delay;
    let wait_until = deadline.map_or(retry, |end| end.min(retry));
    while should_continue(Some(wait_until)) && !publisher.shutdown_requested() {
        let remaining = wait_until.saturating_duration_since(Instant::now());
        std::thread::sleep(remaining.min(Duration::from_millis(100)));
    }
}

fn run(options: Options) -> Result<(), String> {
    let token = std::env::var("AUDIO_SIGNAL_TOKEN")
        .map_err(|_| "AUDIO_SIGNAL_TOKEN is required in the environment")?;
    let publisher = Publisher::new(&options.server, &token)?;
    install_interrupt_handlers().map_err(|error| error.to_string())?;
    let deadline = options
        .duration
        .map(|duration| {
            Instant::now()
                .checked_add(duration)
                .ok_or("duration is too large")
        })
        .transpose()?;
    let mut backoff = INITIAL_RETRY;
    let mut last_diagnostic: Option<Instant> = None;

    while should_continue(deadline) && !publisher.shutdown_requested() {
        if !publisher.enabled() {
            sleep_until_retry(Duration::from_millis(100), deadline, &publisher);
            backoff = INITIAL_RETRY;
            continue;
        }
        let result = resolve_card(&options.card).and_then(|identity| {
            let stream = read_live_stream(&identity, options.endpoint)?
                .ok_or_else(|| io::Error::other("no active S32_LE stereo PCM playback"))?;
            capture_session(&identity, &stream, &options, &publisher, deadline)
        });
        publisher.clear();

        if let Err(error) = result {
            let now = Instant::now();
            if last_diagnostic
                .is_none_or(|last| now.duration_since(last) >= Duration::from_secs(10))
            {
                eprintln!("audio-signal: waiting for supported playback ({error})");
                last_diagnostic = Some(now);
            }
            sleep_until_retry(backoff, deadline, &publisher);
            backoff = (backoff * 2).min(MAX_RETRY);
        } else {
            backoff = INITIAL_RETRY;
        }
    }

    Ok(())
}

fn main() -> ExitCode {
    match parse_options(std::env::args().skip(1)) {
        Ok(Action::Help) => {
            print!("{HELP}");
            ExitCode::SUCCESS
        }
        Ok(Action::Discover) => match discovery::discover() {
            Ok(servers) => {
                for server in servers {
                    println!("{}\t{}", server.instance, server.origin);
                }
                ExitCode::SUCCESS
            }
            Err(error) => {
                eprintln!("audio-signal: {error}");
                ExitCode::FAILURE
            }
        },
        Ok(Action::Run(options)) => match run(options) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("audio-signal: {error}");
                ExitCode::FAILURE
            }
        },
        Err(error) => {
            eprintln!("audio-signal: {error}\n\n{HELP}");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Action, &'static str> {
        parse_options(args.iter().map(|arg| arg.to_string()))
    }

    #[test]
    fn keeps_the_existing_command_line() {
        let action = parse(&[
            "--server",
            "https://example.test:443",
            "--card=D10s",
            "--endpoint",
            "0x01",
            "--spectrum",
            "--duration=0.25",
        ])
        .unwrap();

        assert_eq!(
            action,
            Action::Run(Options {
                server: "https://example.test:443".into(),
                card: "D10s".into(),
                endpoint: Some(1),
                spectrum: true,
                duration: Some(Duration::from_millis(250)),
            })
        );
    }

    #[test]
    fn rejects_invalid_endpoint_duration_and_missing_values() {
        for args in [
            &["--duration", "NaN"][..],
            &["--duration", "0"],
            &["--duration", "1e90"],
            &["--endpoint", "0x81"],
            &["--server"],
            &["--unknown"],
            &["--spectrum=true"],
        ] {
            assert!(parse(args).is_err(), "{args:?}");
        }
        assert!(parse(&["--server", "http://localhost"]).is_err());
        assert_eq!(parse(&["--help"]), Ok(Action::Help));
    }

    #[test]
    fn discovery_is_a_standalone_command() {
        assert_eq!(parse(&["--discover"]), Ok(Action::Discover));
        for args in [
            &["--discover", "--server", "http://example.test"][..],
            &["--card", "D10s", "--discover"],
            &["--discover=true"],
        ] {
            assert!(parse(args).is_err(), "{args:?}");
        }
    }

    #[test]
    fn considers_old_usb_packets_stale() {
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(2);
        assert!(is_stale(now - Duration::from_millis(151), now));
        assert!(!is_stale(now - Duration::from_millis(150), now));
    }
}
