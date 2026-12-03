"""Build the offline release APK with Android SDK 35 and a caller-supplied signing key."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parents[1]
android = root / "android"

def package_assets(www):
    shutil.copytree(root / "dist", www, ignore=shutil.ignore_patterns("downloads", "qa.html", "qa-*"))
    shutil.copy2(android / "mobile.js", www / "mobile.js")
    page = www / "index.html"
    page.write_text(page.read_text().replace('src="app.js"', 'src="mobile.js"'))
    # Dedicated WebView workers cannot rely on intercepting their own network requests.
    # Supply the engine bytes from the trusted page and keep IndexedDB/WASM work off the UI thread.
    worker = www / "worker.js"
    source = worker.read_text()
    replacements = {
        "importScripts('vendor/sql-wasm.js');": (www / "vendor/sql-wasm.js").read_text() + """
const mobileBuffers = new Promise((resolve) => {
  function receive(event) {
    if (!event.data.buffers) return;
    event.stopImmediatePropagation();
    self.removeEventListener('message', receive, true);
    resolve(event.data.buffers);
  }
  self.addEventListener('message', receive, true);
});
""",
        "initSqlJs({ locateFile: (f) => 'vendor/' + f })": "mobileBuffers.then(({sql}) => initSqlJs({wasmBinary: sql}))",
        "fetch('vendor/kinfolk-core.wasm').then((r) => r.arrayBuffer())": "mobileBuffers.then(({core}) => core)",
    }
    for old, new in replacements.items():
        if source.count(old) != 1:
            raise ValueError("Android worker packaging needs an update for " + old)
        source = source.replace(old, new)
    worker.write_text(source)
    (www / "vendor/sql-wasm.js").unlink()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--sdk", default=os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT"))
    parser.add_argument("--keystore", required=True, type=Path)
    parser.add_argument("--alias", default="family-reunion")
    parser.add_argument("--output", type=Path, default=root / "dist/downloads/Family-Reunion.apk")
    args = parser.parse_args()
    if not args.sdk or not os.environ.get("REUNION_STORE_PASSWORD"):
        parser.error("Set ANDROID_HOME (or --sdk) and REUNION_STORE_PASSWORD.")
    sdk = Path(args.sdk).resolve()
    build = sdk / "build-tools/35.0.0"
    platform = sdk / "platforms/android-35/android.jar"
    output = args.output.resolve()
    output.parent.mkdir(exist_ok=True, parents=True)
    def run(*cmd):
        subprocess.run([str(item) for item in cmd], check=True)
    with tempfile.TemporaryDirectory(prefix="family-reunion-build-") as temp:
        tmp = Path(temp)
        package_assets(tmp / "assets/www")
        classes = tmp / "classes"
        classes.mkdir()
        run(build / "aapt2", "compile", "--dir", android / "res", "-o", tmp / "res.zip")
        run(build / "aapt2", "link", "-I", platform, "--manifest", android / "AndroidManifest.xml",
            "-A", tmp / "assets", "-o", tmp / "unsigned.apk", tmp / "res.zip")
        javac = [shutil.which("javac")] if shutil.which("javac") else ["java", "-m", "jdk.compiler/com.sun.tools.javac.Main"]
        run(*javac, "-encoding", "UTF-8", "-source", "8", "-target", "8", "-bootclasspath",
            str(platform) + os.pathsep + str(build / "core-lambda-stubs.jar"),
            "-d", classes, *sorted((android / "src").rglob("*.java")))
        run(build / "d8", "--min-api", "29", "--lib", platform, "--output", tmp,
            *sorted(classes.rglob("*.class")))
        with zipfile.ZipFile(tmp / "unsigned.apk", "a", compression=zipfile.ZIP_DEFLATED) as apk:
            apk.write(tmp / "classes.dex", "classes.dex")
        run(build / "zipalign", "-f", "4", tmp / "unsigned.apk", tmp / "aligned.apk")
        signed = tmp / "signed.apk"
        run(build / "apksigner", "sign", "--ks", args.keystore, "--ks-key-alias", args.alias,
            "--ks-pass", "env:REUNION_STORE_PASSWORD", "--v4-signing-enabled", "false",
            "--out", signed, tmp / "aligned.apk")
        run(build / "apksigner", "verify", "--verbose", signed)
        run(build / "zipalign", "-c", "4", signed)
        shutil.copy2(signed, output)

if __name__ == "__main__":
    main()
