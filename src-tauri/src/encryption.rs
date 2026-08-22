use aes_gcm::aead::{Aead, KeyInit, OsRng};
use aes_gcm::AesGcm;
use aes::Aes256;
use rand::RngCore;
use sha2::{Digest, Sha256};
use std::sync::Mutex;

// Node scryptSync defaults: N=16384 (2^14), r=8, p=1
const SCRYPT_LOG_N: u8 = 14;
const SCRYPT_R: u32 = 8;
const SCRYPT_P: u32 = 1;
const KEY_LEN: usize = 32;
const SALT_LEN: usize = 32;
// Node's encryption.ts uses IV_LENGTH = 16 (not the AES-GCM default 12).
// We match it exactly so existing data.json files decrypt unchanged and
// new ciphertexts are byte-compatible with the Electron app.
const IV_LEN: usize = 16;
const TAG_LEN: usize = 16;

// GCM with a 16-byte nonce. Node's OpenSSL accepts 16-byte IVs by running
// them through GHASH (per the GCM spec for non-96-bit IVs); the Rust crate
// does the same when the nonce size is generic.
type Aes256Gcm16 = AesGcm<Aes256, typenum::U16>;

// Master key held in process memory only; cleared on lock.
static MASTER_KEY: Mutex<Option<[u8; KEY_LEN]>> = Mutex::new(None);

pub fn set_master_password(password: &str, salt: Option<&[u8]>) -> [u8; SALT_LEN] {
    let salt = match salt {
        Some(s) => {
            let n = SALT_LEN.min(s.len());
            let mut out = [0u8; SALT_LEN];
            out[..n].copy_from_slice(&s[..n]);
            out
        }
        None => {
            let mut out = [0u8; SALT_LEN];
            OsRng.fill_bytes(&mut out);
            out
        }
    };
    let key = derive_key(password, &salt);
    *MASTER_KEY.lock().unwrap() = Some(key);
    salt
}

fn derive_key(password: &str, salt: &[u8]) -> [u8; KEY_LEN] {
    let params = scrypt::Params::new(SCRYPT_LOG_N, SCRYPT_R, SCRYPT_P, KEY_LEN).unwrap();
    let mut key = [0u8; KEY_LEN];
    scrypt::scrypt(password.as_bytes(), salt, &params, &mut key).expect("scrypt failed");
    key
}

pub fn clear_master_key() {
    *MASTER_KEY.lock().unwrap() = None;
}

pub fn is_master_key_set() -> bool {
    MASTER_KEY.lock().unwrap().is_some()
}

pub fn hash_password(password: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(password.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn encrypt(plaintext: &str) -> Result<String, String> {
    let key_guard = MASTER_KEY.lock().unwrap();
    let key_bytes = key_guard.ok_or("Master key not set")?;
    let key = aes_gcm::aead::Key::<Aes256Gcm16>::from_slice(&key_bytes);
    let cipher = Aes256Gcm16::new(key);

    let mut iv = [0u8; IV_LEN];
    OsRng.fill_bytes(&mut iv);
    let nonce = aes_gcm::Nonce::<typenum::U16>::from_slice(&iv);

    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_bytes())
        .map_err(|e| format!("encrypt failed: {e}"))?;

    // aes-gcm appends the 16-byte tag to the ciphertext. Node stores them
    // separately as iv:tag:ciphertext (hex). Reproduce that exact format.
    let (ct, tag) = ciphertext.split_at(ciphertext.len() - TAG_LEN);
    Ok(format!(
        "{}:{}:{}",
        hex::encode(iv),
        hex::encode(tag),
        hex::encode(ct)
    ))
}

pub fn decrypt(ciphertext: &str) -> Result<String, String> {
    let key_guard = MASTER_KEY.lock().unwrap();
    let key_bytes = key_guard.ok_or("Master key not set")?;
    let key = aes_gcm::aead::Key::<Aes256Gcm16>::from_slice(&key_bytes);
    let cipher = Aes256Gcm16::new(key);

    let parts: Vec<&str> = ciphertext.split(':').collect();
    if parts.len() != 3 {
        return Err("Invalid ciphertext format".into());
    }
    let iv = hex::decode(parts[0]).map_err(|e| format!("bad iv: {e}"))?;
    let tag = hex::decode(parts[1]).map_err(|e| format!("bad tag: {e}"))?;
    let ct = hex::decode(parts[2]).map_err(|e| format!("bad ct: {e}"))?;

    if iv.len() != IV_LEN {
        return Err(format!("iv must be {IV_LEN} bytes, got {}", iv.len()));
    }
    if tag.len() != TAG_LEN {
        return Err(format!("tag must be {TAG_LEN} bytes, got {}", tag.len()));
    }

    let nonce = aes_gcm::Nonce::<typenum::U16>::from_slice(&iv);
    // aes-gcm expects the tag appended to the ciphertext.
    let mut combined = Vec::with_capacity(ct.len() + tag.len());
    combined.extend_from_slice(&ct);
    combined.extend_from_slice(&tag);

    let plaintext = cipher
        .decrypt(nonce, combined.as_ref())
        .map_err(|e| format!("decrypt failed: {e}"))?;
    String::from_utf8(plaintext).map_err(|e| format!("plaintext not utf8: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_encrypt_decrypt() {
        set_master_password("test-password-very-long", None);
        let plaintext = "hello world 🦀 unicode";
        let ct = encrypt(plaintext).unwrap();
        let parts: Vec<&str> = ct.split(':').collect();
        assert_eq!(parts.len(), 3, "format is iv:tag:ciphertext");
        assert_eq!(parts[0].len(), IV_LEN * 2, "iv is 16 bytes hex = 32 chars");
        assert_eq!(parts[1].len(), TAG_LEN * 2, "tag is 16 bytes hex = 32 chars");
        let pt = decrypt(&ct).unwrap();
        assert_eq!(pt, plaintext);
        clear_master_key();
    }

    #[test]
    fn iv_is_16_bytes_to_match_node_format() {
        // Existing data.json files use 16-byte IVs. New ciphertexts must
        // use the same size so the format is indistinguishable.
        set_master_password("test-password-very-long", None);
        let ct = encrypt("x").unwrap();
        let iv_hex = ct.split(':').next().unwrap();
        assert_eq!(iv_hex.len(), 32, "16-byte IV = 32 hex chars");
        clear_master_key();
    }

    #[test]
    fn decrypt_rejects_bad_format() {
        set_master_password("test-password-very-long", None);
        assert!(decrypt("not-enough-colons").is_err());
        assert!(decrypt("zz:bb:cc").is_err(), "bad hex should fail");
        clear_master_key();
    }

    #[test]
    fn decrypt_fails_without_key() {
        clear_master_key();
        assert!(decrypt(&("00".repeat(16) + ":00:00")).is_err());
    }

    #[test]
    fn hash_password_is_sha256_hex() {
        let h = hash_password("abc");
        assert_eq!(h, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn key_is_cleared_on_lock() {
        set_master_password("test-password-very-long", None);
        assert!(is_master_key_set());
        clear_master_key();
        assert!(!is_master_key_set());
    }

    #[test]
    fn salt_is_preserved_when_provided() {
        let salt = [0x42u8; SALT_LEN];
        let returned = set_master_password("pw", Some(&salt));
        assert_eq!(returned, salt);
        clear_master_key();
    }

    /// Cross-compatibility: a ciphertext produced by the Node Electron app
    /// (scrypt N=16384 r=8 p=1, 16-byte IV, format `iv:tag:ciphertext` hex,
    /// tag stored separately from ciphertext) must decrypt unchanged. This
    /// fixed vector was generated by Node's `crypto`:
    ///   scryptSync("cross-compat-test-pw", salt, 32) -> key
    ///   createCipheriv("aes-256-gcm", key, iv16) -> tag + ct
    /// with a fixed 16-byte IV for reproducibility.
    #[test]
    fn decrypt_node_produced_ciphertext() {
        let salt_hex = "f3f427f8a9d2726f566fad78369a47d3f0597b9acd2247819ece344577b0d27e";
        let salt = hex::decode(salt_hex).unwrap();
        // Derive the same key Node would, then set it as the master key.
        let params = scrypt::Params::new(SCRYPT_LOG_N, SCRYPT_R, SCRYPT_P, KEY_LEN).unwrap();
        let mut key = [0u8; KEY_LEN];
        scrypt::scrypt(b"cross-compat-test-pw", &salt, &params, &mut key).unwrap();
        *MASTER_KEY.lock().unwrap() = Some(key);

        // Node-produced ciphertext (see migration notes for the generator).
        let node_ct = "00112233445566778899aabbccddeeff:fce23e74a9161455bd6bdcc079d5d997:1ddbbaab0bc7e419d74f9c5ce5150f0390fca1fcbaa4a1a4d4ccee3693";
        let pt = decrypt(node_ct).unwrap();
        assert_eq!(pt, "hello 🦀 unicode cross-test");
        clear_master_key();
    }
}