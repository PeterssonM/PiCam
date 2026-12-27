use crate::util::*;
use pki::{pem::PemObject, CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rcgen::*;
use rustls::client::{danger::ServerCertVerifier, WebPkiServerVerifier};
use serde::{Deserialize, Serialize};
use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const HOST: Ipv4Addr = Ipv4Addr::new(10, 42, 0, 1);
const DAY: i64 = 86_400_000;
const EARLIEST: i64 = 1_798_000_000_000;

pub fn tls_dir() -> PathBuf {
    std::env::var("PICAM_TLS").unwrap_or_else(|_| "/var/lib/picam-web/tls".into()).into()
}
#[derive(Serialize, Deserialize)]
struct Made {
    from_ms: i64,
}
type Res<T> = Result<T, Box<dyn std::error::Error>>;

fn private(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = path.with_extension("new");
    let _ = fs::remove_file(&tmp);
    let mut f = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)?;
    f.write_all(text.as_bytes())?;
    f.sync_all()?;
    fs::rename(&tmp, path)?;
    sync_dir(path.parent().unwrap());
    Ok(())
}
fn ca_params(name: &str) -> CertificateParams {
    let mut p = CertificateParams::default();
    p.distinguished_name = DistinguishedName::new();
    p.distinguished_name.push(DnType::CommonName, name);
    p.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    p.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
    (p.not_before, p.not_after) = (date_time_ymd(2026, 1, 1), date_time_ymd(2046, 1, 1));
    p.name_constraints = Some(NameConstraints { permitted_subtrees: vec![GeneralSubtree::IpAddress(CidrSubnet::from_addr_prefix(IpAddr::V4(HOST), 32))], excluded_subtrees: vec![] });
    p
}
fn crypto() -> rustls::crypto::CryptoProvider {
    #[allow(deprecated)]
    let mut p = rustls::crypto::ring::default_provider();
    p.cipher_suites.sort_by_key(|s| !format!("{:?}", s.suite()).contains("CHACHA20"));
    p
}
pub fn config() -> Res<rustls::ServerConfig> {
    let d = tls_dir();
    let chain = CertificateDer::pem_file_iter(d.join("cert.pem"))?.collect::<Result<Vec<_>, _>>()?;
    let key = PrivateKeyDer::from_pem_file(d.join("key.pem"))?;
    let mut c = rustls::ServerConfig::builder_with_provider(Arc::new(crypto())).with_safe_default_protocol_versions()?.with_no_client_auth().with_single_cert(chain, key)?;
    c.ignore_client_order = true;
    c.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(c)
}
fn trusted(ca: &str, cert: &str, now: i64) -> Res<()> {
    let mut roots = rustls::RootCertStore::empty();
    roots.add(CertificateDer::from_pem_slice(ca.as_bytes())?)?;
    let v = WebPkiServerVerifier::builder_with_provider(Arc::new(roots), Arc::new(crypto())).build()?;
    let cert = CertificateDer::from_pem_slice(cert.as_bytes())?;
    v.verify_server_cert(&cert, &[], &ServerName::from(IpAddr::V4(HOST)), &[], UnixTime::since_unix_epoch(Duration::from_millis(now as u64)))?;
    Ok(())
}
fn name_in(ca: &str) -> Option<String> {
    let der = CertificateDer::from_pem_slice(ca.as_bytes()).ok()?;
    let at = der.windows(6).position(|w| w == b"Picam ")?;
    String::from_utf8(der.get(at..at + 12)?.to_vec()).ok()
}
pub fn make() -> Res<()> {
    let ca = PathBuf::from(std::env::var("PICAM_CA").unwrap_or_else(|_| "/var/lib/picam-ca".into()));
    let tls = tls_dir();
    for d in [&ca, &tls] {
        fs::create_dir_all(d)?;
        fs::set_permissions(d, fs::Permissions::from_mode(0o700))?;
    }
    let text = |p: PathBuf| fs::read_to_string(p).unwrap_or_default();
    let now = unix_ms().max(EARLIEST);
    let works = config().map_err(|e| e.to_string()).and_then(|_| trusted(&text(tls.join("ca.crt")), &text(tls.join("cert.pem")), now).map_err(|e| e.to_string()));
    let made: Option<Made> = read_json(&tls.join("made.json"));
    if works.is_ok() && made.is_some_and(|m| (now - m.from_ms) / DAY < 500) {
        return Ok(());
    }
    if let (Err(e), true) = (&works, tls.join("made.json").exists()) {
        eprintln!("making a new certificate for the page: {e}");
    }
    let (key_file, name_file) = (ca.join("key.pem"), ca.join("name"));
    let known = [text(ca.join("ca.pem")), text(tls.join("ca.crt"))];
    let name = known.iter().find_map(|c| name_in(c)).or_else(|| Some(text(name_file.clone())).filter(|n| n.starts_with("Picam ") && n.len() == 12));
    let (key, name) = match KeyPair::from_pem(&text(key_file.clone())).ok().zip(name) {
        Some(x) => x,
        None if works.is_ok() => return Ok(()),
        None => {
            let (key, name) = (KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256)?, format!("Picam {}", random_hex(3)));
            private(&name_file, &name)?;
            private(&key_file, &key.serialize_pem())?;
            (key, name)
        }
    };
    let mut p = CertificateParams::default();
    p.distinguished_name = DistinguishedName::new();
    p.distinguished_name.push(DnType::CommonName, "Picam page");
    p.subject_alt_names = vec![SanType::IpAddress(IpAddr::V4(HOST))];
    p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    p.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    p.use_authority_key_identifier_extension = true;
    let from = date_time_ymd(1970, 1, 1) + Duration::from_millis((now - 2 * DAY).max(0) as u64);
    (p.not_before, p.not_after) = (from, from + Duration::from_secs(820 * 86400));
    let leaf = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256)?;
    let cert = p.signed_by(&leaf, &Issuer::from_params(&ca_params(&name), &key))?;
    let ca_pem = match known.into_iter().find(|c| trusted(c, &cert.pem(), now).is_ok()) {
        Some(c) => c,
        None => ca_params(&name).self_signed(&key)?.pem(),
    };
    private(&name_file, &name)?;
    private(&ca.join("ca.pem"), &ca_pem)?;
    private(&tls.join("key.pem"), &leaf.serialize_pem())?;
    private(&tls.join("cert.pem"), &cert.pem())?;
    private(&tls.join("ca.crt"), &ca_pem)?;
    write_atomic(&tls.join("made.json"), &serde_json::to_vec(&Made { from_ms: now })?)?;
    Ok(())
}
