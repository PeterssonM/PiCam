mod certs;
mod engine;
mod h264;
mod health;
mod helper;
mod library;
mod mp4;
mod network;
mod order;
mod recorder;
mod settings;
mod util;
mod web;
mod zip;

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    match a.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["recorder"] => recorder::main(),
        ["web"] => web::main(),
        ["helper"] => helper::main(),
        ["wifi-prepare"] => {
            if let Err(e) = network::prepare() {
                eprintln!("{e}");
                std::process::exit(1);
            }
        }
        ["firewall"] => {
            if let Err(e) = network::firewall() {
                eprintln!("no firewall: {e}");
                std::process::exit(1);
            }
        }
        ["make-certs"] => {
            if let Err(e) = certs::make() {
                eprintln!("no certificate: {e}");
                std::process::exit(1);
            }
        }
        ["set-login", user] => web::set_login(user),
        _ => {
            eprintln!("use: picam recorder | web | helper | set-login <name>");
            std::process::exit(2);
        }
    }
}
