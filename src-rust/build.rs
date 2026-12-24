fn main() {
    #[cfg(target_os = "windows")]
    {
        use std::path::PathBuf;
        use std::process::Command;

        println!("cargo:rustc-link-lib=advapi32");
        println!("cargo:rerun-if-changed=icon.ico");
        println!("cargo:rerun-if-changed=icon.rc");

        let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR missing"));
        let res_path = out_dir.join("icon.res");

        // Prefer x64 rc.exe from Windows Kits
        let mut rc_bin = PathBuf::from("rc.exe");
        let kits_bin = PathBuf::from(r"C:\Program Files (x86)\Windows Kits\10\bin");
        if let Ok(entries) = std::fs::read_dir(&kits_bin) {
            let mut candidates: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path().join("x64").join("rc.exe"))
                .filter(|p| p.exists())
                .collect();
            candidates.sort();
            if let Some(latest) = candidates.pop() {
                rc_bin = latest;
            }
        }

        let status = Command::new(&rc_bin)
            .args(["/nologo", "/fo"])
            .arg(&res_path)
            .arg("icon.rc")
            .status()
            .expect("Failed to run rc.exe to compile icon.rc");
        assert!(status.success(), "rc.exe failed compiling icon.rc");

        println!("cargo:rustc-link-arg-bins={}", res_path.display());
    }
}
