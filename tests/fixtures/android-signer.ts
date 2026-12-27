import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir, userInfo } from "node:os";
import { isAbsolute, join } from "node:path";

const windows = process.platform === "win32";
const exe = windows ? ".exe" : "";

function versions(dir: string, pattern: RegExp) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => pattern.test(name))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .map((name) => join(dir, name));
}

// No PATH lookup, downloads, project signing configuration or existing APKs.
function androidTools() {
  const defaultSdk = windows ? join(homedir(), "AppData", "Local", "Android", "Sdk")
    : process.platform === "darwin" ? join(homedir(), "Library", "Android", "sdk") : join(homedir(), "Android", "Sdk");
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || defaultSdk;
  const jdk = process.env.JAVA_HOME || (windows
    ? join(process.env.ProgramFiles || "C:\\Program Files", "Android", "Android Studio", "jbr") : "");
  if (!isAbsolute(sdk) || !isAbsolute(jdk)) return;
  const java = join(jdk, "bin", "java" + exe);
  const keytool = join(jdk, "bin", "keytool" + exe);
  if (!existsSync(java) || !existsSync(keytool)) return;
  const buildTools = versions(join(sdk, "build-tools"), /^(?:3\d|[4-9]\d)\.\d+\.\d+$/)
    .find((path) => existsSync(join(path, "lib", "apksigner.jar")) && existsSync(join(path, "aapt2" + exe)));
  const platform = versions(join(sdk, "platforms"), /^android-\d+(?:\.\d+)?$/)
    .find((path) => existsSync(join(path, "android.jar")));
  if (!buildTools || !platform) return;
  return {
    java, keytool, android: join(platform, "android.jar"),
    aapt: join(buildTools, "aapt2" + exe), signer: join(buildTools, "lib", "apksigner.jar"),
  };
}

const tools = androidTools();
export const hasAndroidSigner = Boolean(tools);

type SignFixture = (v3: boolean) => { name: string; path: string; signerSha256: string };

// Only the generated APK is needed by callers. Its path is valid inside the callback.
export async function withAndroidSigner<T>(runTest: (sign: SignFixture) => Promise<T>, bits: 2048 | 3072 = 2048): Promise<T> {
  if (!tools) throw new Error("Android SDK and JDK required");
  const dir = await mkdtemp(join(tmpdir(), "seekerhub-apksigner-"));
  try {
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "test", SystemRoot: process.env.SystemRoot, TMP: dir, TEMP: dir, TMPDIR: dir,
    };
    const run = (binary: string, args: string[], input = "") => execFileSync(binary, args, {
      cwd: dir, env, input, encoding: "utf8", windowsHide: true, timeout: 15_000, stdio: "pipe",
    });
    // mkdtemp is 0700 on Unix. On Windows remove inherited grants before creating any files.
    if (windows) {
      const root = process.env.SystemRoot;
      if (!root || !isAbsolute(root)) throw new Error("Cannot secure temporary directory");
      run(join(root, "System32", "icacls.exe"), [dir, "/inheritance:r", "/grant:r", userInfo().username + ":(OI)(CI)F"]);
    }

    await writeFile(join(dir, "AndroidManifest.xml"), `<manifest xmlns:android="http://schemas.android.com/apk/res/android"
      package="invalid.example.signerfixture" android:versionCode="1" android:versionName="1">
      <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="35"/>
      <application android:hasCode="false"/>
    </manifest>`, { flag: "wx" });
    run(tools.aapt, ["link", "-I", tools.android, "--manifest", "AndroidManifest.xml", "-o", "unsigned.apk"]);

    const password = randomBytes(24).toString("hex") + "\n";
    run(tools.keytool, [
      "-J-XX:-UsePerfData", "-genkeypair", "-keystore", "fixture.p12", "-storetype", "PKCS12",
      "-alias", "fixture", "-keyalg", "RSA", "-keysize", String(bits), "-validity", "1", "-dname", "CN=Fixture",
    ], password.repeat(2));
    const jar = ["-XX:-UsePerfData", "-jar", tools.signer];
    return await runTest((v3) => {
      const name = v3 ? "v2-v3.apk" : "v2.apk";
      run(tools.java, [
        ...jar, "sign", "--ks", "fixture.p12", "--ks-pass", "stdin", "--ks-key-alias", "fixture",
        "--v1-signing-enabled", "false", "--v2-signing-enabled", "true",
        "--v3-signing-enabled", String(v3), "--v4-signing-enabled", "false",
        "--out", name, "unsigned.apk",
      ], password);
      const report = run(tools.java, [...jar, "verify", "--verbose", "--print-certs", name]);
      assert.match(report, /Verified using v2 scheme .*: true/);
      assert.match(report, new RegExp("Verified using v3 scheme .*: " + v3));
      const fingerprints = [...report.matchAll(/certificate SHA-256 digest:\s*([a-f0-9]{64})\b/gi)]
        .map((match) => match[1].toLowerCase());
      assert.equal(new Set(fingerprints).size, 1, "Expected exactly one Android signing certificate");
      return { name, path: join(dir, name), signerSha256: fingerprints[0] };
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
