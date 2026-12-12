use std::{env, fs, path::PathBuf};

fn main() {
    tauri_build::build();

    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        windows_version_resource();
    }
}

fn windows_version_resource() {
    // tauri-build 2.7 packs SemVer into four WORDs, truncating a YYYYMM major.
    // Keep its generated icon, manifest and other properties in the resource.
    println!("cargo:rerun-if-changed=../VERSION");
    let public = include_str!("../VERSION").trim();
    let parts: Vec<_> = public.split('.').collect();
    let [month, day, sequence] = parts.as_slice() else {
        panic!("VERSION must be YYYYMM.DD.N");
    };
    assert!(month.is_ascii() && month.len() == 6);
    let year: u16 = month[..4].parse().expect("VERSION year");
    let month: u16 = month[4..].parse().expect("VERSION month");
    let day: u16 = day.parse().expect("VERSION day");
    let sequence: u16 = sequence.parse().expect("VERSION sequence");
    let numeric = format!("{year}, {month}, {day}, {sequence}");

    let rc = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("resource.rc");
    let source = fs::read_to_string(&rc).expect("Tauri Windows resource");
    let mut rewritten = String::new();
    let mut replaced = 0;
    for line in source.lines() {
        let field = line.split_once(' ').map(|(key, _)| key);
        match field {
            Some(key @ ("FILEVERSION" | "PRODUCTVERSION")) => {
                rewritten.push_str(&format!("{key} {numeric}"));
                replaced += 1;
            }
            Some("VALUE")
                if line.starts_with("VALUE \"FileVersion\",")
                    || line.starts_with("VALUE \"ProductVersion\",") =>
            {
                let (key, _) = line.split_once(',').unwrap();
                rewritten.push_str(&format!("{key}, \"{public}\""));
                replaced += 1;
            }
            _ => rewritten.push_str(line),
        }
        rewritten.push('\n');
    }
    assert_eq!(replaced, 4, "unexpected Tauri Windows version resource");
    fs::write(&rc, rewritten).expect("write CalVer Windows resource");

    // Recompile the same output selected by tauri-build. An empty binary list
    // emits no additional linker arguments for that resource.
    embed_resource::compile_for(&rc, std::iter::empty::<&str>(), embed_resource::NONE)
        .manifest_required()
        .expect("compile CalVer Windows resource");
}
