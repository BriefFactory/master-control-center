# Optional local integrations

The adapter recognizes separate local checkouts of [Bolt DIY](https://github.com/stackblitz-labs/bolt.diy) and [Opsiforce](https://github.com/SimaDevelopment/opsiforce). Source, dependencies, services and acceptance receipts are not included in this repository. A public link or saved receipt does not establish current runtime availability.

Bolt DIY is MIT licensed. Its adapter uses a loopback service on port 5178, starts only after a user action, refuses an occupied port and stops only its own child. Install and configure that separate project yourself before enabling the adapter; provider credentials and generation usage are separate decisions.

Opsiforce is AGPL-3.0 licensed. Its adapter opens the separate source folder or upstream guide and reports infrastructure requirements. It does not execute infrastructure setup or reset commands. Preserve each upstream project's license and attribution when obtaining its source.
