//! Read-only ALSA USB playback discovery and usbmon capture.
//!
//! This module deliberately uses only `std`: the few Linux calls are kept in
//! `linux` and the usbmon byte layout is decoded explicitly rather than by
//! transmuting kernel structs.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
#[cfg(any(target_os = "linux", test))]
use std::time::UNIX_EPOCH;
use std::time::{Duration, SystemTime};

const FORMAT: &str = "S32_LE";
const CHANNELS: u32 = 2;
const MAX_DAC_NAME_BYTES: usize = 96;
#[cfg(any(target_os = "linux", test))]
const FRAME_BYTES: usize = 8;
#[cfg(any(target_os = "linux", test))]
const USB_XFER_ISOCHRONOUS: u8 = 0;
#[cfg(any(target_os = "linux", test))]
const USBMON_HEADER_BYTES: usize = 64;
#[cfg(any(target_os = "linux", test))]
const USBMON_ISO_DESCRIPTOR_BYTES: usize = 16;
#[cfg(target_os = "linux")]
const USBMON_CAPTURE_BYTES: usize = 64 * 1024;
#[cfg(any(target_os = "linux", test))]
const MAX_ISO_DESCRIPTORS: usize = 128;

#[cfg(any(target_os = "linux", test))]
const fn mon_iocx_getx_for_size(size: usize) -> u64 {
    // Linux UAPI: _IOW(0x92, 10, struct mon_bin_get).
    (1_u64 << 30) | ((size as u64) << 16) | (0x92_u64 << 8) | 10
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CardIdentity {
    pub proc_stream: PathBuf,
    pub sysfs_device: PathBuf,
    pub usb_device: PathBuf,
    pub bus: u16,
    pub device: u8,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StreamConfig {
    pub interface: u32,
    pub altset: u32,
    pub endpoint: u8,
    pub sample_rate: u32,
    pub format: &'static str,
    pub channels: u32,
    pub bit_depth: Option<u8>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DacInfo {
    pub name: String,
    pub bit_depth: Option<u8>,
}

#[derive(Debug)]
pub struct Packet<'a> {
    pub pcm: &'a [u8],
    pub captured_at: SystemTime,
}

pub fn resolve_card(card: &str) -> io::Result<CardIdentity> {
    resolve_card_at(
        card,
        Path::new("/proc/asound"),
        Path::new("/sys/class/sound"),
    )
}

fn resolve_card_at(card: &str, proc_root: &Path, sys_root: &Path) -> io::Result<CardIdentity> {
    if card.is_empty()
        || !card
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
    {
        return Err(invalid_input(
            "card must be a single ALSA card id or card number",
        ));
    }

    let proc_card = proc_root.join(card);
    let resolved_proc = fs::canonicalize(&proc_card)
        .map_err(|error| contextual(error, format!("ALSA card {card:?} is not present")))?;
    let card_number = resolved_proc
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("card"))
        .filter(|number| !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit()))
        .ok_or_else(|| invalid_data(format!("ALSA card {card:?} did not resolve to cardN")))?;

    let proc_stream = proc_card.join("stream0");
    if !fs::metadata(&proc_stream)
        .map(|metadata| metadata.is_file())
        .unwrap_or(false)
    {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("ALSA card {card:?} has no USB stream0 descriptor"),
        ));
    }

    let class_device = sys_root.join(format!("card{card_number}")).join("device");
    let sysfs_device = fs::canonicalize(&class_device).map_err(|error| {
        contextual(
            error,
            format!("ALSA card {card:?} has no live sysfs device"),
        )
    })?;
    let (bus, device, usb_device) =
        usb_identity_from_ancestors(&sysfs_device)?.ok_or_else(|| {
            invalid_data(format!(
                "ALSA card {card:?} is not attached to a USB bus device"
            ))
        })?;

    Ok(CardIdentity {
        proc_stream,
        sysfs_device,
        usb_device,
        bus,
        device,
    })
}

fn usb_identity_from_ancestors(path: &Path) -> io::Result<Option<(u16, u8, PathBuf)>> {
    for candidate in path.ancestors() {
        let bus = read_optional_decimal(&candidate.join("busnum"))?;
        let device = read_optional_decimal(&candidate.join("devnum"))?;
        if let (Some(bus), Some(device)) = (bus, device) {
            if bus == 0 || bus > u16::MAX as u64 || device == 0 || device > u8::MAX as u64 {
                return Err(invalid_data("invalid USB bus/device identity in sysfs"));
            }
            return Ok(Some((bus as u16, device as u8, candidate.to_path_buf())));
        }
    }
    Ok(None)
}

pub fn read_dac_info(identity: &CardIdentity, stream: &StreamConfig) -> DacInfo {
    DacInfo {
        name: read_dac_name(identity),
        bit_depth: stream.bit_depth,
    }
}

fn read_dac_name(identity: &CardIdentity) -> String {
    let manufacturer = read_descriptor(&identity.usb_device.join("manufacturer"));
    let product = read_descriptor(&identity.usb_device.join("product"));
    let combined = match (manufacturer, product) {
        (Some(manufacturer), Some(product))
            if product
                .to_lowercase()
                .starts_with(&manufacturer.to_lowercase()) =>
        {
            product
        }
        (Some(manufacturer), Some(product)) => format!("{manufacturer} {product}"),
        (Some(manufacturer), None) => manufacturer,
        (None, Some(product)) => product,
        (None, None) => return "USB DAC".into(),
    };
    sanitize_dac_name(&combined).unwrap_or_else(|| "USB DAC".into())
}

fn read_descriptor(path: &Path) -> Option<String> {
    fs::read_to_string(path)
        .ok()
        .and_then(|value| sanitize_dac_name(&value))
}

fn sanitize_dac_name(value: &str) -> Option<String> {
    let mut cleaned = String::with_capacity(value.len().min(MAX_DAC_NAME_BYTES));
    for character in value.chars() {
        if character.is_control() {
            continue;
        } else {
            cleaned.push(character);
        }
        if cleaned.len() >= MAX_DAC_NAME_BYTES {
            break;
        }
    }
    while cleaned.len() > MAX_DAC_NAME_BYTES {
        cleaned.pop();
    }
    let trimmed = cleaned.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

fn read_optional_decimal(path: &Path) -> io::Result<Option<u64>> {
    match fs::read_to_string(path) {
        Ok(text) => text
            .trim()
            .parse::<u64>()
            .map(Some)
            .map_err(|_| invalid_data(format!("invalid decimal value in {}", path.display()))),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

/// Re-resolve the card and compare its live sysfs USB identity.
pub fn identity_is_current(card: &str, expected: &CardIdentity) -> bool {
    resolve_card(card).is_ok_and(|identity| identity == *expected)
}

pub fn read_nominal_rate(identity: &CardIdentity) -> io::Result<Option<u32>> {
    let hw_params = identity
        .proc_stream
        .parent()
        .ok_or_else(|| invalid_data("stream0 has no card directory"))?
        .join("pcm0p/sub0/hw_params");
    fs::read_to_string(hw_params).map(|text| parse_hw_params(&text))
}

pub fn read_live_stream(
    identity: &CardIdentity,
    expected_endpoint: Option<u8>,
) -> io::Result<Option<StreamConfig>> {
    let Some(sample_rate) = read_nominal_rate(identity)? else {
        return Ok(None);
    };
    let stream = fs::read_to_string(&identity.proc_stream)?;
    Ok(parse_stream0(&stream, sample_rate, expected_endpoint))
}

fn parse_hw_params(text: &str) -> Option<u32> {
    if text.trim().eq_ignore_ascii_case("closed") {
        return None;
    }
    let format = field_value(text.lines(), "format")?
        .split_ascii_whitespace()
        .next()?;
    let channels = field_value(text.lines(), "channels")?.parse::<u32>().ok()?;
    let rate = parse_decimal_prefix(field_value(text.lines(), "rate")?)?;
    (format.eq_ignore_ascii_case(FORMAT) && channels == CHANNELS && rate > 0).then_some(rate)
}

fn parse_stream0(
    text: &str,
    sample_rate: u32,
    expected_endpoint: Option<u8>,
) -> Option<StreamConfig> {
    if sample_rate == 0 {
        return None;
    }
    let all_lines: Vec<&str> = text.lines().collect();
    let playback_start = all_lines
        .iter()
        .position(|line| line.trim().eq_ignore_ascii_case("Playback:"))?
        + 1;
    let playback_end = all_lines[playback_start..]
        .iter()
        .position(|line| {
            !line.is_empty()
                && !line.starts_with(char::is_whitespace)
                && line.trim_end().ends_with(':')
        })
        .map_or(all_lines.len(), |offset| playback_start + offset);
    let playback = &all_lines[playback_start..playback_end];

    let status_index = playback
        .iter()
        .position(|line| split_field(line, "Status").is_some())?;
    if !split_field(playback[status_index], "Status")?.eq_ignore_ascii_case("running") {
        return None;
    }
    let descriptor_start = playback[status_index + 1..]
        .iter()
        .position(|line| parse_number_heading(line, "Interface").is_some())
        .map_or(playback.len(), |offset| status_index + 1 + offset);
    let status = &playback[status_index + 1..descriptor_start];
    let interface = status
        .iter()
        .find_map(|line| split_assignment_u32(line, "Interface"))?;
    let altset = status
        .iter()
        .find_map(|line| split_assignment_u32(line, "Altset"))?;

    let mut index = descriptor_start;
    while index < playback.len() {
        let Some(block_interface) = parse_number_heading(playback[index], "Interface") else {
            index += 1;
            continue;
        };
        let block_start = index + 1;
        index = block_start;
        while index < playback.len() && parse_number_heading(playback[index], "Interface").is_none()
        {
            index += 1;
        }
        let block = &playback[block_start..index];
        let block_altset = block
            .iter()
            .find_map(|line| parse_number_heading(line, "Altset"));
        if block_interface != interface || block_altset != Some(altset) {
            continue;
        }

        let format = field_value(block.iter().copied(), "Format")?;
        let channels = parse_decimal_prefix(field_value(block.iter().copied(), "Channels")?)?;
        let endpoint_text = field_value(block.iter().copied(), "Endpoint")?;
        let endpoint_token = endpoint_text.split_ascii_whitespace().next()?;
        let endpoint = endpoint_token
            .strip_prefix("0x")
            .or_else(|| endpoint_token.strip_prefix("0X"))
            .and_then(|value| u8::from_str_radix(value, 16).ok())?;
        let endpoint_description = &endpoint_text[endpoint_token.len()..];
        if !format.eq_ignore_ascii_case(FORMAT)
            || channels != CHANNELS
            || endpoint & 0x80 != 0
            || !contains_word_ascii(endpoint_description, "OUT")
            || block
                .iter()
                .any(|line| contains_word_ascii(line, "DSD") || contains_word_ascii(line, "DOP"))
            || expected_endpoint.is_some_and(|expected| expected != endpoint)
        {
            return None;
        }
        return Some(StreamConfig {
            interface,
            altset,
            endpoint,
            sample_rate,
            format: FORMAT,
            channels: CHANNELS,
            bit_depth: field_value(block.iter().copied(), "Bits")
                .and_then(parse_decimal_prefix)
                .and_then(|bits| u8::try_from(bits).ok())
                .filter(|bits| (1..=32).contains(bits)),
        });
    }
    None
}

fn field_value<'a>(lines: impl IntoIterator<Item = &'a str>, name: &str) -> Option<&'a str> {
    lines.into_iter().find_map(|line| split_field(line, name))
}

fn split_field<'a>(line: &'a str, name: &str) -> Option<&'a str> {
    let trimmed = line.trim_start();
    let (key, value) = trimmed.split_once(':')?;
    key.trim().eq_ignore_ascii_case(name).then(|| value.trim())
}

fn parse_decimal_prefix(value: &str) -> Option<u32> {
    value.split_ascii_whitespace().next()?.parse().ok()
}

fn split_assignment_u32(line: &str, name: &str) -> Option<u32> {
    let (key, value) = line.trim().split_once('=')?;
    key.trim()
        .eq_ignore_ascii_case(name)
        .then(|| value.trim().parse().ok())?
}

fn parse_number_heading(line: &str, name: &str) -> Option<u32> {
    let mut words = line.split_ascii_whitespace();
    let key = words.next()?;
    let value = words.next()?;
    (key.eq_ignore_ascii_case(name) && words.next().is_none()).then(|| value.parse().ok())?
}

fn contains_word_ascii(text: &str, expected: &str) -> bool {
    text.split(|character: char| !character.is_ascii_alphanumeric() && character != '_')
        .any(|word| word.eq_ignore_ascii_case(expected))
}

#[cfg(any(target_os = "linux", test))]
#[derive(Debug)]
struct Header {
    captured_at: SystemTime,
    transfer_length: usize,
    captured_length: usize,
    descriptors: usize,
}

#[cfg(any(target_os = "linux", test))]
fn decode_target_header(bytes: &[u8; USBMON_HEADER_BYTES]) -> io::Result<Header> {
    let seconds = i64::from_ne_bytes(bytes[16..24].try_into().unwrap());
    let microseconds = i32::from_ne_bytes(bytes[24..28].try_into().unwrap());
    if seconds < 0 || !(0..1_000_000).contains(&microseconds) {
        return Err(invalid_data("invalid usbmon capture timestamp"));
    }
    let transfer_length = u32::from_ne_bytes(bytes[32..36].try_into().unwrap()) as usize;
    let captured_length = u32::from_ne_bytes(bytes[36..40].try_into().unwrap()) as usize;
    let descriptors = u32::from_ne_bytes(bytes[60..64].try_into().unwrap()) as usize;
    let captured_at = UNIX_EPOCH
        .checked_add(Duration::from_secs(seconds as u64))
        .and_then(|time| time.checked_add(Duration::from_micros(microseconds as u64)))
        .ok_or_else(|| invalid_data("usbmon capture timestamp overflow"))?;
    Ok(Header {
        captured_at,
        transfer_length,
        captured_length,
        descriptors,
    })
}

#[cfg(any(target_os = "linux", test))]
fn normalize_iso_payload(header: &Header, captured: &[u8], pcm: &mut Vec<u8>) -> io::Result<()> {
    if header.captured_length > captured.len() {
        return Err(invalid_data("incomplete usbmon payload"));
    }
    if header.descriptors > MAX_ISO_DESCRIPTORS {
        return Err(invalid_data("too many usbmon isochronous descriptors"));
    }
    let descriptor_bytes = header
        .descriptors
        .checked_mul(USBMON_ISO_DESCRIPTOR_BYTES)
        .ok_or_else(|| invalid_data("usbmon descriptor length overflow"))?;
    if descriptor_bytes > header.captured_length {
        return Err(invalid_data("incomplete usbmon isochronous descriptors"));
    }
    let payload = &captured[descriptor_bytes..header.captured_length];
    if payload.len() != header.transfer_length {
        return Err(invalid_data("truncated usbmon transfer payload"));
    }

    pcm.clear();
    if header.descriptors == 0 {
        pcm.extend_from_slice(payload);
    } else {
        for descriptor in captured[..descriptor_bytes].chunks_exact(USBMON_ISO_DESCRIPTOR_BYTES) {
            let offset = u32::from_ne_bytes(descriptor[4..8].try_into().unwrap()) as usize;
            let length = u32::from_ne_bytes(descriptor[8..12].try_into().unwrap()) as usize;
            let end = offset
                .checked_add(length)
                .filter(|end| *end <= payload.len())
                .ok_or_else(|| invalid_data("invalid usbmon isochronous frame range"))?;
            pcm.extend_from_slice(&payload[offset..end]);
        }
    }
    if pcm.is_empty() || pcm.len() % FRAME_BYTES != 0 {
        return Err(invalid_data(
            "usbmon PCM is not complete stereo S32_LE frames",
        ));
    }
    Ok(())
}

pub struct UsbmonReader {
    #[cfg(target_os = "linux")]
    fd: i32,
    #[cfg(target_os = "linux")]
    target: [u8; 4],
    #[cfg(target_os = "linux")]
    bus: u16,
    #[cfg(target_os = "linux")]
    header: [u8; USBMON_HEADER_BYTES],
    #[cfg(target_os = "linux")]
    captured: Box<[u8; USBMON_CAPTURE_BYTES]>,
    #[cfg(target_os = "linux")]
    pcm: Vec<u8>,
}

impl UsbmonReader {
    #[cfg(target_os = "linux")]
    pub fn open(identity: &CardIdentity, endpoint: u8) -> io::Result<Self> {
        if endpoint == 0 || endpoint & 0x80 != 0 {
            return Err(invalid_input(
                "usbmon endpoint must be an OUT endpoint from 1 to 127",
            ));
        }
        // The sysfs link can be replaced during a USB reconnect. Refuse to bind
        // a monitor to a stale bus/device pair supplied by an earlier resolve.
        let live = usb_identity_from_ancestors(&identity.sysfs_device)?;
        if live.as_ref().map(|(bus, device, _)| (*bus, *device))
            != Some((identity.bus, identity.device))
            || live.as_ref().map(|(_, _, parent)| parent) != Some(&identity.usb_device)
        {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "ALSA USB device identity changed before usbmon open",
            ));
        }
        let path = PathBuf::from(format!("/dev/usbmon{}", identity.bus));
        let fd = linux::open_nonblocking(&path)?;
        Ok(Self {
            fd,
            target: [b'S', USB_XFER_ISOCHRONOUS, endpoint, identity.device],
            bus: identity.bus,
            header: [0; USBMON_HEADER_BYTES],
            captured: Box::new([0; USBMON_CAPTURE_BYTES]),
            pcm: Vec::with_capacity(USBMON_CAPTURE_BYTES),
        })
    }

    #[cfg(not(target_os = "linux"))]
    pub fn open(_identity: &CardIdentity, _endpoint: u8) -> io::Result<Self> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "usbmon capture is available only on Linux",
        ))
    }

    #[cfg(target_os = "linux")]
    pub fn read(&mut self, timeout: Duration) -> io::Result<Option<Packet<'_>>> {
        if !self.get_one()? {
            if !linux::poll_readable(self.fd, timeout)? || !self.get_one()? {
                return Ok(None);
            }
        }

        // Select the bus in the device node and reject completions, feedback,
        // other endpoints and other devices before parsing lengths or copying.
        if self.header[8..12] != self.target
            || u16::from_ne_bytes(self.header[12..14].try_into().unwrap()) != self.bus
        {
            return Ok(None);
        }
        let header = match decode_target_header(&self.header) {
            Ok(header) => header,
            Err(_) => return Ok(None),
        };
        if header.captured_length > self.captured.len() {
            return Err(invalid_data("usbmon returned an oversized payload"));
        }
        if normalize_iso_payload(
            &header,
            &self.captured[..header.captured_length],
            &mut self.pcm,
        )
        .is_err()
        {
            return Ok(None);
        }
        Ok(Some(Packet {
            pcm: &self.pcm,
            captured_at: header.captured_at,
        }))
    }

    #[cfg(not(target_os = "linux"))]
    pub fn read(&mut self, _timeout: Duration) -> io::Result<Option<Packet<'_>>> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "usbmon capture is available only on Linux",
        ))
    }

    #[cfg(target_os = "linux")]
    fn get_one(&mut self) -> io::Result<bool> {
        linux::usbmon_get(self.fd, &mut self.header, self.captured.as_mut())
    }

    pub fn discard_pending(&mut self) -> io::Result<()> {
        #[cfg(target_os = "linux")]
        {
            linux::usbmon_flush(self.fd, 4096)
        }
        #[cfg(not(target_os = "linux"))]
        {
            Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "usbmon capture is available only on Linux",
            ))
        }
    }
}

impl Drop for UsbmonReader {
    fn drop(&mut self) {
        #[cfg(target_os = "linux")]
        linux::close_quietly(self.fd);
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::{Path, USBMON_CAPTURE_BYTES, USBMON_HEADER_BYTES};
    use std::ffi::{c_char, c_int, c_short, c_ulong, c_void, CString};
    use std::io;
    use std::mem::size_of;
    use std::os::unix::ffi::OsStrExt;
    use std::time::Duration;

    const O_RDONLY: c_int = 0;
    const O_NONBLOCK: c_int = 0x800;
    const POLLIN: c_short = 0x0001;
    const EINTR: i32 = 4;
    const EAGAIN: i32 = 11;
    const MON_IOCH_MFLUSH: c_ulong = 0x0000_9208;

    #[repr(C)]
    struct MonBinGet {
        header: *mut c_void,
        data: *mut c_void,
        allocation: usize,
    }

    // mon_bin_get contains two pointers and a size_t, so the ioctl request
    // size must follow the target ABI (24 bytes on AArch64, 12 on ARMv7).
    const MON_IOCX_GETX: c_ulong = super::mon_iocx_getx_for_size(size_of::<MonBinGet>()) as c_ulong;

    #[repr(C)]
    struct PollFd {
        fd: c_int,
        events: c_short,
        revents: c_short,
    }

    unsafe extern "C" {
        fn open(path: *const c_char, flags: c_int, ...) -> c_int;
        fn close(fd: c_int) -> c_int;
        fn ioctl(fd: c_int, request: c_ulong, argument: *mut c_void) -> c_int;
        fn poll(fds: *mut PollFd, count: c_ulong, timeout: c_int) -> c_int;
    }

    pub(super) fn open_nonblocking(path: &Path) -> io::Result<i32> {
        let path = CString::new(path.as_os_str().as_bytes())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "usbmon path contains NUL"))?;
        // SAFETY: path is a live NUL-terminated C string; no mode is consumed
        // because O_CREAT is not set.
        let fd = unsafe { open(path.as_ptr(), O_RDONLY | O_NONBLOCK) };
        if fd < 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(fd)
        }
    }

    pub(super) fn usbmon_get(
        fd: i32,
        header: &mut [u8; USBMON_HEADER_BYTES],
        data: &mut [u8; USBMON_CAPTURE_BYTES],
    ) -> io::Result<bool> {
        let mut request = MonBinGet {
            header: header.as_mut_ptr().cast(),
            data: data.as_mut_ptr().cast(),
            allocation: data.len(),
        };
        loop {
            // SAFETY: GETX receives a valid native-layout request whose buffers
            // remain exclusively borrowed for the duration of the call.
            let result =
                unsafe { ioctl(fd, MON_IOCX_GETX, (&mut request as *mut MonBinGet).cast()) };
            if result >= 0 {
                return Ok(true);
            }
            let error = io::Error::last_os_error();
            match error.raw_os_error() {
                Some(EINTR) => continue,
                Some(EAGAIN) => return Ok(false),
                _ => return Err(error),
            }
        }
    }

    pub(super) fn poll_readable(fd: i32, timeout: Duration) -> io::Result<bool> {
        let milliseconds = timeout
            .as_millis()
            .saturating_add(u128::from(timeout.subsec_nanos() % 1_000_000 != 0))
            .min(i32::MAX as u128) as i32;
        let mut descriptor = PollFd {
            fd,
            events: POLLIN,
            revents: 0,
        };
        loop {
            // SAFETY: descriptor points to one initialized pollfd for the call.
            let result = unsafe { poll(&mut descriptor, 1, milliseconds) };
            if result > 0 {
                return Ok(descriptor.revents & POLLIN != 0);
            }
            if result == 0 {
                return Ok(false);
            }
            let error = io::Error::last_os_error();
            if error.raw_os_error() != Some(EINTR) {
                return Err(error);
            }
        }
    }

    pub(super) fn usbmon_flush(fd: i32, count: usize) -> io::Result<()> {
        // The MFLUSH ioctl consumes the numeric third argument, not a pointer.
        // SAFETY: fd is owned by UsbmonReader and the integer value is encoded
        // in the conventional ioctl argument word.
        let result = unsafe { ioctl(fd, MON_IOCH_MFLUSH, count as *mut c_void) };
        if result < 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }

    pub(super) fn close_quietly(fd: i32) {
        // SAFETY: UsbmonReader owns fd and invokes this once from Drop.
        let _ = unsafe { close(fd) };
    }
}

fn invalid_input(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message.into())
}

fn invalid_data(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.into())
}

fn contextual(error: io::Error, context: String) -> io::Error {
    io::Error::new(error.kind(), format!("{context}: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    const STREAM: &str = "Topping D10s at usb-xhci, high speed : USB Audio\n\n\
Playback:\n\
  Status: Running\n\
    Interface = 2\n\
    Altset = 1\n\
    Packet Size = 384\n\
    Momentary freq = 48000 Hz (0x30.0000)\n\
  Interface 2\n\
    Altset 1\n\
    Format: S32_LE\n\
    Bits: 32\n\
    Channels: 2\n\
    Endpoint: 0x01 (1 OUT) (ASYNC)\n\
    Rates: 44100, 48000, 96000\n\
  Interface 2\n\
    Altset 2\n\
    Format: S32_LE\n\
    Bits: 24\n\
    Channels: 2\n\
    Endpoint: 0x01 (1 OUT) (ASYNC)\n\
    Rates: 192000\n\n\
Capture:\n\
  Status: Stop\n";

    const HW_PARAMS_44100: &str = "access: MMAP_INTERLEAVED\n\
format: S32_LE\n\
subformat: STD\n\
channels: 2\n\
rate: 44100 (44100/1)\n\
period_size: 2205\n";

    fn usbmon_header(
        event: u8,
        endpoint: u8,
        device: u8,
        status: i32,
        length: u32,
        captured: u32,
        descriptors: u32,
    ) -> [u8; USBMON_HEADER_BYTES] {
        let mut header = [0_u8; USBMON_HEADER_BYTES];
        header[8] = event;
        header[9] = USB_XFER_ISOCHRONOUS;
        header[10] = endpoint;
        header[11] = device;
        header[12..14].copy_from_slice(&1_u16.to_ne_bytes());
        header[16..24].copy_from_slice(&10_i64.to_ne_bytes());
        header[24..28].copy_from_slice(&20_i32.to_ne_bytes());
        header[28..32].copy_from_slice(&status.to_ne_bytes());
        header[32..36].copy_from_slice(&length.to_ne_bytes());
        header[36..40].copy_from_slice(&captured.to_ne_bytes());
        header[60..64].copy_from_slice(&descriptors.to_ne_bytes());
        header
    }

    fn descriptor(status: i32, offset: u32, length: u32) -> [u8; 16] {
        let mut descriptor = [0; 16];
        descriptor[0..4].copy_from_slice(&status.to_ne_bytes());
        descriptor[4..8].copy_from_slice(&offset.to_ne_bytes());
        descriptor[8..12].copy_from_slice(&length.to_ne_bytes());
        descriptor
    }

    #[test]
    fn accepts_real_submission_status_and_compacts_iso_frames() {
        let bytes = usbmon_header(b'S', 1, 7, -115, 24, 56, 2);
        let header = decode_target_header(&bytes).unwrap();
        let first = [1_u8; 8];
        let second = [2_u8; 8];
        let mut captured = Vec::new();
        captured.extend_from_slice(&descriptor(0, 0, 8));
        captured.extend_from_slice(&descriptor(0, 16, 8));
        captured.extend_from_slice(&first);
        captured.extend_from_slice(b"padding!");
        captured.extend_from_slice(&second);
        let mut pcm = Vec::new();
        normalize_iso_payload(&header, &captured, &mut pcm).unwrap();
        assert_eq!(pcm, [first, second].concat());
        assert_eq!(
            header.captured_at.duration_since(UNIX_EPOCH).unwrap(),
            Duration::from_micros(10_000_020)
        );
    }

    #[test]
    fn getx_ioctl_number_tracks_native_request_width() {
        assert_eq!(mon_iocx_getx_for_size(24), 0x4018_920a); // AArch64
        assert_eq!(mon_iocx_getx_for_size(12), 0x400c_920a); // ARMv7
    }

    #[test]
    fn rejects_malicious_lengths_ranges_timestamps_and_partial_frames() {
        let mut pcm = Vec::new();
        let too_many = decode_target_header(&usbmon_header(b'S', 1, 7, -115, 8, 8, 129)).unwrap();
        assert!(normalize_iso_payload(&too_many, &[0; 8], &mut pcm).is_err());

        let truncated = decode_target_header(&usbmon_header(b'S', 1, 7, -115, 16, 8, 0)).unwrap();
        assert!(normalize_iso_payload(&truncated, &[0; 8], &mut pcm).is_err());

        let ranged = decode_target_header(&usbmon_header(b'S', 1, 7, -115, 8, 24, 1)).unwrap();
        let mut captured = descriptor(0, u32::MAX, 8).to_vec();
        captured.extend_from_slice(&[0; 8]);
        assert!(normalize_iso_payload(&ranged, &captured, &mut pcm).is_err());

        let partial = decode_target_header(&usbmon_header(b'S', 1, 7, -115, 7, 7, 0)).unwrap();
        assert!(normalize_iso_payload(&partial, &[0; 7], &mut pcm).is_err());

        let mut bad_time = usbmon_header(b'S', 1, 7, -115, 8, 8, 0);
        bad_time[24..28].copy_from_slice(&1_000_000_i32.to_ne_bytes());
        assert!(decode_target_header(&bad_time).is_err());
    }

    #[test]
    fn target_prefix_filters_completions_feedback_and_other_devices() {
        let target = [b'S', USB_XFER_ISOCHRONOUS, 1, 7];
        for header in [
            usbmon_header(b'C', 1, 7, 0, 8, 8, 0),
            usbmon_header(b'S', 0x81, 7, -115, 8, 8, 0),
            usbmon_header(b'S', 1, 8, -115, 8, 8, 0),
        ] {
            assert_ne!(header[8..12], target);
        }
        assert_eq!(usbmon_header(b'S', 1, 7, -115, 8, 8, 0)[8..12], target);
    }

    #[test]
    fn negotiated_hw_rate_ignores_momentary_rate_wobble() {
        let directory = TempDirectory::new();
        let card = directory.path.join("card2");
        fs::create_dir_all(card.join("pcm0p/sub0")).unwrap();
        fs::write(card.join("pcm0p/sub0/hw_params"), HW_PARAMS_44100).unwrap();
        let stream_path = card.join("stream0");
        let identity = CardIdentity {
            proc_stream: stream_path.clone(),
            sysfs_device: PathBuf::from("device"),
            usb_device: PathBuf::from("usb-device"),
            bus: 1,
            device: 7,
        };
        fs::write(&stream_path, STREAM.replace("48000 Hz", "44100.23 Hz")).unwrap();
        let first = read_live_stream(&identity, Some(1)).unwrap();
        fs::write(&stream_path, STREAM.replace("48000 Hz", "44099.78 Hz")).unwrap();
        let second = read_live_stream(&identity, Some(1)).unwrap();
        assert_eq!(first, second);
        assert_eq!(first.unwrap().sample_rate, 44_100);
    }

    #[test]
    fn reads_bits_only_from_the_active_interface_and_altset() {
        let stream = parse_stream0(STREAM, 48_000, Some(1)).unwrap();
        assert_eq!(stream.bit_depth, Some(32));

        let without_bits = parse_stream0(&STREAM.replace("Bits: 32", ""), 48_000, None).unwrap();
        assert_eq!(without_bits.bit_depth, None);

        let invalid_bits =
            parse_stream0(&STREAM.replace("Bits: 32", "Bits: 64"), 48_000, None).unwrap();
        assert_eq!(invalid_bits.bit_depth, None);
    }

    #[test]
    fn reads_and_sanitizes_dac_name_from_the_resolved_usb_parent() {
        let directory = TempDirectory::new();
        let usb = directory.path.join("usb-device");
        fs::create_dir(&usb).unwrap();
        fs::write(usb.join("manufacturer"), "  Topping\n").unwrap();
        fs::write(usb.join("product"), " D10s\0 Special\n").unwrap();
        let identity = CardIdentity {
            proc_stream: PathBuf::from("stream0"),
            sysfs_device: usb.join("interface/sound/card2"),
            usb_device: usb.clone(),
            bus: 1,
            device: 7,
        };

        assert_eq!(read_dac_name(&identity), "Topping D10s Special");

        fs::write(usb.join("product"), "Topping D10s\n").unwrap();
        assert_eq!(read_dac_name(&identity), "Topping D10s");

        fs::remove_file(usb.join("manufacturer")).unwrap();
        fs::remove_file(usb.join("product")).unwrap();
        assert_eq!(read_dac_name(&identity), "USB DAC");

        fs::write(usb.join("product"), "é".repeat(80)).unwrap();
        let name = read_dac_name(&identity);
        assert!(name.len() <= 96);
        assert!(name.is_char_boundary(name.len()));
    }

    #[test]
    fn rejects_closed_unsupported_and_malformed_streams() {
        assert_eq!(parse_hw_params(HW_PARAMS_44100), Some(44_100));
        assert_eq!(parse_hw_params("closed\n"), None);
        assert_eq!(
            parse_hw_params(&HW_PARAMS_44100.replace("S32_LE", "DSD_U32_BE")),
            None
        );
        assert_eq!(
            parse_stream0(
                &STREAM.replace("Status: Running", "Status: Stop"),
                48_000,
                None
            ),
            None
        );
        assert_eq!(
            parse_stream0(&STREAM.replace("Channels: 2", "Channels: 1"), 48_000, None),
            None
        );
        assert_eq!(
            parse_stream0(&STREAM.replace("0x01 (1 OUT)", "0x81 (1 IN)"), 48_000, None),
            None
        );
        assert_eq!(parse_stream0(STREAM, 48_000, Some(2)), None);
    }

    #[test]
    fn resolves_card_symlink_to_usb_parent_and_rejects_traversal() {
        let directory = TempDirectory::new();
        let proc_root = directory.path.join("proc");
        let sys_root = directory.path.join("sys-class");
        let proc_card = proc_root.join("card2");
        fs::create_dir_all(&proc_card).unwrap();
        fs::write(proc_card.join("stream0"), STREAM).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("card2", proc_root.join("D10s")).unwrap();

        let usb = directory.path.join("devices/usb1/1-2");
        let sound = usb.join("1-2:1.0/sound/card2");
        fs::create_dir_all(&sound).unwrap();
        fs::write(usb.join("busnum"), "1\n").unwrap();
        fs::write(usb.join("devnum"), "7\n").unwrap();
        fs::create_dir_all(sys_root.join("card2")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&sound, sys_root.join("card2/device")).unwrap();

        let identity = resolve_card_at("D10s", &proc_root, &sys_root).unwrap();
        assert_eq!((identity.bus, identity.device), (1, 7));
        assert_eq!(identity.sysfs_device, sound.canonicalize().unwrap());
        assert_eq!(identity.usb_device, usb.canonicalize().unwrap());
        assert!(resolve_card_at("../card2", &proc_root, &sys_root).is_err());
    }

    struct TempDirectory {
        path: PathBuf,
    }

    impl TempDirectory {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "audio-signal-capture-test-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self { path }
        }
    }

    impl Drop for TempDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}
