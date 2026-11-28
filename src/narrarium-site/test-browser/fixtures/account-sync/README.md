# Account data written by earlier releases

Each directory is what one release of Narrarium wrote for the same account, through its own local store and serializer:

- `github/`: the files of the private `narrarium.settings` repository (the manifest, the settings, the books, the costs, the clipboard, the chats and their segments);
- `drive/account-data.json`: the snapshot kept whole in one file on Google Drive and OneDrive.

| Directory | Release | Commit |
| --- | --- | --- |
| `0.131.1/` | 0.131.1 | `3c9a75d6` |
| `0.136.0/` | 0.136.0 | `2f8edb35` |
| `0.148.0/` | 0.148.0 | `1441b633` |

They were recorded by running `test-browser/accountRepositoryFixture.gen.test.ts` inside a checkout of that commit:

```sh
NARRARIUM_ACCOUNT_FIXTURE_OUT=<directory> npx vitest run test-browser/accountRepositoryFixture.gen.test.ts
```

Never edit them by hand: `accountSyncIntegrity.test.ts` reads them with the current code and checks them against the hash their writer put in the
manifest. Whatever a later version adds when it reads account data (a new default in the settings, a new field of a chat), what an earlier version
wrote must still be read; a release that changes what is written adds its own directory.
