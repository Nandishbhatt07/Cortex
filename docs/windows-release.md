# Cortex for Windows x64

This private, offline build contains the application, compiled frontend, CPython, PostgreSQL, database tools and three local models. It starts a fresh library. Keep the extracted folder in a private, writable location on a local NTFS drive. Reserve at least 8 GB for the archive, extraction and initial database. Allow additional space for notes and backups.

1. Compare `Get-FileHash .\Cortex-0.15.0-windows-x64.zip` with the SHA-256 digest obtained from the trusted builder. A checksum alone does not authenticate the publisher.
2. Extract all files into a new short path, for example `D:\CortexApp`. Never extract over an existing library. The application is unsigned.
3. Run **Start Cortex.cmd**. Wait for startup and open [Cortex](http://127.0.0.1:8030/). Check [readiness](http://127.0.0.1:8030/health/ready). Use a personal account for long-term work. The sample library expires.
4. Stop the web server with Ctrl+C. PostgreSQL stays available. To shut it down from the extracted directory, run `.\.local\runtime\python\python.exe -E -s local_db.py stop`.

Use the defaults unless testing alongside another installation. For a second installation, set both `$env:CORTEX_PORT='8031'` and `$env:CORTEX_PG_PORT='55433'` in PowerShell before **first** launch and every restart. Use a separate browser profile to isolate cookies. Port changes do not rewrite an existing database URL.

For a backup run `.\.local\runtime\python\python.exe -E -s backup.py save .local\library.dump` with PostgreSQL running. Choose a new filename each time. Keep the digest separately and protect archives like the library. An update requires a tested backup and restore into a clean database. Preserve the original installation until you verify recovery.

Python and application data stay with this installation. Windows libraries, system services, device drivers and browser storage still use host resources. Reflect uses the bundled Vulkan runtime and may be slow or unavailable on unsupported devices. This is a loopback release for a single trusted Windows user. Do not expose it directly to a network.
