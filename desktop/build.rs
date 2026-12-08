use std::{env, fs, io, path::Path};

fn copy_application(source: &Path, target: &Path) -> io::Result<()> {
    fs::create_dir_all(target)?;
    for item in fs::read_dir(source)? {
        let item = item?;
        let name = item.file_name();
        let label = name.to_string_lossy();
        if label == "downloads" || label == "qa.html" || label.starts_with("qa-") {
            continue;
        }
        let dest = target.join(&name);
        if item.file_type()?.is_dir() {
            copy_application(&item.path(), &dest)?;
        } else {
            fs::copy(item.path(), dest)?;
        }
    }
    Ok(())
}

fn stage_desktop_shell(target: &Path) -> io::Result<()> {
    for file in ["desktop.css", "desktop-shell.js"] {
        fs::copy(Path::new("ui").join(file), target.join(file))?;
    }
    fs::copy(
        "assets/reunion-icon.svg",
        target.join("assets/reunion-icon.svg"),
    )?;
    let index = target.join("index.html");
    let html = fs::read_to_string(&index)?;
    let html = html
        .replace("href=\"assets/leaf.svg\"", "href=\"assets/reunion-icon.svg\"")
        .replace(
            "</head>",
            "  <link rel=\"stylesheet\" href=\"desktop.css\" />\n  </head>",
        )
        .replace(
            "</body>",
            "  <script src=\"desktop-shell.js\"></script>\n  </body>",
        );
    fs::write(index, html)
}

fn main() {
    println!("cargo:rerun-if-changed=../dist");
    println!("cargo:rerun-if-changed=assets");
    println!("cargo:rerun-if-changed=ui");
    let target = std::path::PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("web");
    if target.exists() {
        fs::remove_dir_all(&target).unwrap();
    }
    copy_application(Path::new("../dist"), &target).unwrap();
    stage_desktop_shell(&target).unwrap();
}
