using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

// Compiled with the Windows .NET Framework compiler. No shell or script host.
internal static class Updater {
    static string Env(string key) { return Environment.GetEnvironmentVariable("OER_" + key); }
    static readonly string Self = typeof(Updater).Assembly.Location;
    static readonly string Version = Env("VERSION");
    static readonly string Exe = Env("APP_EXE");
    static readonly string Package = Env("INSTALLER");
    static readonly bool Portable = Env("PORTABLE") == "1";
    static readonly bool Relaunch = Env("RELAUNCH") == "1";

    static void Log(string message) {
        try {
            File.AppendAllText(Env("LOG_FILE"), DateTime.UtcNow.ToString("o") + " " +
                Version + " " + message + Environment.NewLine, Encoding.UTF8);
        } catch (Exception e) { Trace.WriteLine(e.Message); }
    }
    static void Verify(string file) {
        using (var sha = SHA256.Create())
        using (var input = File.OpenRead(file)) {
            var hash = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
            if (!String.Equals(hash, Env("SHA"), StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("SHA-256 mismatch");
        }
    }
    static bool Matches(string product, string file, string expected) {
        string value = (String.IsNullOrWhiteSpace(product) ? file : product) ?? "";
        return value.Trim() == expected || value.Trim() == expected + ".0";
    }
    static void VerifyInstalled() {
        // Only the existing installation may be relaunched. Never search unrelated uninstall entries.
        string seen = "missing";
        for (int i = 0; i < 15; ++i) {
            if (File.Exists(Exe)) {
                var info = FileVersionInfo.GetVersionInfo(Exe);
                seen = "product=" + info.ProductVersion + " file=" + info.FileVersion;
                if (Matches(info.ProductVersion, info.FileVersion, Version)) return;
            }
            Thread.Sleep(500);
        }
        throw new InvalidDataException("Installed version mismatch: " + seen);
    }
    static Process Run(string path, string args, bool health) {
        var start = new ProcessStartInfo(path, args) {
            UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(path)
        };
        if (health) start.EnvironmentVariables["OER_HEALTH_ID"] = Env("ID");
        // These are set by the old portable launcher and must not leak to the new one.
        start.EnvironmentVariables.Remove("PORTABLE_EXECUTABLE_FILE");
        start.EnvironmentVariables.Remove("PORTABLE_EXECUTABLE_DIR");
        return Process.Start(start);
    }
    static void Swap(string stage, string backup) {
        for (int i = 0; ; ++i) {
            try { File.Replace(stage, Exe, backup); return; }
            catch (IOException) { if (i >= 24) throw; }
            catch (UnauthorizedAccessException) { if (i >= 24) throw; }
            Thread.Sleep(500);
        }
    }
    static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "--self-test")
            return Matches("1.2.3", "", "1.2.3") && Matches("", "1.2.3.0", "1.2.3")
                && !Matches("1.0.0", "1.2.3", "1.2.3") ? 0 : 1;
        string stage = Exe + "." + Guid.NewGuid().ToString("N") + ".stage";
        string backup = Exe + ".previous";
        bool swapped = false, committed = false;
        Process launched = null;
        try {
            Log("Updater started");
            if (String.IsNullOrEmpty(Version) || !Path.IsPathRooted(Exe) || !Path.IsPathRooted(Package))
                throw new InvalidDataException("Invalid update request");
            using (var parent = Process.GetProcessById(Int32.Parse(Env("WAIT_PID")))) {
                if (!Portable && (!String.Equals(Path.GetFileName(Exe), Env("BINARY"), StringComparison.OrdinalIgnoreCase)
                    || !String.Equals(parent.MainModule.FileName, Exe, StringComparison.OrdinalIgnoreCase)))
                    throw new InvalidDataException("Unexpected application path");
                Verify(Package);
                if (parent.HasExited) throw new Exception("Parent exited early");
                File.WriteAllText(Self + ".ready", "ready");
                Log("Ready");
                for (int i = 0; !parent.WaitForExit(200); ++i) {
                    if (File.Exists(Self + ".cancel") || i >= 224) throw new Exception("Cancelled or parent still running");
                }
            }
            if (!File.Exists(Self + ".go") || File.Exists(Self + ".cancel")) throw new Exception("Cancelled");
            committed = true;
            Thread.Sleep(1200);
            if (Portable) {
                File.Copy(Package, stage);
                Verify(stage);
                Swap(stage, backup);
                swapped = true;
                Verify(Exe);
            } else {
                using (var locked = File.OpenRead(Package)) {
                    Verify(Package);
                    using (var setup = Run(Package, "/S", false)) {
                        if (!setup.WaitForExit(180000)) {
                            committed = false;
                            throw new TimeoutException("Installer still running");
                        }
                        Log("NSIS exitCode=" + setup.ExitCode);
                        if (setup.ExitCode != 0) throw new Exception("Installer failed");
                    }
                }
                VerifyInstalled();
            }
            Log("Verified " + Path.GetFileName(Exe));
            if (Relaunch) {
                launched = Run(Exe, Env("ARGUMENT") ?? "", true);
                for (int i = 0; i < 180 && !File.Exists(Self + ".healthy"); i++) Thread.Sleep(250);
                if (!File.Exists(Self + ".healthy")) throw new Exception("Startup unconfirmed");
                Log("Startup confirmed");
            }
            return 0;
        } catch (Exception e) {
            Log("Failed: " + e.Message);
            try {
                if (swapped) Swap(backup, stage);
                if (committed && Relaunch && (launched == null || launched.HasExited) && File.Exists(Exe))
                    Run(Exe, "", false);
            } catch (Exception recovery) { Log("Recovery required: " + recovery.Message); }
            return 1;
        } finally {
            try { File.Delete(stage); } catch (Exception e) { Log(e.Message); }
        }
    }
}
