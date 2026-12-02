# gdu v5.39.0

The service runs `vendor/gdu`, the upstream static executable for Linux on x86-64. The archive contains one file, `gdu_linux_amd64_static`, which is copied here as `gdu`. [Upstream release](https://github.com/dundee/gdu/releases/tag/v5.39.0) · [Source at release](https://github.com/dundee/gdu/tree/e09ee9a20d1d9351e90e84ec3f86ab7bbcddbeea) · [MIT license](GDU-LICENSE.md)

| File | SHA-256 |
| --- | --- |
| `gdu_linux_amd64_static.tgz` | `7e1036cba1696ecceda40ff79dacd43db9c157fa137ea5d50e4a198b047418a1` |
| `gdu` (extracted executable) | `1f4f518a21ec7e90ebf711a1275bb0129e215fc2a72ae05185417a4690cca0d3` |
| `gdu_windows_amd64.exe.zip` (for local testing on Windows) | `2c2c28a4edeb1a2742076ede3a0fc7851589d482c8cf679f293faa17ed9888b9` |

To verify or reproduce the Linux executable, run the following in an empty directory with GNU coreutils and tar installed.

```sh
set -eu
curl -fsSLO https://github.com/dundee/gdu/releases/download/v5.39.0/gdu_linux_amd64_static.tgz
echo '7e1036cba1696ecceda40ff79dacd43db9c157fa137ea5d50e4a198b047418a1  gdu_linux_amd64_static.tgz' | sha256sum -c -
tar -xzf gdu_linux_amd64_static.tgz gdu_linux_amd64_static
install -m 0755 gdu_linux_amd64_static gdu
echo '1f4f518a21ec7e90ebf711a1275bb0129e215fc2a72ae05185417a4690cca0d3  gdu' | sha256sum -c -
```
