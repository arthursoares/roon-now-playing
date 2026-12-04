#[cfg(any(target_os = "linux", test))]
use std::net::IpAddr;

#[cfg(target_os = "linux")]
use std::{collections::BTreeSet, io, process::Command};

#[cfg(any(target_os = "linux", test))]
const SERVICE_TYPE: &str = "_roon-nowplay._tcp";

#[derive(Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct DiscoveredServer {
    pub instance: String,
    pub origin: String,
}

pub fn discover() -> Result<Vec<DiscoveredServer>, String> {
    #[cfg(not(target_os = "linux"))]
    {
        Err(
            "server discovery currently requires Linux and avahi-browse; use --server instead"
                .into(),
        )
    }

    #[cfg(target_os = "linux")]
    {
        let output = Command::new("avahi-browse")
            .args([
                "--resolve",
                "--terminate",
                "--parsable",
                "--no-db-lookup",
                "--domain=local",
                SERVICE_TYPE,
            ])
            .env_remove("AUDIO_SIGNAL_TOKEN")
            .output()
            .map_err(discovery_command_error)?;

        if !output.status.success() {
            return Err(
                "avahi-browse could not query the local mDNS responder; check that avahi-daemon is running or use --server"
                    .into(),
            );
        }

        let mut servers = BTreeSet::new();
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            if let Some(server) = parse_resolved_line(line) {
                servers.insert(server);
            }
        }
        if servers.is_empty() {
            return Err(
                "no compatible Roon Now Playing servers were found on this local network; use --server"
                    .into(),
            );
        }
        Ok(servers.into_iter().collect())
    }
}

#[cfg(target_os = "linux")]
fn discovery_command_error(error: io::Error) -> String {
    if error.kind() == io::ErrorKind::NotFound {
        "avahi-browse is not installed; install avahi-utils or use --server".into()
    } else {
        format!("could not start avahi-browse ({error}); use --server")
    }
}

#[cfg(any(target_os = "linux", test))]
fn parse_resolved_line(line: &str) -> Option<DiscoveredServer> {
    let fields: Vec<_> = line.split(';').collect();
    if fields.len() < 10 || fields[0] != "=" || fields[4] != SERVICE_TYPE || fields[5] != "local" {
        return None;
    }
    let txt = fields[9..].join(";");
    if !has_txt_value(&txt, "v=1") || !has_txt_value(&txt, "scheme=http") {
        return None;
    }

    let address = fields[7].parse::<IpAddr>().ok()?.to_canonical();
    if address.is_unspecified()
        || address.is_multicast()
        || address.is_loopback()
        || matches!(address, IpAddr::V4(address) if address.is_broadcast())
        || matches!(address, IpAddr::V6(address) if address.is_unicast_link_local())
    {
        return None;
    }
    let port: u16 = fields[8].parse().ok().filter(|port| *port != 0)?;
    let host = match address {
        IpAddr::V4(address) => address.to_string(),
        IpAddr::V6(address) => format!("[{address}]"),
    };

    Some(DiscoveredServer {
        instance: sanitize_instance(&unescape_avahi(fields[3])),
        origin: format!("http://{host}:{port}"),
    })
}

#[cfg(any(target_os = "linux", test))]
fn has_txt_value(txt: &str, expected: &str) -> bool {
    txt.split_ascii_whitespace()
        .any(|value| value.strip_prefix('"').and_then(|v| v.strip_suffix('"')) == Some(expected))
}

#[cfg(any(target_os = "linux", test))]
fn unescape_avahi(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut result = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'\\' && index + 3 < bytes.len() {
            let digits = &bytes[index + 1..index + 4];
            if digits.iter().all(u8::is_ascii_digit) {
                let decoded = u16::from(digits[0] - b'0') * 100
                    + u16::from(digits[1] - b'0') * 10
                    + u16::from(digits[2] - b'0');
                if let Ok(decoded) = u8::try_from(decoded) {
                    result.push(decoded);
                    index += 4;
                    continue;
                }
            }
        }
        result.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&result).into_owned()
}

#[cfg(any(target_os = "linux", test))]
fn sanitize_instance(value: &str) -> String {
    let mut output = String::new();
    let mut previous_space = false;
    for character in value.chars().take(128) {
        if character.is_control()
            || matches!(
                character,
                '\u{061c}' | '\u{200e}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
            )
        {
            continue;
        }
        if character.is_whitespace() {
            if !previous_space && !output.is_empty() {
                output.push(' ');
            }
            previous_space = true;
        } else {
            output.push(character);
            previous_space = false;
        }
    }
    let trimmed = output.trim();
    if trimmed.is_empty() {
        "Roon Now Playing".into()
    } else {
        trimmed.into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_only_compatible_resolved_services() {
        let line = r#"=;eth0;IPv4;Living\032Room;_roon-nowplay._tcp;local;roon.local;192.168.4.20;3000;"scheme=http" "v=1""#;
        assert_eq!(
            parse_resolved_line(line),
            Some(DiscoveredServer {
                instance: "Living Room".into(),
                origin: "http://192.168.4.20:3000".into(),
            })
        );

        for invalid in [
            line.replace("v=1", "v=2"),
            line.replace("scheme=http", "scheme=https"),
            line.replace("_roon-nowplay._tcp", "_http._tcp"),
            line.replace(";local;", ";example.com;"),
            line.replace("192.168.4.20", "127.0.0.1"),
            line.replace("192.168.4.20", "::ffff:127.0.0.1"),
            line.replace("192.168.4.20", "255.255.255.255"),
            line.replace("192.168.4.20", "fe80::1"),
            line.replace(";3000;", ";0;"),
        ] {
            assert_eq!(parse_resolved_line(&invalid), None, "{invalid}");
        }
    }

    #[test]
    fn formats_global_ipv6_and_sanitizes_untrusted_names() {
        let line = "=\u{3b}eth0\u{3b}IPv6\u{3b}Roon\u{202e}\u{1b}[31m\\032Server\u{3b}_roon-nowplay._tcp\u{3b}local\u{3b}roon.local\u{3b}2001:db8::1\u{3b}39138\u{3b}\"scheme=http\" \"v=1\"";
        assert_eq!(
            parse_resolved_line(line),
            Some(DiscoveredServer {
                instance: "Roon[31m Server".into(),
                origin: "http://[2001:db8::1]:39138".into(),
            })
        );
    }

    #[test]
    fn rejects_partial_malicious_and_malformed_values() {
        for txt in [
            r#""v=10" "scheme=http""#,
            r#""x=v=1" "scheme=http""#,
            r#""v=1" "scheme=httpx""#,
            r#"v=1 "scheme=http""#,
        ] {
            let line = format!(
                "=;eth0;IPv4;Server;{SERVICE_TYPE};local;roon.local;192.168.4.20;3000;{txt}"
            );
            assert_eq!(parse_resolved_line(&line), None);
        }
        assert_eq!(unescape_avahi(r#"Bad\999Name"#), r#"Bad\999Name"#);
    }
}
