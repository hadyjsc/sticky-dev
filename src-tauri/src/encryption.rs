use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use zeroize::Zeroizing;

use crate::error::{AppError, AppResult};

pub const MAGIC: &[u8; 15] = b"STICKYDEV-ENC-1";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const KEY_LEN: usize = 32;
const HEADER_LEN: usize = 15 + SALT_LEN + NONCE_LEN;
const SALT_START: usize = 15;
const NONCE_START: usize = SALT_START + SALT_LEN;

pub const MIN_PASSPHRASE_CHARS: usize = 8;
pub const MAX_PASSPHRASE_BYTES: usize = 1024;

const ARGON2_MEMORY_KIB: u32 = 64 * 1024;
const ARGON2_ITERATIONS: u32 = 3;
const ARGON2_LANES: u32 = 1;

pub fn is_encrypted(bytes: &[u8]) -> bool {
    bytes.len() >= HEADER_LEN && bytes.starts_with(MAGIC)
}

pub fn validate_passphrase(passphrase: &str) -> AppResult<()> {
    if passphrase.chars().count() < MIN_PASSPHRASE_CHARS {
        return Err(AppError::Validation(format!(
            "Use a passphrase with at least {MIN_PASSPHRASE_CHARS} characters."
        )));
    }
    if passphrase.len() > MAX_PASSPHRASE_BYTES {
        return Err(AppError::Validation(
            "The passphrase is longer than 1024 bytes.".to_owned(),
        ));
    }
    Ok(())
}

fn derive_key(passphrase: &str, salt: &[u8]) -> AppResult<Zeroizing<[u8; KEY_LEN]>> {
    let params = Params::new(ARGON2_MEMORY_KIB, ARGON2_ITERATIONS, ARGON2_LANES, None)
        .map_err(|_| AppError::Data("Could not configure backup encryption.".to_owned()))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    argon2
        .hash_password_into(passphrase.as_bytes(), salt, key.as_mut())
        .map_err(|_| AppError::Data("Could not derive the backup encryption key.".to_owned()))?;
    Ok(key)
}

fn random_bytes(buffer: &mut [u8]) -> AppResult<()> {
    getrandom::getrandom(buffer)
        .map_err(|error| AppError::Data(format!("Could not generate encryption values: {error}")))
}

pub fn encrypt(plaintext: &[u8], passphrase: &str) -> AppResult<Vec<u8>> {
    validate_passphrase(passphrase)?;
    let mut header = [0u8; HEADER_LEN];
    header[..MAGIC.len()].copy_from_slice(MAGIC);
    random_bytes(&mut header[SALT_START..NONCE_START])?;
    random_bytes(&mut header[NONCE_START..HEADER_LEN])?;
    let key = derive_key(passphrase, &header[SALT_START..NONCE_START])?;
    let cipher = ChaCha20Poly1305::new(Key::from_slice(key.as_ref()));
    let nonce = Nonce::from_slice(&header[NONCE_START..HEADER_LEN]);
    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad: &header,
            },
        )
        .map_err(|_| AppError::Data("Could not encrypt the backup file.".to_owned()))?;
    let mut output = Vec::with_capacity(HEADER_LEN + ciphertext.len());
    output.extend_from_slice(&header);
    output.extend_from_slice(&ciphertext);
    Ok(output)
}

pub fn decrypt(encrypted: &[u8], passphrase: &str) -> AppResult<Vec<u8>> {
    if passphrase.is_empty() {
        return Err(AppError::Validation(
            "This backup is encrypted. Enter its passphrase to continue.".to_owned(),
        ));
    }
    if passphrase.len() > MAX_PASSPHRASE_BYTES || !is_encrypted(encrypted) {
        return Err(decrypt_failed());
    }
    let header = &encrypted[..HEADER_LEN];
    let key = derive_key(passphrase, &header[SALT_START..NONCE_START])?;
    let cipher = ChaCha20Poly1305::new(Key::from_slice(key.as_ref()));
    let nonce = Nonce::from_slice(&header[NONCE_START..HEADER_LEN]);
    cipher
        .decrypt(
            nonce,
            Payload {
                msg: &encrypted[HEADER_LEN..],
                aad: header,
            },
        )
        .map_err(|_| decrypt_failed())
}

fn decrypt_failed() -> AppError {
    AppError::Validation(
        "Could not decrypt the backup. Check the passphrase and that the file has not been changed."
            .to_owned(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypt_roundtrip_hides_plaintext_and_uses_random_header() {
        let plaintext = b"{\"format\":\"stickydev-backup\",\"secret\":\"Core API\"}";
        let first = encrypt(plaintext, "correct horse").expect("encrypt");
        let second = encrypt(plaintext, "correct horse").expect("encrypt");
        assert!(is_encrypted(&first));
        assert_eq!(&first[..MAGIC.len()], MAGIC);
        assert_ne!(first, second, "salt and nonce must be random per file");
        let haystack = String::from_utf8_lossy(&first);
        assert!(!haystack.contains("Core API"));
        assert!(!haystack.contains("stickydev-backup"));
        let decrypted = decrypt(&first, "correct horse").expect("decrypt");
        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn wrong_passphrase_and_tampering_fail_without_returning_bytes() {
        let encrypted = encrypt(b"backup data", "passphrase one").expect("encrypt");
        let wrong = decrypt(&encrypted, "passphrase two").expect_err("wrong passphrase");
        assert!(wrong.to_string().contains("Could not decrypt the backup"));
        let empty = decrypt(&encrypted, "").expect_err("empty passphrase");
        assert!(empty.to_string().contains("Enter its passphrase"));

        let mut tampered = encrypted.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0x01;
        assert!(decrypt(&tampered, "passphrase one").is_err());

        let mut header_tampered = encrypted.clone();
        header_tampered[SALT_START] ^= 0x01;
        assert!(decrypt(&header_tampered, "passphrase one").is_err());
    }

    #[test]
    fn passphrase_rules_are_enforced_and_plain_data_is_not_marked_encrypted() {
        assert!(validate_passphrase("short").is_err());
        assert!(validate_passphrase("12345678").is_ok());
        assert!(validate_passphrase(&"a".repeat(MAX_PASSPHRASE_BYTES + 1)).is_err());
        assert!(encrypt(b"data", "short").is_err());
        assert!(!is_encrypted(b"{\"format\":\"stickydev-backup\"}"));
        assert!(!is_encrypted(MAGIC));
    }
}
