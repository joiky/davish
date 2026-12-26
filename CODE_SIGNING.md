# Code signing and privacy

## Code signing

The Windows and macOS builds are **not code-signed yet**. The first time you open one, Windows SmartScreen may say the publisher is unknown (choose **More info** → **Run anyway**) and macOS may block it (see [Install](README.md#install)). Installing with [Scoop](README.md#install) avoids the SmartScreen prompt on Windows.

What protects you instead:

- Every release file is built by the [release workflow](.github/workflows/release.yml) from a tag in this repository, on GitHub's runners. Nothing built on a developer's machine is published. Every file comes from source code in this repository and the open source components listed in `go.mod` and `frontend/package-lock.json`.
- Each release has a checksum list, `SHA256SUMS.txt`, to compare a download against.
- That checksum list is signed with a key that the in-app updater trusts, so updates installed from inside Davish are verified on every platform before they run.

## Privacy

Davish connects to the servers you add, over SSH. Everything it does on a server, including the web pages shown in its built-in browser, goes through that SSH connection. It does not collect usage data, telemetry or crash reports.

**Automatic update checks** are off by default. If you turn on **Settings → About Davish → Check for new versions**, Davish asks `api.github.com` at startup and every 6 hours. You can also check manually from the menu. Davish sends no user or device identifier and downloads a release only when you choose to update.

This program will not transfer any other information to other networked systems unless specifically requested by the user or the person installing or operating it.

## Reporting

Report a release file that looks wrong, or anything above that does not hold, as described in [SECURITY.md](SECURITY.md).
