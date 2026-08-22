use crate::store::Host;

/// Interpolate ${host}, ${hostname}, ${user}, ${username}, ${port}, ${name}
/// (case-insensitive) into the snippet command. Mirrors snippet.ts:65 exactly.
#[allow(dead_code)]
pub fn interpolate(command: &str, host: &Host) -> String {
    let vars: [(&str, String); 6] = [
        ("host", host.hostname.clone()),
        ("hostname", host.hostname.clone()),
        ("user", host.username.clone()),
        ("username", host.username.clone()),
        ("port", host.port.to_string()),
        ("name", host.name.clone()),
    ];

    let mut out = command.to_string();
    for (key, value) in vars {
        // Build a case-insensitive regex for ${key}, escaping the key so
        // any regex metacharacters in it are treated literally.
        let pattern = format!("(?i)\\$\\{{{}\\}}", regex::escape(key));
        if let Ok(re) = regex::Regex::new(&pattern) {
            out = re.replace_all(&out, value.as_str()).to_string();
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host() -> Host {
        Host {
            id: "h1".into(),
            name: "prod-box".into(),
            hostname: "10.0.0.5".into(),
            port: 2222,
            username: "alice".into(),
            auth_type: "password".into(),
            password: None,
            key_id: None,
            group_id: None,
            tags: vec![],
            last_connected: None,
        }
    }

    #[test]
    fn interpolates_all_vars() {
        let s = "ssh ${user}@${host} -p ${port} # ${name}";
        assert_eq!(interpolate(s, &host()), "ssh alice@10.0.0.5 -p 2222 # prod-box");
    }

    #[test]
    fn case_insensitive() {
        let s = "${HOST} ${Hostname} ${USER} ${USERNAME} ${Port} ${NAME}";
        let out = interpolate(s, &host());
        assert_eq!(out, "10.0.0.5 10.0.0.5 alice alice 2222 prod-box");
    }

    #[test]
    fn multiple_occurrences() {
        let s = "${host} -> ${host} -> ${HOST}";
        assert_eq!(interpolate(s, &host()), "10.0.0.5 -> 10.0.0.5 -> 10.0.0.5");
    }

    #[test]
    fn unknown_vars_left_alone() {
        let s = "${unknown} stays ${host}";
        assert_eq!(interpolate(s, &host()), "${unknown} stays 10.0.0.5");
    }

    #[test]
    fn no_vars() {
        let s = "ls -la";
        assert_eq!(interpolate(s, &host()), "ls -la");
    }
}